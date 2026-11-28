// Ways to get a location that are not "where I am standing right now":
// a pasted map link, an address search, or the location stored inside a photo.

import exifr from 'exifr/dist/lite.esm.mjs';
import { parseMapLink, needsResolving } from './maplinks.js';

async function fetchJson(url, options = {}, timeoutMs = 8000) {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const res = await fetch(url, { ...options, signal: controller?.signal });
    let data = null;
    try { data = await res.json(); } catch (e) {}
    return { ok: res.ok, status: res.status, data };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

// Turns pasted text into { lat, lng, name }. Throws an Error with a
// message that is safe to show the person when it can't.
export async function locationFromText(text) {
  const direct = parseMapLink(text);
  if (direct) return direct;
  if (!needsResolving(text)) {
    throw new Error("I couldn't find a location in that. Paste a link from Apple Maps or Google Maps, or coordinates like 34.05, -118.24.");
  }
  let result;
  try {
    result = await fetchJson('/api/resolve-link', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: text })
    }, 15000);
  } catch (e) {
    const err = new Error("No signal. Short links need a connection to open."); err.isTimeout = true; throw err;
  }
  if (result.ok && result.data?.ok) return { lat: result.data.lat, lng: result.data.lng, name: result.data.name || '' };
  throw new Error("That link didn't include a location I could read. Open it in Maps, share the place again, or drop a pin on the map instead.");
}

// Address or place-name search. Returns up to 6 results: { lat, lng, name, detail }.
export async function searchAddress(query, near) {
  const q = String(query || '').trim();
  if (q.length < 2) return [];
  const params = new URLSearchParams({ q, format: 'json', limit: '6', addressdetails: '1', 'accept-language': 'en' });
  if (near && Number.isFinite(near.lat) && Number.isFinite(near.lng)) {
    // Prefer results near the person without excluding the rest of the world.
    const d = 1.5;
    params.set('viewbox', `${near.lng - d},${near.lat + d},${near.lng + d},${near.lat - d}`);
  }
  const result = await fetchJson(`https://nominatim.openstreetmap.org/search?${params}`, { headers: { Accept: 'application/json' } }, 8000);
  if (!result.ok || !Array.isArray(result.data)) throw new Error('Search is unavailable right now.');
  return result.data.map((r) => {
    const lat = Number(r.lat), lng = Number(r.lon);
    const parts = String(r.display_name || '').split(',').map((s) => s.trim()).filter(Boolean);
    const name = r.name || parts[0] || q;
    const detail = parts.filter((p) => p !== name).slice(0, 3).join(', ');
    return { lat, lng, name, detail };
  }).filter((r) => Number.isFinite(r.lat) && Number.isFinite(r.lng));
}

// Reads where and when a photo was taken from the photo file itself.
// Returns { lat, lng, takenAt } with nulls for whatever the photo does not carry.
export async function readPhotoMeta(file) {
  const out = { lat: null, lng: null, takenAt: null };
  try {
    const meta = await exifr.parse(file);
    if (!meta) return out;
    const lat = meta.latitude, lng = meta.longitude;
    if (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(lat === 0 && lng === 0)) {
      out.lat = lat; out.lng = lng;
    }
    const when = meta.DateTimeOriginal || meta.CreateDate;
    const t = when instanceof Date ? when.getTime() : NaN;
    // Ignore missing, future, or absurdly old dates.
    if (Number.isFinite(t) && t < Date.now() + 86400000 && t > Date.UTC(1990, 0, 1)) out.takenAt = t;
  } catch (e) { /* not a photo with readable details: treat as having none */ }
  return out;
}
