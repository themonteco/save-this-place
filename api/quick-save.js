// Vercel edge function: /api/quick-save
//
// Saves a place without opening the app. Built for a Siri Shortcut:
// the shortcut sends the phone's location and a personal key, and this
// replies with one short sentence Siri can read out loud.
//
// Request (JSON or form fields):
//   key   your personal key (made in the app under Profile > Hands-free saving)
//   lat   latitude
//   lng   longitude
//   text  optional. A few spoken words about the place.
//
// Add ?format=text to the URL to get a plain sentence back instead of JSON.

import { categorize, detectSubtype, CATEGORIES } from '../src/lib/classify.js';

export const config = { runtime: 'edge' };

const SUPABASE_URL = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
const SUPABASE_ANON_KEY = process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY;

function reply(wantsText, status, body) {
  if (wantsText) {
    return new Response(body.message, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });
  }
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
}

// Accepts numbers or strings, including "34,0522" from phones set to a comma decimal.
function parseCoord(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string') return null;
  let s = value.trim();
  if (!s) return null;
  if (s.includes(',') && !s.includes('.')) s = s.replace(',', '.');
  if (!/^[+-]?\d+(\.\d+)?$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

async function readBody(req) {
  const type = (req.headers.get('content-type') || '').toLowerCase();
  try {
    if (type.includes('application/x-www-form-urlencoded') || type.includes('multipart/form-data')) {
      const form = await req.formData();
      const out = {};
      for (const [k, v] of form.entries()) out[k] = typeof v === 'string' ? v : '';
      return out;
    }
    const raw = await req.text();
    if (!raw.trim()) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch (e) {
    return null;
  }
}

async function fetchWithTimeout(resource, options, ms) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try { return await fetch(resource, { ...options, signal: controller.signal }); }
  finally { clearTimeout(timer); }
}

async function describeLocation(lat, lng) {
  try {
    const res = await fetchWithTimeout(
      `https://nominatim.openstreetmap.org/reverse?lat=${lat}&lon=${lng}&format=json&zoom=17&addressdetails=1&accept-language=en`,
      { headers: { 'Accept': 'application/json', 'User-Agent': 'SaveThisPlace/1.0 (save-this-place.vercel.app)' } },
      3500
    );
    if (!res.ok) return { region: null, near: null };
    const data = await res.json();
    const a = data.address || {};
    const state = a.state || a.region || a.province || a.state_district || null;
    const country = a.country || null;
    const region = state && country ? `${state}, ${country}` : (country || null);
    const near = a.tourism || a.leisure || a.natural || a.amenity || a.shop || a.road || a.pedestrian || a.path
      || a.neighbourhood || a.suburb || a.hamlet || a.village || a.town || a.city || a.county || null;
    return { region, near };
  } catch (e) {
    return { region: null, near: null };
  }
}

function fallbackTitle(text) {
  const words = text.trim().split(/\s+/).slice(0, 6).join(' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

async function titleFromSpeech(text) {
  const fallback = { title: fallbackTitle(text), notes: '', category: categorize(text) };
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) return fallback;
  const system = `You convert raw spoken descriptions of places into clean, short titles for a "save this place" app.
Respond with VALID JSON ONLY: {"title":"<2-6 word clean title, title case, no quotes or periods>","notes":"<extra context from what they said, or empty string>","category":"<food | nature | camping | shop | city | default>"}
Examples:
"It's a waterfall near Ojai" -> {"title":"Ojai Waterfall","notes":"","category":"nature"}
"This is the best taco spot in the mission" -> {"title":"Mission Tacos","notes":"Best in the neighborhood","category":"food"}`;
  try {
    const res = await fetchWithTimeout('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: 'llama-3.3-70b-versatile',
        messages: [{ role: 'system', content: system }, { role: 'user', content: `Raw transcript: "${text}"` }],
        max_tokens: 200, temperature: 0.3, response_format: { type: 'json_object' }
      })
    }, 6000);
    if (!res.ok) return fallback;
    const data = await res.json();
    const parsed = JSON.parse(data.choices?.[0]?.message?.content || '{}');
    if (typeof parsed.title !== 'string' || !parsed.title.trim()) return fallback;
    const category = Object.prototype.hasOwnProperty.call(CATEGORIES, parsed.category) ? parsed.category : categorize(text);
    return { title: parsed.title.trim(), notes: typeof parsed.notes === 'string' ? parsed.notes.trim() : '', category };
  } catch (e) {
    return fallback;
  }
}

