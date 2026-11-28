// Vercel edge function: /api/keepalive
//
// Supabase pauses free projects that sit unused for about a week, which takes
// the whole app down until someone restores it by hand. A daily scheduled call
// to this endpoint (see vercel.json) runs one tiny database query so the
// project always counts as in use. It reads nothing private: with the public
// key and row security, the query returns no rows.

export const config = { runtime: 'edge' };

export default async function handler() {
  const url = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
  const key = process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY;
  const json = (status, body) => new Response(JSON.stringify(body), {
    status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }
  });
  if (!url || !key) return json(500, { ok: false, error: 'not_configured' });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(`${url}/rest/v1/places?select=id&limit=1`, {
      headers: { apikey: key, Authorization: `Bearer ${key}` },
      signal: controller.signal
    });
    return json(res.ok ? 200 : 502, { ok: res.ok, database: res.status, at: new Date().toISOString() });
  } catch (e) {
    return json(504, { ok: false, error: 'unreachable', at: new Date().toISOString() });
  } finally {
    clearTimeout(timer);
  }
}
