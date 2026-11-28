// Vercel edge function: /api/resolve-link
//
// Short map links (maps.app.goo.gl/..., maps.apple/p/...) hide the location
// behind a redirect that a web page is not allowed to follow by itself.
// This follows the redirect on the server and returns the coordinates.
//
// It will only ever contact Apple Maps and Google Maps addresses. Any other
// address, at any step of the redirect, stops the request.

import { parseMapLink, isAllowedMapHost, firstUrl } from '../src/lib/maplinks.js';

export const config = { runtime: 'edge' };

const json = (status, body) => new Response(JSON.stringify(body), {
  status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }
});

async function fetchWithTimeout(resource, options, ms) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try { return await fetch(resource, { ...options, signal: controller.signal }); }
  finally { clearTimeout(timer); }
}

function allowed(urlString) {
  try {
    const u = new URL(urlString);
    return u.protocol === 'https:' && isAllowedMapHost(u.hostname) && !u.port && !u.username && !u.password;
  } catch (e) { return false; }
}

export default async function handler(req) {
  if (req.method !== 'POST') return json(405, { ok: false, error: 'method_not_allowed' });
  let body;
  try { body = await req.json(); } catch (e) { return json(400, { ok: false, error: 'bad_request' }); }
  const start = firstUrl(typeof body?.url === 'string' ? body.url.slice(0, 2000) : '');
  if (!start) return json(400, { ok: false, error: 'no_link' });

  // Already readable without the network?
  const direct = parseMapLink(start);
  if (direct) return json(200, { ok: true, ...direct });
  if (!allowed(start)) return json(400, { ok: false, error: 'unsupported_link' });

  let current = start;
  const headers = { 'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1', 'Accept-Language': 'en' };
  try {
    for (let hop = 0; hop < 6; hop++) {
      const res = await fetchWithTimeout(current, { redirect: 'manual', headers }, 6000);
      const location = res.headers.get('location');
      if (res.status >= 300 && res.status < 400 && location) {
        const next = new URL(location, current).href;
        const found = parseMapLink(next);
        if (found) return json(200, { ok: true, ...found });
        if (!allowed(next)) return json(422, { ok: false, error: 'not_found' });
        current = next;
        continue;
      }
      if (!res.ok) return json(422, { ok: false, error: 'not_found' });
      // No more redirects. Look for the pin in the first part of the page itself.
      const html = (await res.text()).slice(0, 400000);
      const patterns = [
        /!3d(-?\d{1,3}\.\d+)!4d(-?\d{1,3}\.\d+)/,
        /\/@(-?\d{1,3}\.\d+),(-?\d{1,3}\.\d+)/,
        /center=(-?\d{1,3}\.\d+)(?:%2C|,)(-?\d{1,3}\.\d+)/i,
        /"latitude":\s*(-?\d{1,3}\.\d+)\s*,\s*"longitude":\s*(-?\d{1,3}\.\d+)/
      ];
      for (const re of patterns) {
        const m = html.match(re);
        if (m) {
          const found = parseMapLink(`${m[1]}, ${m[2]}`);
          if (found) {
            const title = (html.match(/<meta[^>]+property="og:title"[^>]+content="([^"]{1,120})"/i) || [])[1] || '';
            return json(200, { ok: true, ...found, name: title.replace(/\s*[·\-|]\s*(Google Maps|Apple Maps).*$/i, '').trim() });
          }
        }
      }
      return json(422, { ok: false, error: 'not_found' });
    }
    return json(422, { ok: false, error: 'not_found' });
  } catch (e) {
    return json(504, { ok: false, error: 'unreachable' });
  }
}
