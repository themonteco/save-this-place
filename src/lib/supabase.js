import { createClient } from '@supabase/supabase-js';
import { getSetting, setSetting, clearSetting } from './offline.js';
import { compressImage } from './images.js';

const url = import.meta.env.VITE_SUPABASE_URL;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

if (!url || !anonKey) {
  console.warn('Missing VITE_SUPABASE_URL or VITE_SUPABASE_ANON_KEY. Set them in .env.local (dev) or Vercel env vars (production).');
}

export const supabase = createClient(url || '', anonKey || '', {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    // Must be true so password-reset links (which carry a recovery token in
    // the URL) can establish a temporary session and trigger the reset flow.
    detectSessionInUrl: true,
    // iOS home-screen PWAs deadlock on the default navigator.locks-based
    // auth lock, which freezes the app on the loading screen. Replace it
    // with a no-op lock that just runs the work directly.
    lock: async (_name, _acquireTimeout, fn) => await fn(),
  }
});

// ============ AUTH ============
export async function signUp({ email, password, name }) {
  const { data, error } = await supabase.auth.signUp({ email, password });
  if (error) throw error;
  const userId = data.user?.id;
  if (userId && name) {
    await supabase.from('profiles').upsert({ id: userId, name });
  }
  return data;
}

export async function signIn({ email, password }) {
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) throw error;
  return data;
}

export async function signOut() {
  clearSetting('user');
  let error = null;
  try { ({ error } = await supabase.auth.signOut()); } catch (e) { error = e; }
  if (error) {
    // The server couldn't be reached (no signal), so the library kept the login.
    // Signing out must still remove it from this phone.
    try {
      Object.keys(localStorage).filter((k) => /^sb-.+-auth-token/.test(k)).forEach((k) => localStorage.removeItem(k));
    } catch (e) {}
  }
}

// Race any promise against a timeout so a stalled call can never hang the app.
// On iOS PWAs the supabase-js startup routine can occasionally stall forever,
// which used to leave the app stuck on the loading screen.
function withTimeout(promise, ms, fallback) {
  return Promise.race([
    Promise.resolve(promise).catch(() => fallback),
    new Promise((resolve) => setTimeout(() => resolve(fallback), ms)),
  ]);
}

// The login that supabase-js keeps on this device. It stays in storage while
// offline even when the short-lived access token has expired, and is removed
// only on a real sign-out. Used to recognize the user with no signal.
function storedSessionUserId() {
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!/^sb-.+-auth-token$/.test(key || '')) continue;
      const parsed = JSON.parse(localStorage.getItem(key) || 'null');
      const id = parsed?.user?.id || parsed?.currentSession?.user?.id;
      if (id) return id;
    }
  } catch (e) {}
  return null;
}

export async function getCurrentUser() {
  // getSession reads the saved login from local storage. Wrap it in a hard
  // timeout so startup always finishes, even if the library stalls.
  const sessionResult = await withTimeout(
    supabase.auth.getSession(),
    2500,
    { data: { session: null } }
  );
  const user = sessionResult?.data?.session?.user;
  const cached = getSetting('user', null);

  if (!user) {
    // No usable session right now. With no signal the access token cannot be
    // refreshed, so the library reports nobody signed in even though the login
    // is still on the device. In that case keep the person in the app.
    if (cached?.id && storedSessionUserId() === cached.id) return { ...cached, offline: true };
    return null;
  }

  let name = (cached?.id === user.id && cached.name) || (user.email ? user.email.split('@')[0] : 'friend');
  // Profile name is best-effort and also time-limited; never block startup on it.
  const profileResult = await withTimeout(
    supabase.from('profiles').select('name').eq('id', user.id).maybeSingle(),
    2500,
    { data: null }
  );
  if (profileResult?.data?.name) name = profileResult.data.name;
  const result = { id: user.id, email: user.email, name, createdAt: user.created_at };
  setSetting('user', result);
  return result;
}

export function onAuthChange(cb) {
  return supabase.auth.onAuthStateChange((event, session) => cb(session, event));
}

export async function requestPasswordReset(email) {
  // Sends a reset email. The link returns the user to the app with a recovery
  // token in the URL, which fires a PASSWORD_RECOVERY auth event.
  const { error } = await supabase.auth.resetPasswordForEmail(email, {
    redirectTo: window.location.origin,
  });
  if (error) throw error;
}

export async function updatePassword(newPassword) {
  const { error } = await supabase.auth.updateUser({ password: newPassword });
  if (error) throw error;
}

