import { createClient } from '@supabase/supabase-js';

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
  const { error } = await supabase.auth.signOut();
  if (error) throw error;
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

export async function getCurrentUser() {
  // getSession reads the saved login from local storage. Wrap it in a hard
  // timeout so startup always finishes, even if the library stalls.
  const sessionResult = await withTimeout(
    supabase.auth.getSession(),
    2500,
    { data: { session: null } }
  );
  const user = sessionResult?.data?.session?.user;
  if (!user) return null;
  let name = user.email ? user.email.split('@')[0] : 'friend';
  // Profile name is best-effort and also time-limited; never block startup on it.
  const profileResult = await withTimeout(
    supabase.from('profiles').select('name').eq('id', user.id).maybeSingle(),
    2500,
    { data: null }
  );
  if (profileResult?.data?.name) name = profileResult.data.name;
  return {
    id: user.id,
    email: user.email,
    name,
    createdAt: user.created_at
  };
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
    hasPhoto: !!row.photo,
    photo: row.photo,
    createdAt: new Date(row.created_at).getTime()
  };
}

export async function fetchPlaces() {
  const { data, error } = await supabase
    .from('places')
    .select('*')
    .order('created_at', { ascending: false });
  if (error) throw error;
  return (data || []).map(rowToPlace);
}

export async function createPlace({ name, notes, lat, lng, accuracy, category, categoryOverride, photo, region, subtype }) {
  // Read the user id from the local session (instant, never hangs) rather than
  // getUser(), which is a network round-trip that can stall on iOS PWAs.
  const { data: sessionData } = await supabase.auth.getSession();
  const userId = sessionData?.session?.user?.id;
  if (!userId) throw new Error('Not signed in');
  const { data, error } = await supabase
    .from('places')
    .insert({
      user_id: userId,
      name, notes: notes || '', lat, lng, accuracy,
      category, category_override: categoryOverride || null,
      region: region || null,
      subtype: subtype || null,
      photo: photo || null
    })
    .select()
    .single();
  if (error) throw error;
  return rowToPlace(data);
}

export async function updatePlace(id, { name, notes, categoryOverride, subtype, photo, region }) {
  const patch = { updated_at: new Date().toISOString() };
  if (name !== undefined) patch.name = name;
  if (notes !== undefined) patch.notes = notes;
  if (categoryOverride !== undefined) patch.category_override = categoryOverride;
  if (subtype !== undefined) patch.subtype = subtype;
  if (photo !== undefined) patch.photo = photo;
  if (region !== undefined) patch.region = region;
  const { data, error } = await supabase
    .from('places')
    .update(patch)
    .eq('id', id)
    .select()
    .single();
  if (error) throw error;
  return rowToPlace(data);
}

export async function deletePlace(id) {
  const { error } = await supabase.from('places').delete().eq('id', id);
  if (error) throw error;
}

// ============ REVERSE GEOCODING (free, via OpenStreetMap Nominatim) ============
export async function reverseGeocode(lat, lng) {
  try {
    const url = `https://nominatim.openstreetmap.org/reverse?lat=${lat}&lon=${lng}&format=json&zoom=10&accept-language=en`;
    const res = await fetch(url, { headers: { 'Accept': 'application/json' } });
    if (!res.ok) return null;
    const data = await res.json();
    const a = data.address || {};
    const state = a.state || a.region || a.province || a['state_district'] || null;
    const country = a.country || null;
    if (state && country) return `${state}, ${country}`;
    if (country) return country;
    return null;
  } catch (e) {
    console.warn("reverseGeocode failed:", e);
    return null;
  }
}

// ============ ASK (calls our serverless function) ============
export async function callAsk({ system, messages, max_tokens }) {
  const res = await fetch('/api/ask', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ system, messages, max_tokens })
  });
  if (!res.ok) throw new Error(`Ask failed (${res.status})`);
  return res.json();
}
