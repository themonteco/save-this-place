// Local storage for everything that has to survive having no signal:
// the queue of places waiting to upload, and a copy of the saved places list.
//
// Uses IndexedDB (roomy enough for photos). If IndexedDB is unavailable
// (private browsing, blocked storage), it falls back to localStorage, and if
// that fails too, to memory, so a save is never lost within the session.

const DB_NAME = 'save-this-place';
const STORE = 'kv';
const memory = new Map();
let dbPromise = null;

function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') return resolve(null);
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => { req.result.createObjectStore(STORE); };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch (e) { resolve(null); }
  });
  return dbPromise;
}

export async function kvGet(key) {
  const db = await openDb();
  if (db) {
    try {
      const value = await new Promise((resolve, reject) => {
        const req = db.transaction(STORE, 'readonly').objectStore(STORE).get(key);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      if (value !== undefined) return value;
    } catch (e) { /* fall through */ }
  }
  try {
    const raw = localStorage.getItem(`stp.kv.${key}`);
    if (raw != null) return JSON.parse(raw);
  } catch (e) { /* fall through */ }
  return memory.has(key) ? memory.get(key) : undefined;
}

export async function kvSet(key, value) {
  memory.set(key, value);
  const db = await openDb();
  if (db) {
    try {
      await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE, 'readwrite');
        tx.objectStore(STORE).put(value, key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      });
      return true;
    } catch (e) { /* fall through */ }
  }
  try { localStorage.setItem(`stp.kv.${key}`, JSON.stringify(value)); return true; }
  catch (e) { return false; }
}

// ---------- Queue of places waiting to upload ----------
export async function loadQueue(userId) {
  const q = await kvGet(`queue.${userId}`);
  return Array.isArray(q) ? q : [];
}
export async function saveQueue(userId, items) {
  return kvSet(`queue.${userId}`, items);
}

// ---------- Copy of the saved places, for opening the app with no signal ----------
// Photos are left out of the copy to keep it small; they come back when online.
export async function loadCachedPlaces(userId) {
  const list = await kvGet(`places.${userId}`);
  return Array.isArray(list) ? list : null;
}
export async function cachePlaces(userId, places) {
  const slim = places.filter((p) => !p.pending).map((p) => ({ ...p, photo: null }));
  return kvSet(`places.${userId}`, slim);
}

// ---------- Small per-device settings ----------
export function getSetting(key, fallback) {
  try { const v = localStorage.getItem(`stp.${key}`); return v == null ? fallback : JSON.parse(v); }
  catch (e) { return fallback; }
}
export function setSetting(key, value) {
  try { localStorage.setItem(`stp.${key}`, JSON.stringify(value)); } catch (e) {}
}
export function clearSetting(key) {
  try { localStorage.removeItem(`stp.${key}`); } catch (e) {}
}

// ---------- Helpers ----------
export function isOnline() {
  return typeof navigator === 'undefined' || navigator.onLine !== false;
}

// True for "the request never reached the server" failures, which are safe to retry later.
export function isNetworkError(e) {
  if (!e) return false;
  if (e.isTimeout || e.name === 'AbortError') return true;
  if (!isOnline()) return true;
  const msg = String(e.message || e.details || e || '').toLowerCase();
  return msg.includes('failed to fetch') || msg.includes('load failed') || msg.includes('networkerror')
    || msg.includes('network request failed') || msg.includes('the network connection was lost')
    || msg.includes('the internet connection appears to be offline') || msg.includes('fetch failed')
    || msg.includes('timed out');
}

export function newId() {
  try { if (crypto?.randomUUID) return crypto.randomUUID(); } catch (e) {}
  // RFC 4122 version 4 fallback for older browsers
  const b = new Uint8Array(16);
  (crypto?.getRandomValues ? crypto.getRandomValues(b) : b.forEach((_, i) => { b[i] = Math.floor(Math.random() * 256); }));
  b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

// Reject if a promise takes too long. The error is marked so callers can treat it as a network failure.
export function rejectAfter(promise, ms) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => { const e = new Error('Request timed out'); e.isTimeout = true; reject(e); }, ms);
    Promise.resolve(promise).then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
}