// Permanently deletes the signed-in account. Places, photos, and the hands-free key go with it
// (the database removes them when the account row is deleted). Needs migration-005.
export async function deleteAccount() {
  const { error } = await supabase.rpc('delete_my_account');
  if (error) {
    if (error.code === 'PGRST202' || error.code === '42883' || /delete_my_account/.test(String(error.message || ''))) error.setupNeeded = true;
    throw error;
  }
}

// ============ PLACES ============
function rowToPlace(row) {
  return {
    id: row.id,
    name: row.name,
    notes: row.notes || '',
    lat: row.lat,
    lng: row.lng,
    accuracy: row.accuracy,
    category: row.category,
    categoryOverride: row.category_override,
    region: row.region || null,
    subtype: row.subtype || null,
    unsorted: !!row.unsorted,
    source: row.source || null,
    folder: row.folder || null,
    hasPhoto: row.has_photo ?? !!row.photo,
    photo: row.photo || null,
    thumb: row.thumb || null,
    createdAt: new Date(row.created_at).getTime()
  };
}

// The list leaves the full photo behind: only the small preview comes down.
const LIST_COLUMNS = 'id,name,notes,lat,lng,accuracy,category,category_override,region,subtype,unsorted,source,folder,thumb,has_photo,created_at';
export async function fetchPlaces() {
  const light = await supabase.from('places').select(LIST_COLUMNS).order('created_at', { ascending: false });
  if (!light.error) return (light.data || []).map(rowToPlace);
  if (!missingOptionalColumn(light.error)) throw light.error;
  // The database hasn't had the latest update yet: load everything the old way.
  const { data, error } = await supabase
    .from('places')
    .select('*')
    .order('created_at', { ascending: false });
  if (error) throw error;
  return (data || []).map(rowToPlace);
}

// The full photo for one place. Returns null when it has none or the lookup fails.
export async function getPlacePhoto(id) {
  try {
    const { data, error } = await supabase.from('places').select('photo').eq('id', id).maybeSingle();
    if (error) return null;
    return data?.photo || null;
  } catch (e) { return null; }
}

// A small preview of a photo, for lists and the map.
export async function thumbOf(source) {
  try {
    // Accepts a picked file or a photo already stored as a data URL.
    const file = typeof source === 'string' ? await (await fetch(source)).blob() : source;
    return await compressImage(file, 96, 0.6);
  } catch (e) { console.log("BFDBG thumbOfErr", String(e && (e.message || e.type || e)), typeof source, String(source).slice(0,30), String(source).length); return null; }
}

// If the database is missing a newer optional column (the migration has not
// been run yet), drop that one field and try again instead of failing the save.
const OPTIONAL_COLUMNS = ['unsorted', 'source', 'region', 'subtype', 'folder', 'thumb', 'has_photo'];
function missingOptionalColumn(error) {
  const msg = String(error?.message || '');
  if (error?.code !== 'PGRST204' && error?.code !== '42703' && !/column/i.test(msg)) return null;
  return OPTIONAL_COLUMNS.find((c) => new RegExp(`['"\\s.]${c}['"\\s]`).test(` ${msg} `)) || null;
}
async function withColumnFallback(payload, run) {
  let body = { ...payload };
  for (let attempt = 0; attempt < OPTIONAL_COLUMNS.length + 1; attempt++) {
    const { data, error } = await run(body);
    if (!error) return data;
    const col = missingOptionalColumn(error);
    if (!col || !(col in body)) throw error;
    delete body[col];
  }
  throw new Error('Could not save');
}

async function currentUserId() {
  // Read the user id from the local session (instant, never hangs) rather than
  // getUser(), which is a network round-trip that can stall on iOS PWAs.
  const { data: sessionData } = await supabase.auth.getSession();
  const userId = sessionData?.session?.user?.id;
  if (!userId) { const e = new Error('Not signed in'); e.code = 'NO_SESSION'; throw e; }
  return userId;
}

// `id` and `createdAt` may be supplied by the app. A place saved with no signal
// keeps its original id and time when it uploads later, and uploading the same
// id twice is harmless: the second attempt is recognized and treated as done.
export async function createPlace({ id, name, notes, lat, lng, accuracy, category, categoryOverride, photo, thumb, region, subtype, unsorted, source, folder, createdAt }) {
  const userId = await currentUserId();
  const payload = {
    user_id: userId,
    name, notes: notes || '', lat, lng, accuracy: accuracy ?? null,
    category: category || null, category_override: categoryOverride || null,
    region: region || null,
    subtype: subtype || null,
    photo: photo || null,
    thumb: thumb || null,
    unsorted: !!unsorted,
    source: source || 'app'
  };
  // Only sent when set, so saves keep working on a database without the folder column.
  if (folder) payload.folder = folder;
  if (id) payload.id = id;
  if (createdAt) payload.created_at = new Date(createdAt).toISOString();
  try {
    const data = await withColumnFallback(payload, (body) =>
      supabase.from('places').insert(body).select().single());
    return rowToPlace(data);
  } catch (error) {
    // 23505 = this id is already saved (an earlier attempt got through).
    if (id && error?.code === '23505') {
      const { data, error: readError } = await supabase.from('places').select('*').eq('id', id).maybeSingle();
      if (!readError && data) return rowToPlace(data);
    }
    throw error;
  }
}

