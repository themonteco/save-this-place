// Reads a location out of pasted text: an Apple Maps link, a Google Maps
// link, or plain coordinates. Shared by the app and the /api/resolve-link
// endpoint. Pure functions, no network.

function valid(lat, lng) {
  return Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180 && !(lat === 0 && lng === 0);
}
function pair(a, b) {
  const lat = Number(a), lng = Number(b);
  return valid(lat, lng) ? { lat, lng } : null;
}
function clean(name) {
  if (!name) return '';
  let s = String(name);
  try { s = decodeURIComponent(s.replace(/\+/g, ' ')); } catch (e) { s = s.replace(/\+/g, ' '); }
  s = s.replace(/\s+/g, ' ').trim();
  // A "name" that is only coordinates or a street address number run is not a name.
  if (/^[-+]?\d+(\.\d+)?\s*,\s*[-+]?\d+(\.\d+)?$/.test(s)) return '';
  return s.slice(0, 120);
}

const NUM = '([-+]?\\d{1,3}(?:\\.\\d+)?)';
const PAIR = new RegExp(`${NUM}\\s*(?:,|%2C)\\s*${NUM}`, 'i');

// Returns { lat, lng, name } or null.
export function parseMapLink(input) {
  const text = String(input || '').trim();
  if (!text) return null;

  // Plain coordinates: "34.1184, -118.3004"
  const plain = text.match(new RegExp(`^\\(?\\s*${NUM}\\s*[, ]\\s*${NUM}\\s*\\)?$`));
  if (plain) { const p = pair(plain[1], plain[2]); return p ? { ...p, name: '' } : null; }

  // geo: URIs, e.g. geo:34.1,-118.3?q=Name
  const geo = text.match(new RegExp(`geo:${NUM},${NUM}`, 'i'));
  if (geo) { const p = pair(geo[1], geo[2]); if (p) return { ...p, name: '' }; }

  const urlMatch = text.match(/https?:\/\/[^\s<>"']+/i);
  if (!urlMatch) return null;
  let url;
  try { url = new URL(urlMatch[0]); } catch (e) { return null; }
  const host = url.hostname.toLowerCase();
  const q = url.searchParams;
  const href = url.href;

  // ---------- Apple Maps ----------
  if (host === 'maps.apple.com' || host.endsWith('.maps.apple.com') || host === 'maps.apple') {
    const name = clean(q.get('name') || (q.get('q') && !PAIR.test(q.get('q')) ? q.get('q') : '') || q.get('address') || '');
    for (const key of ['coordinate', 'll', 'sll', 'center', 'q', 'daddr']) {
      const m = (q.get(key) || '').match(PAIR);
      if (m) { const p = pair(m[1], m[2]); if (p) return { ...p, name }; }
    }
    return null;
  }

  // ---------- Google Maps ----------
  if (/(^|\.)google\.[a-z.]+$/.test(host) || host === 'maps.app.goo.gl' || host === 'goo.gl') {
    let name = '';
    const placeSeg = url.pathname.match(/\/maps\/place\/([^/@]+)/);
    if (placeSeg) name = clean(placeSeg[1]);
    if (!name) { const qv = q.get('q') || q.get('query') || ''; if (qv && !PAIR.test(qv)) name = clean(qv); }

    // The pin itself: ...!3d<lat>!4d<lng>
    const pin = href.match(new RegExp(`!3d${NUM}!4d${NUM}`));
    if (pin) { const p = pair(pin[1], pin[2]); if (p) return { ...p, name }; }
    // Explicit query coordinates
    for (const key of ['q', 'query', 'll', 'destination', 'daddr', 'center', 'viewpoint']) {
      const m = (q.get(key) || '').match(new RegExp(`^(?:loc:)?\\s*${NUM}\\s*,\\s*${NUM}`));
      if (m) { const p = pair(m[1], m[2]); if (p) return { ...p, name }; }
    }
    // The map view centre: /@<lat>,<lng>,17z
    const at = href.match(new RegExp(`/@${NUM},${NUM}`));
    if (at) { const p = pair(at[1], at[2]); if (p) return { ...p, name }; }
    return null;
  }

  // ---------- Anything else: accept a clear ll= / q= coordinate pair ----------
  for (const key of ['ll', 'q', 'query', 'center', 'coordinate']) {
    const m = (q.get(key) || '').match(new RegExp(`^${NUM}\\s*,\\s*${NUM}$`));
    if (m) { const p = pair(m[1], m[2]); if (p) return { ...p, name: '' }; }
  }
  return null;
}

// Short links hide the location behind a redirect and need the server to follow them.
const SHORT_HOSTS = ['maps.app.goo.gl', 'goo.gl', 'maps.apple', 'g.co'];
export function needsResolving(input) {
  const m = String(input || '').match(/https?:\/\/[^\s<>"']+/i);
  if (!m) return false;
  try { return SHORT_HOSTS.includes(new URL(m[0]).hostname.toLowerCase()); } catch (e) { return false; }
}

// Hosts the server is allowed to contact while following a short link.
export function isAllowedMapHost(hostname) {
  const h = String(hostname || '').toLowerCase();
  return SHORT_HOSTS.includes(h) || h === 'maps.apple.com' || h === 'consent.google.com'
    || /^(www\.|maps\.)?google\.[a-z]{2,3}(\.[a-z]{2})?$/.test(h);
}

export function firstUrl(input) {
  const m = String(input || '').match(/https?:\/\/[^\s<>"']+/i);
  return m ? m[0] : null;
}