export default async function handler(req) {
  const wantsText = new URL(req.url).searchParams.get('format') === 'text';

  if (req.method !== 'POST') {
    return reply(wantsText, 405, { ok: false, error: 'method_not_allowed', message: 'Send a POST request.' });
  }
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
    return reply(wantsText, 500, { ok: false, error: 'not_configured', message: "Save This Place isn't set up on the server yet." });
  }

  const body = await readBody(req);
  if (body === null) {
    return reply(wantsText, 400, { ok: false, error: 'bad_request', message: "I couldn't read that request." });
  }

  const key = typeof body.key === 'string' ? body.key.trim() : '';
  const lat = parseCoord(body.lat ?? body.latitude);
  const lng = parseCoord(body.lng ?? body.lon ?? body.longitude);
  const text = typeof body.text === 'string' ? body.text.trim().slice(0, 500) : '';
  const accuracy = parseCoord(body.accuracy);

  if (key.length < 32) {
    return reply(wantsText, 401, { ok: false, error: 'invalid_key', message: "That key didn't work. Open Save This Place and make a new one." });
  }
  if (lat === null || lng === null || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    return reply(wantsText, 400, { ok: false, error: 'invalid_location', message: "I couldn't get your location, so nothing was saved." });
  }

  // Look up the area and (if they said something) a clean title, at the same time.
  const [where, spoken] = await Promise.all([
    describeLocation(lat, lng),
    text ? titleFromSpeech(text) : Promise.resolve(null)
  ]);

  let name, notes = '', category = 'default', unsorted;
  if (spoken) {
    name = spoken.title; notes = spoken.notes; category = spoken.category; unsorted = false;
  } else {
    name = where.near ? `Near ${where.near}` : 'Pinned spot';
    unsorted = true;
  }
  const subtype = detectSubtype(`${name} ${notes} ${text}`, category);

  let result;
  try {
    const res = await fetchWithTimeout(`${SUPABASE_URL}/rest/v1/rpc/quick_save_place`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'apikey': SUPABASE_ANON_KEY, 'Authorization': `Bearer ${SUPABASE_ANON_KEY}` },
      body: JSON.stringify({
        p_key: key, p_lat: lat, p_lng: lng, p_name: name, p_notes: notes,
        p_region: where.region, p_category: category, p_subtype: subtype,
        p_accuracy: accuracy, p_unsorted: unsorted
      })
    }, 8000);
    if (res.status === 404) {
      return reply(wantsText, 503, { ok: false, error: 'setup_needed', message: 'Hands-free saving needs a one-time database setup first.' });
    }
    result = await res.json();
    if (!res.ok) {
      return reply(wantsText, 502, { ok: false, error: 'save_failed', message: "Something went wrong and the place wasn't saved." });
    }
  } catch (e) {
    return reply(wantsText, 504, { ok: false, error: 'unreachable', message: "I couldn't reach Save This Place. Nothing was saved." });
  }

  if (!result?.ok) {
    const messages = {
      invalid_key: "That key didn't work. Open Save This Place and make a new one.",
      invalid_location: "I couldn't get your location, so nothing was saved.",
      rate_limited: "That's a lot of saves in one hour. Try again in a bit."
    };
    const status = result?.error === 'invalid_key' ? 401 : result?.error === 'rate_limited' ? 429 : 400;
    return reply(wantsText, status, { ok: false, error: result?.error || 'save_failed', message: messages[result?.error] || "The place wasn't saved." });
  }

  return reply(wantsText, 200, { ok: true, id: result.id, name: result.name, unsorted, message: `Saved. ${result.name}.` });
}