export async function updatePlace(id, { name, notes, categoryOverride, category, subtype, photo, thumb, region, unsorted, folder }) {
  const patch = { updated_at: new Date().toISOString() };
  if (name !== undefined) patch.name = name;
  if (notes !== undefined) patch.notes = notes;
  if (categoryOverride !== undefined) patch.category_override = categoryOverride;
  if (category !== undefined) patch.category = category;
  if (subtype !== undefined) patch.subtype = subtype;
  if (photo !== undefined) patch.photo = photo;
  if (thumb !== undefined) patch.thumb = thumb;
  if (region !== undefined) patch.region = region;
  if (unsorted !== undefined) patch.unsorted = unsorted;
  if (folder !== undefined) patch.folder = folder || null;
  const data = await withColumnFallback(patch, (body) =>
    supabase.from('places').update(body).eq('id', id).select().single());
  return rowToPlace(data);
}

export async function deletePlace(id) {
  const { error } = await supabase.from('places').delete().eq('id', id);
  if (error) throw error;
}

// ============ REVERSE GEOCODING (free, via OpenStreetMap Nominatim) ============
// Returns { region: "California, United States", near: "Sunset Boulevard" }.
// Either part can be null. Never throws, and gives up after a few seconds.
export async function describeLocation(lat, lng, timeoutMs = 4000) {
  const empty = { region: null, near: null };
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const reqUrl = `https://nominatim.openstreetmap.org/reverse?lat=${lat}&lon=${lng}&format=json&zoom=17&addressdetails=1&accept-language=en`;
    const res = await fetch(reqUrl, { headers: { 'Accept': 'application/json' }, signal: controller?.signal });
    if (!res.ok) return empty;
    const data = await res.json();
    const a = data.address || {};
    const state = a.state || a.region || a.province || a['state_district'] || null;
    const country = a.country || null;
    const region = state && country ? `${state}, ${country}` : (country || null);
    const near = a.tourism || a.leisure || a.natural || a.amenity || a.shop || a.road || a.pedestrian || a.path
      || a.neighbourhood || a.suburb || a.hamlet || a.village || a.town || a.city || a.county || null;
    return { region, near };
  } catch (e) {
    return empty;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function reverseGeocode(lat, lng) {
  return (await describeLocation(lat, lng)).region;
}

// ============ ASK (calls our serverless function) ============
export async function callAsk({ system, messages, max_tokens }, timeoutMs = 12000) {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const res = await fetch('/api/ask', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ system, messages, max_tokens }),
      signal: controller?.signal
    });
    if (!res.ok) throw new Error(`Ask failed (${res.status})`);
    return await res.json();
  } finally {
    if (timer) clearTimeout(timer);
  }
}

// ============ HANDS-FREE KEY (for the Siri Shortcut) ============
// The key is made on the device. Only its SHA-256 hash is stored in the
// database, so the key itself cannot be read back from the server.
async function sha256Hex(text) {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
function randomKey() {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  let bin = ''; bytes.forEach((b) => { bin += String.fromCharCode(b); });
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function markSetupNeeded(error) {
  const msg = String(error?.message || '');
  if (error?.code === '42P01' || error?.code === 'PGRST205' || /quick_keys/.test(msg)) error.setupNeeded = true;
  return error;
}

export async function getQuickKeyStatus() {
  const userId = await currentUserId();
  const { data, error } = await supabase.from('quick_keys').select('created_at,last_used_at').eq('user_id', userId).maybeSingle();
  if (error) throw markSetupNeeded(error);
  return data ? { exists: true, createdAt: data.created_at, lastUsedAt: data.last_used_at } : { exists: false };
}

// Makes a new key and replaces any older one (the older one stops working).
export async function createQuickKey() {
  const userId = await currentUserId();
  const key = randomKey();
  const key_hash = await sha256Hex(key);
  const { error } = await supabase.from('quick_keys')
    .upsert({ user_id: userId, key_hash, created_at: new Date().toISOString(), last_used_at: null }, { onConflict: 'user_id' });
  if (error) throw markSetupNeeded(error);
  return key;
}

export async function revokeQuickKey() {
  const userId = await currentUserId();
  const { error } = await supabase.from('quick_keys').delete().eq('user_id', userId);
  if (error) throw markSetupNeeded(error);
}
