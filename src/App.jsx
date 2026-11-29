import { useState, useEffect, useRef, useMemo } from "react";
import { motion, AnimatePresence, useIsPresent } from "framer-motion";
import {
  MapPin, Mic, X, Trash2, Check, Navigation, Map,
  Share2, Copy, Send, Camera, Pencil, Search, Sparkles,
  ArrowUp, BookOpen, RefreshCw, LogOut, ChevronRight, ChevronDown, AlertCircle, Keyboard,
  CloudOff, Zap, Inbox,
  Folder, Eye, EyeOff, Image as ImageIcon, Link2, Plus, LocateFixed, Route, Maximize2
} from "lucide-react";
import MapView, { MiniMap } from "./MapView.jsx";
import { locationFromText, searchAddress, readPhotoMeta } from "./lib/geo.js";
import {
  signUp as sbSignUp, signIn as sbSignIn, signOut as sbSignOut,
  getCurrentUser, onAuthChange,
  requestPasswordReset, updatePassword,
  fetchPlaces, createPlace, updatePlace, deletePlace as sbDeletePlace, getPlacePhoto, thumbOf,
  callAsk, reverseGeocode, describeLocation,
  getQuickKeyStatus, createQuickKey, revokeQuickKey, deleteAccount
} from "./lib/supabase.js";
import {
  loadQueue, saveQueue, loadCachedPlaces, cachePlaces,
  getSetting, setSetting, clearSetting, isOnline, isNetworkError, newId, rejectAfter
} from "./lib/offline.js";
import { CATEGORIES, CATEGORY_ORDER, SUBTYPES, categorize, detectSubtype, getSubtypeMeta } from "./lib/classify.js";

/* ============================================================
   DESIGN TOKENS
   A single dark glass system. One warm accent, used sparingly.
   ============================================================ */
const T = {
  bg: "#07080C",
  text: "#F7F8FA",
  sub: "rgba(247,248,250,0.64)",
  mute: "rgba(247,248,250,0.44)",
  faint: "rgba(247,248,250,0.26)",
  line: "rgba(255,255,255,0.10)",
  lineHi: "rgba(255,255,255,0.18)",
  glass: "rgba(255,255,255,0.055)",
  glassHi: "rgba(255,255,255,0.09)",
  panel: "rgba(17,18,25,0.82)",
  accent: "#FF7A45",
  accentDeep: "#E85D2C",
  accentSoft: "rgba(255,122,69,0.16)",
  danger: "#FF6B6B",
  dangerSoft: "rgba(255,107,107,0.14)",
  ok: "#5BD3A1",
  okSoft: "rgba(91,211,161,0.14)",
};

function alpha(hex, a) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

const BLUR = "blur(28px) saturate(160%)";

// Translucent panel with a hairline and a top specular edge.
const glass = (extra = {}) => ({
  background: T.glass,
  border: `1px solid ${T.line}`,
  boxShadow: "inset 0 1px 0 rgba(255,255,255,0.08)",
  ...extra,
});
// Same, but with real backdrop blur (use for sheets, bars, floating UI only).
const frosted = (extra = {}) => ({
  background: T.panel,
  backdropFilter: BLUR,
  WebkitBackdropFilter: BLUR,
  border: `1px solid ${T.line}`,
  boxShadow: "inset 0 1px 0 rgba(255,255,255,0.10), 0 24px 60px -24px rgba(0,0,0,0.8)",
  ...extra,
});

/* ============================================================
   DOMAIN DATA
   ============================================================ */
const SUGGESTED_PROMPTS = ["What's near me?", "Plan a small day trip", "A good food spot", "Somewhere quiet in nature"];

/* ============================================================
   HELPERS
   ============================================================ */
function getCategoryKey(p) { return p.categoryOverride || p.category || categorize(p.name); }
function timeAgo(ts) {
  const d = Date.now() - ts, m = Math.floor(d / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const days = Math.floor(h / 24);
  if (days < 7) return `${days}d ago`;
  const date = new Date(ts);
  const sameYear = date.getFullYear() === new Date().getFullYear();
  return date.toLocaleDateString(undefined, sameYear ? { month: "short", day: "numeric" } : { month: "short", day: "numeric", year: "numeric" });
}
// The exact moment, for telling apart places that were auto-named the same.
function whenExact(ts) {
  const date = new Date(ts), now = new Date();
  const time = date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const dayStart = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((dayStart(now) - dayStart(date)) / 86400000);
  if (days === 0) return `Today ${time}`;
  if (days === 1) return `Yesterday ${time}`;
  const sameYear = date.getFullYear() === now.getFullYear();
  return `${date.toLocaleDateString(undefined, sameYear ? { month: "short", day: "numeric" } : { month: "short", day: "numeric", year: "numeric" })}, ${time}`;
}
// Sign-in problems in plain words.
function authMessage(e, fallback) {
  const m = String(e?.message || "");
  if (isNetworkError(e) || /failed to fetch|load failed|network/i.test(m)) return "Can't reach the server. Check your signal and try again.";
  if (/invalid login credentials/i.test(m)) return "That email or password isn't right.";
  if (/email not confirmed/i.test(m)) return "Confirm your email first. Check your inbox for the link.";
  if (/already registered|already been registered|user already exists/i.test(m)) return "That email already has an account. Sign in instead.";
  if (/rate limit|too many/i.test(m)) return "Too many tries. Wait a minute and try again.";
  if (/password/i.test(m) && /weak|short|characters/i.test(m)) return "Pick a longer password, at least 6 characters.";
  return m || fallback;
}
const firstAuthMode = () => (getSetting("hadAccount", false) ? "signin" : "signup");
function haversineMiles(lat1, lng1, lat2, lng2) {
  const R = 3958.8, toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1), dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}
function formatDistance(m) {
  if (m == null || isNaN(m)) return null;
  if (m < 0.1) return "<0.1 mi";
  if (m < 10) return `${m.toFixed(1)} mi`;
  return `${Math.round(m)} mi`;
}
function isValidEmail(s) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test((s || "").trim()); }
function initialsOf(name) {
  if (!name) return "?";
  const parts = name.trim().split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function compressImage(file, maxW = 1000, q = 0.82) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      const img = new Image();
      img.onload = () => {
        const s = Math.min(1, maxW / img.width);
        const w = Math.round(img.width * s), h = Math.round(img.height * s);
        const c = document.createElement("canvas");
        c.width = w; c.height = h;
        c.getContext("2d").drawImage(img, 0, 0, w, h);
        resolve(c.toDataURL("image/jpeg", q));
      };
      img.onerror = reject;
      img.src = e.target.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

async function generateTitleFromTranscript(transcript, location) {
  const system = `You convert raw spoken descriptions of places into clean, short titles for a "save this place" app.

Respond with VALID JSON ONLY, no markdown fences, no preamble:
{
  "title": "<2-6 word clean title>",
  "notes": "<extra context from what they said, or empty string>",
  "category": "<food | nature | camping | shop | city | default>"
}

TITLE RULES:
- Maximum 6 words. Title case.
- Include the landmark or place name they mentioned (Ojai, Mt. Tam, etc.)
- Use a hyphen for sub-title when there is descriptive detail
- No periods, no quotes

EXAMPLES:
"It's a waterfall near Ojai" -> {"title":"Ojai Waterfall","notes":"","category":"nature"}
"A big waterfall with a short hike near Ojai" -> {"title":"Ojai Waterfall - Short Hike","notes":"Big waterfall, short hike","category":"nature"}
"This is the best taco spot in the mission" -> {"title":"Mission Tacos","notes":"Best in the neighborhood","category":"food"}
"um my favorite coffee place on third street" -> {"title":"Third Street Coffee","notes":"Favorite spot","category":"food"}`;

  const userMsg = `Raw transcript: "${transcript}"
Approximate location: ${location ? `${location.lat.toFixed(4)}, ${location.lng.toFixed(4)}` : "unknown"}`;

  try {
    const data = await callAsk({ system, messages: [{ role: "user", content: userMsg }], max_tokens: 300 });
    const text = (data.content || []).map((c) => c.type === "text" ? c.text : "").join("").trim();
    const clean = text.replace(/^```json\s*/i, "").replace(/^```\s*/i, "").replace(/```\s*$/i, "").trim();
    const parsed = JSON.parse(clean);
    if (parsed.title && typeof parsed.title === "string") return parsed;
    throw new Error("invalid response");
  } catch (e) {
    const fallback = transcript.trim().split(/\s+/).slice(0, 6).join(" ");
    return { title: fallback.charAt(0).toUpperCase() + fallback.slice(1), notes: "", category: categorize(transcript) };
  }
}

/* ============================================================
   SMALL UI PRIMITIVES
   ============================================================ */
function Spinner({ size = 28, color = T.accent }) {
  return (
    <div style={{
      width: size, height: size, borderRadius: "50%",
      border: `2px solid ${alpha("#FFFFFF", 0.10)}`,
      borderTopColor: color,
      animation: "stp-spin 0.9s linear infinite",
    }} />
  );
}

function Btn({ children, onClick, variant = "glass", disabled, style = {}, className = "", icon: Icon, size = "md" }) {
  const pad = size === "lg" ? "16px 20px" : size === "sm" ? "10px 14px" : "14px 18px";
  const fs = size === "lg" ? 17 : size === "sm" ? 14 : 15;
  const base = {
    width: "100%", padding: pad, borderRadius: 18, fontSize: fs, fontWeight: 600,
    display: "flex", alignItems: "center", justifyContent: "center", gap: 8,
    letterSpacing: "-0.01em", transition: "opacity 160ms ease, transform 160ms ease",
    opacity: disabled ? 0.45 : 1, position: "relative", overflow: "hidden",
  };
  const variants = {
    primary: {
      color: "#FFFFFF",
      background: `linear-gradient(180deg, ${T.accent} 0%, ${T.accentDeep} 100%)`,
      border: `1px solid ${alpha(T.accent, 0.6)}`,
      boxShadow: `inset 0 1px 0 rgba(255,255,255,0.35), 0 12px 30px -10px ${alpha(T.accent, 0.6)}`,
    },
    glass: { color: T.text, ...glass() },
    ghost: { color: T.sub, background: "transparent", border: "1px solid transparent" },
    danger: { color: T.danger, background: T.dangerSoft, border: `1px solid ${alpha(T.danger, 0.25)}` },
    dark: { color: T.text, background: "rgba(255,255,255,0.12)", border: `1px solid ${T.lineHi}`, boxShadow: "inset 0 1px 0 rgba(255,255,255,0.14)" },
  };
  return (
    <motion.button whileTap={disabled ? {} : { scale: 0.975 }} onClick={onClick} disabled={disabled} className={className} style={{ ...base, ...variants[variant], ...style }}>
      {Icon && <Icon size={size === "lg" ? 18 : 16} strokeWidth={2.2} />}
      <span>{children}</span>
    </motion.button>
  );
}

function IconBtn({ children, onClick, label, size = 34, style = {} }) {
  return (
    <motion.button whileTap={{ scale: 0.9 }} onClick={onClick} aria-label={label} className={size < 44 ? "stp-hit" : undefined}
      style={{ width: size, height: size, borderRadius: "50%", display: "flex", alignItems: "center", justifyContent: "center", color: T.sub, flexShrink: 0, ...glass(), ...style }}>
      {children}
    </motion.button>
  );
}

function Pill({ children, tint, active, onClick, style = {} }) {
  const c = tint || T.text;
  const base = {
    display: "inline-flex", alignItems: "center", gap: 6, padding: "7px 12px", borderRadius: 999,
    fontSize: 13, fontWeight: 600, letterSpacing: "-0.005em", whiteSpace: "nowrap",
    color: active ? "#0B0C10" : c,
    background: active ? c : (tint ? alpha(tint, 0.14) : T.glass),
    border: `1px solid ${active ? c : (tint ? alpha(tint, 0.25) : T.line)}`,
    transition: "background 160ms ease, color 160ms ease",
    ...style,
  };
  if (!onClick) return <span style={base}>{children}</span>;
  return <motion.button whileTap={{ scale: 0.95 }} onClick={onClick} style={base}>{children}</motion.button>;
}

function Eyebrow({ children, style = {} }) {
  return <p style={{ fontSize: 13, fontWeight: 600, color: T.mute, letterSpacing: "0.02em", textTransform: "uppercase", ...style }}>{children}</p>;
}
function Title({ children, size = 30, style = {} }) {
  return <h1 style={{ fontSize: size, fontWeight: 700, letterSpacing: "-0.03em", lineHeight: 1.08, color: T.text, margin: 0, ...style }}>{children}</h1>;
}

// Field names the person has to type exactly, set in a typeface where l, I and 1 differ.
function Mono({ children }) {
  return <code style={{ fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", fontSize: "0.95em", color: T.text, background: "rgba(255,255,255,0.08)", padding: "1px 6px", borderRadius: 6 }}>{children}</code>;
}

// Pick one of the existing folders, make a new one, or leave the place loose.
function FolderPicker({ folders, value, onChange }) {
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState("");
  const all = value && !folders.includes(value) ? [...folders, value] : folders;
  const commit = () => {
    const name = text.replace(/\s+/g, " ").trim().slice(0, 40);
    if (name) {
      // Reuse an existing folder if the name only differs by capitals.
      const existing = all.find((f) => f.toLowerCase() === name.toLowerCase());
      onChange(existing || name);
    }
    setText(""); setAdding(false);
  };
  return (
    <div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
        {all.map((f) => (
          <Pill key={f} active={value === f} onClick={() => onChange(value === f ? null : f)}><Folder size={13} strokeWidth={2.2} />{f}</Pill>
        ))}
        {!adding && <Pill onClick={() => setAdding(true)} tint={T.accent}><Plus size={13} strokeWidth={2.6} />New folder</Pill>}
      </div>
      {adding && (
        <div style={{ display: "flex", gap: 8, marginTop: all.length ? 10 : 0 }}>
          <input className="field" type="text" autoFocus value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") commit(); }} placeholder="Folder name" aria-label="New folder name" maxLength={40} style={{ padding: "11px 14px" }} />
          <motion.button whileTap={{ scale: 0.95 }} onClick={commit} disabled={!text.trim()}
            style={{ padding: "0 16px", borderRadius: 16, fontSize: 15, fontWeight: 600, color: "#fff", flexShrink: 0, background: `linear-gradient(180deg, ${T.accent}, ${T.accentDeep})`, opacity: text.trim() ? 1 : 0.45 }}>Add</motion.button>
        </div>
      )}
    </div>
  );
}

function Grabber() {
  return <div style={{ width: 38, height: 5, borderRadius: 3, background: "rgba(255,255,255,0.22)", margin: "0 auto 18px" }} />;
}

// Bottom sheet with a frosted panel over a dimmed backdrop.
function SheetBackdrop({ onClose, z }) {
  const present = useIsPresent();   // while it fades out, taps go straight through to the screen underneath
  return <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose}
    style={{ position: "absolute", inset: 0, zIndex: z, background: "rgba(0,0,0,0.55)", pointerEvents: present ? "auto" : "none" }} />;
}
function SheetPanel({ children, z, maxH }) {
  const present = useIsPresent();
  return (
    <motion.div initial={{ y: "100%" }} animate={{ y: 0 }} exit={{ y: "100%" }} transition={{ type: "spring", stiffness: 380, damping: 38 }}
      style={{ position: "absolute", left: 0, right: 0, bottom: 0, zIndex: z + 1, maxHeight: maxH, display: "flex", flexDirection: "column",
        borderRadius: "30px 30px 0 0", overflow: "hidden", pointerEvents: present ? "auto" : "none", ...frosted({ borderBottom: "none" }) }}>
      <div style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: "14px 22px", paddingBottom: "calc(var(--sab) + 26px)" }}>
        <Grabber />
        {children}
      </div>
    </motion.div>
  );
}
function Sheet({ open, onClose, children, z = 30, maxH = "88%" }) {
  return (
    <AnimatePresence>
      {open && <SheetBackdrop key="bd" onClose={onClose} z={z} />}
      {open && <SheetPanel key="sh" z={z} maxH={maxH}>{children}</SheetPanel>}
    </AnimatePresence>
  );
}

// Place thumbnail: photo, or a tinted glass tile with an emoji.
function Thumb({ place, size = 46 }) {
  const cat = CATEGORIES[getCategoryKey(place)];
  const sub = getSubtypeMeta(getCategoryKey(place), place.subtype);
  const style = { width: size, height: size, borderRadius: size * 0.3, flexShrink: 0, overflow: "hidden",
    display: "flex", alignItems: "center", justifyContent: "center", fontSize: size * 0.42,
    background: alpha(cat.tint, 0.14), border: `1px solid ${alpha(cat.tint, 0.28)}`, boxShadow: "inset 0 1px 0 rgba(255,255,255,0.08)" };
  const pic = place.thumb || place.photo;
  if (pic) return <div style={style}><img src={pic} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} /></div>;
  return <div style={style}>{sub ? sub.emoji : cat.emoji}</div>;
}

/* ============================================================
   APP
   ============================================================ */
export default function App() {
  const [currentUser, setCurrentUser] = useState(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [authForm, setAuthForm] = useState(() => ({ name: "", email: "", password: "", mode: firstAuthMode(), error: "", notice: "", busy: false }));
  const [recoveryMode, setRecoveryMode] = useState(false);
  const [showProfile, setShowProfile] = useState(false);

  const [screen, setScreen] = useState("home");
  const [places, setPlaces] = useState([]);
  const [placesLoading, setPlacesLoading] = useState(false);

  // Voice save flow
  const [transcript, setTranscript] = useState("");
  const [savePhase, setSavePhase] = useState("idle"); // idle | listening | processing | failed
  const [saveError, setSaveError] = useState("");
  const [generatedTitle, setGeneratedTitle] = useState("");
  const [manualName, setManualName] = useState("");
  const [manualNotes, setManualNotes] = useState("");
  const [manualPhoto, setManualPhoto] = useState(null);
  const [manualMode, setManualMode] = useState(false);
  const [locationTick, setLocationTick] = useState(0); // re-render when location refs change

  const [userLocation, setUserLocation] = useState(null);
  const [selectedPlace, setSelectedPlace] = useState(null);
  const [photoLoading, setPhotoLoading] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [editingPlace, setEditingPlace] = useState(null);
  const [editForm, setEditForm] = useState({ name: "", notes: "", categoryOverride: null });
  const [editPhoto, setEditPhoto] = useState(null);
  const [editPhotoChanged, setEditPhotoChanged] = useState(false);
  const [editBusy, setEditBusy] = useState(false);
  const [toast, setToast] = useState("");
  const [hfManual, setHfManual] = useState(false);        // show the by-hand shortcut steps
  const [showPassword, setShowPassword] = useState(false);
  const [deleteStep, setDeleteStep] = useState(null);     // null | "ask" | "busy"; the delete-account confirmation
  const [hfConfirm, setHfConfirm] = useState(null);      // "new" | "off" while asking "are you sure?"
  const [groupPick, setGroupPick] = useState(null);      // ids of places stacked on one map spot
  const [shareAppOpen, setShareAppOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [catFilter, setCatFilter] = useState("all");

  const [askInput, setAskInput] = useState("");
  const [askListening, setAskListening] = useState(false);
  const [askLoading, setAskLoading] = useState(false);
  const [askResponse, setAskResponse] = useState(null);
  const [askError, setAskError] = useState("");
  const [askLocationStatus, setAskLocationStatus] = useState("unknown");
  const [permissionDenied, setPermissionDenied] = useState(false);

  // Save mode, offline state, hands-free setup
  const [saveMode, setSaveModeState] = useState(() => getSetting("saveMode", "voice")); // voice | quick
  const [online, setOnline] = useState(() => isOnline());
  const [syncing, setSyncing] = useState(false);
  const [savedInfo, setSavedInfo] = useState({ name: "", offline: false, unsorted: false });
  const [editListening, setEditListening] = useState(false);
  const [editThinking, setEditThinking] = useState(false);
  const [handsFreeOpen, setHandsFreeOpen] = useState(false);
  const [handsFree, setHandsFree] = useState({ loading: false, exists: false, key: null, setupNeeded: false, error: "", busy: false });

  // Map, folders, and the other ways to add a place
  const [mapFilter, setMapFilter] = useState("all");                  // all | unsorted | cat:<key> | folder:<name>
  const [showPath, setShowPathState] = useState(() => getSetting("showPath", false));
  const [pinDrop, setPinDrop] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [addMode, setAddMode] = useState("menu");                     // menu | link | search
  const [addText, setAddText] = useState("");
  const [addBusy, setAddBusy] = useState(false);
  const [addError, setAddError] = useState("");
  const [searchResults, setSearchResults] = useState(null);
  const [draft, setDraft] = useState(null);                           // a place being added by link, search, photo, or dropped pin
  const [draftForm, setDraftForm] = useState({ name: "", notes: "", folder: null });
  const [photoAsk, setPhotoAsk] = useState(null);                     // a picked photo that carries no location
  const [fieldGroup, setFieldGroupState] = useState(() => getSetting("fieldGroup", "area")); // area | folder
  const [afterSave, setAfterSaveState] = useState(() => getSetting("afterSave", "none"));    // none | details

  const recognitionRef = useRef(null);
  const askRecognitionRef = useRef(null);
  const fileInputRef = useRef(null);
  const editFileInputRef = useRef(null);
  const captureLocationRef = useRef(null);
  const captureLocationDoneRef = useRef(false);
  const captureTranscriptRef = useRef("");
  const captureTranscriptDoneRef = useRef(false);
  const captureProcessedRef = useRef(false);
  const captureCancelledRef = useRef(false);
  const toastTimerRef = useRef(null);
  const backfillTriedRef = useRef(new Set());
  const quickRef = useRef(false);          // true while an instant (no-voice) save is running
  const queueRef = useRef([]);             // places saved on the phone, waiting to upload
  const syncLockRef = useRef(false);
  const userIdRef = useRef(null);
  const placesRef = useRef([]);
  const editRecognitionRef = useRef(null);
  const editingPlaceIdRef = useRef(null);
  const mapRef = useRef(null);
  const addPhotoInputRef = useRef(null);
  const editFromDetailRef = useRef(false);  // was the place's own page open when editing started?
  const returnScreenRef = useRef("home");   // where to land after the green "Saved" screen
  const pinExtrasRef = useRef(null);        // a photo waiting for the person to drop its pin
  const afterSaveRef = useRef(afterSave);

  /* ---------- Auth bootstrap (with a hard timeout so the loading screen can never stick) ---------- */
  useEffect(() => {
    let settled = false;
    const settle = () => { if (!settled) { settled = true; setAuthLoading(false); } };
    const guard = setTimeout(settle, 6000);
    (async () => {
      try { const u = await getCurrentUser(); setCurrentUser(u); }
      catch (e) { console.error("auth bootstrap", e); }
      clearTimeout(guard); settle();
    })();
    const { data: sub } = onAuthChange((session, event) => {
      if (event === "PASSWORD_RECOVERY") {
        setRecoveryMode(true);
        setAuthForm((f) => ({ ...f, mode: "reset", password: "", error: "", notice: "", busy: false }));
        settle();
        return;
      }
      // Defer client calls out of the auth callback (avoids re-entrancy inside supabase-js).
      setTimeout(async () => {
        if (event === "SIGNED_OUT") { setCurrentUser(null); return; }
        // getCurrentUser also recognizes a login that is still on the phone but
        // can't be refreshed right now because there is no signal.
        try { setCurrentUser(await getCurrentUser()); } catch (e) {}
      }, 0);
    });
    return () => { clearTimeout(guard); sub?.subscription?.unsubscribe?.(); };
  }, []);

  /* ---------- Offline queue helpers ---------- */
  const persistQueue = () => { const uid = userIdRef.current; return uid ? saveQueue(uid, queueRef.current) : Promise.resolve(); };
  const enqueue = async (item) => { queueRef.current = [item, ...queueRef.current.filter((q) => q.id !== item.id)]; await persistQueue(); };
  const dequeue = async (id) => { queueRef.current = queueRef.current.filter((q) => q.id !== id); await persistQueue(); };
  const updateQueued = async (id, patch) => { queueRef.current = queueRef.current.map((q) => (q.id === id ? { ...q, ...patch } : q)); await persistQueue(); };

  useEffect(() => { placesRef.current = places; }, [places]);
  useEffect(() => { editingPlaceIdRef.current = editingPlace?.id || null; }, [editingPlace]);
  useEffect(() => { afterSaveRef.current = afterSave; }, [afterSave]);

  /* ---------- Upload anything that was saved without signal ---------- */
  const syncQueue = async () => {
    const uid = userIdRef.current;
    if (!uid || syncLockRef.current || !queueRef.current.length || !isOnline()) return;
    syncLockRef.current = true; setSyncing(true);
    try {
      // Oldest first, so places land in the order they were saved.
      for (const item of [...queueRef.current].reverse()) {
        if (userIdRef.current !== uid) break;
        let toSend = item;
        if (item.needsDescribe) {
          const where = await describeLocation(item.lat, item.lng, 3500);
          toSend = { ...item, region: item.region || where.region, name: item.autoNamed && where.near ? `Near ${where.near}` : item.name };
        }
        try {
          const saved = await rejectAfter(createPlace(toSend), 20000);
          await dequeue(item.id);
          backfillTriedRef.current.add(saved.id);
          setPlaces((prev) => prev.map((p) => (p.id === item.id ? saved : p)));
        } catch (e) {
          if (isNetworkError(e) || e?.code === "NO_SESSION") break; // no signal or not signed in yet: try again later
          // The server refused it. Keep the place safe on the phone and flag it.
          const syncError = e?.message || "Couldn't upload";
          await updateQueued(item.id, { syncError });
          setPlaces((prev) => prev.map((p) => (p.id === item.id ? { ...p, syncError } : p)));
        }
      }
    } finally { syncLockRef.current = false; setSyncing(false); }
  };

  /* ---------- Load places on sign-in (phone copy first, then the server) ---------- */
  useEffect(() => {
    userIdRef.current = currentUser?.id || null;
    if (!currentUser) { queueRef.current = []; setPlaces([]); return; }
    const uid = currentUser.id;
    let cancelled = false;
    (async () => {
      setPlacesLoading(true);
      const startedAt = Date.now();
      const [queue, cached] = await Promise.all([loadQueue(uid), loadCachedPlaces(uid)]);
      if (cancelled) return;
      queueRef.current = queue;
      const pending = queue.map((q) => ({ ...q, pending: true }));
      if (pending.length || cached) {
        const pendingIds = new Set(pending.map((p) => p.id));
        setPlaces((prev) => {
          const fresh = prev.filter((p) => !pendingIds.has(p.id) && p.createdAt >= startedAt - 2000);
          const known = new Set([...pendingIds, ...fresh.map((p) => p.id)]);
          return [...fresh, ...pending, ...(cached || []).filter((p) => !known.has(p.id))];
        });
        setPlacesLoading(false);
      }
      try {
        const server = await rejectAfter(fetchPlaces(), 15000);
        if (cancelled) return;
        // Anything in the queue that the server already has got through on an earlier try.
        const serverIds = new Set(server.map((p) => p.id));
        if (queueRef.current.some((q) => serverIds.has(q.id))) {
          queueRef.current = queueRef.current.filter((q) => !serverIds.has(q.id));
          await persistQueue();
        }
        setPlaces((prev) => {
          const keep = prev.filter((p) => !serverIds.has(p.id) && (p.pending || p.createdAt >= startedAt - 2000));
          return [...keep, ...server];
        });
        cachePlaces(uid, server);
      } catch (e) {
        console.error("fetch places", e);
        if (!cancelled && !cached && !pending.length) showToast(isNetworkError(e) ? "No signal. Places will load when you're back online." : "Couldn't load places");
      }
      if (cancelled) return;
      setPlacesLoading(false);
      syncQueue();
    })();
    return () => { cancelled = true; };
  }, [currentUser?.id]);

  /* ---------- Quietly make small previews for older photos (one at a time) ---------- */
  const thumbTriedRef = useRef(new Set());
  useEffect(() => {
    const uid = currentUser?.id;
    if (!uid || placesLoading || !online) return;
    const todo = places.filter((p) => p.hasPhoto && !p.thumb && !p.pending && !thumbTriedRef.current.has(p.id));
    console.log("BFDBG backfill", places.length, todo.length, uid, placesLoading, online, places.map(p=>[p.name,p.hasPhoto,!!p.thumb,!!p.photo,p.pending]));
    if (!todo.length) return;
    let cancelled = false;
    (async () => {
      for (const p of todo) {
        await sleep(300);
        if (cancelled || userIdRef.current !== uid) break;
        thumbTriedRef.current.add(p.id);
        // Each save replaces the list, so check the freshest copy we know of.
        const cur = placesRef.current.find((x) => x.id === p.id) || p;
        if (cur.thumb) continue;
        const photo = cur.photo || await getPlacePhoto(p.id);
        console.log("BFDBG photo", p.name, !!photo, cancelled);
        if (cancelled || !photo) continue;
        const thumb = await thumbOf(photo);
        console.log("BFDBG thumb", p.name, !!thumb, cancelled);
        if (cancelled || !thumb) continue;
        try {
          await rejectAfter(updatePlace(p.id, { thumb }), 12000);
          setPlaces((prev) => prev.map((x) => (x.id === p.id ? { ...x, thumb } : x)));
          setSelectedPlace((c) => (c && c.id === p.id ? { ...c, thumb } : c));
        } catch (e) {
          if (isNetworkError(e) || e?.code === "NO_SESSION") break;
        }
      }
    })();
    return () => { cancelled = true; };
  }, [places.length, currentUser?.id, placesLoading, online]);

  /* ---------- Load the full photo when a place is opened ---------- */
  const detailId = selectedPlace?.id, detailNeedsPhoto = !!selectedPlace?.hasPhoto && !selectedPlace?.photo && !selectedPlace?.pending;
  useEffect(() => {
    if (!detailId || !detailNeedsPhoto) { setPhotoLoading(false); return; }
    const uid = userIdRef.current;
    let cancelled = false; setPhotoLoading(true);
    (async () => {
      const photo = await getPlacePhoto(detailId);
      if (photo && userIdRef.current === uid) {
        // Finish this item even if the sheet closes meanwhile: the list and map want it too.
        setPlaces((prev) => prev.map((x) => (x.id === detailId ? { ...x, photo } : x)));
        if (!cancelled) setSelectedPlace((cur) => (cur && cur.id === detailId ? { ...cur, photo } : cur));
        // Older places have no small preview yet: make one now so lists stay fast.
        const cur = placesRef.current.find((x) => x.id === detailId);
        if (cur && !cur.thumb) {
          const thumb = await thumbOf(photo);
          if (thumb && userIdRef.current === uid) {
            setPlaces((prev) => prev.map((x) => (x.id === detailId ? { ...x, thumb } : x)));
            if (!cancelled) setSelectedPlace((c) => (c && c.id === detailId ? { ...c, thumb } : c));
            updatePlace(detailId, { thumb }).catch(() => {});
          }
        }
      }
      if (!cancelled) setPhotoLoading(false);
    })();
    return () => { cancelled = true; };
  }, [detailId, detailNeedsPhoto]);

  // Same for the edit sheet.
  const editId = editingPlace?.id, editNeedsPhoto = !!editingPlace?.hasPhoto && !editingPlace?.photo && !editingPlace?.pending;
  useEffect(() => {
    if (!editId || !editNeedsPhoto) return;
    const uid = userIdRef.current;
    let cancelled = false;
    (async () => {
      const photo = await getPlacePhoto(editId);
      if (!photo || userIdRef.current !== uid) return;
      setPlaces((prev) => prev.map((x) => (x.id === editId ? { ...x, photo } : x)));
      if (!cancelled) {
        setEditingPlace((cur) => (cur && cur.id === editId ? { ...cur, photo } : cur));
        if (!editPhotoChangedRef.current) setEditPhoto(photo);
      }
    })();
    return () => { cancelled = true; };
  }, [editId, editNeedsPhoto]);
  const editPhotoChangedRef = useRef(false);
  useEffect(() => { editPhotoChangedRef.current = editPhotoChanged; }, [editPhotoChanged]);

  /* ---------- Keep the phone copy fresh ---------- */
  useEffect(() => {
    const uid = currentUser?.id;
    if (!uid || placesLoading) return;
    const t = setTimeout(() => { cachePlaces(uid, places); }, 800);
    return () => clearTimeout(t);
  }, [places, currentUser?.id, placesLoading]);

  /* ---------- Watch the connection and retry uploads ---------- */
  useEffect(() => {
    const goOnline = () => { setOnline(true); syncQueue(); };
    const goOffline = () => setOnline(false);
    const onVisible = () => { if (document.visibilityState === "visible") { setOnline(isOnline()); syncQueue(); } };
    window.addEventListener("online", goOnline);
    window.addEventListener("offline", goOffline);
    document.addEventListener("visibilitychange", onVisible);
    const timer = setInterval(() => { if (queueRef.current.length) syncQueue(); }, 20000);
    return () => {
      window.removeEventListener("online", goOnline);
      window.removeEventListener("offline", goOffline);
      document.removeEventListener("visibilitychange", onVisible);
      clearInterval(timer);
    };
  }, []);

  /* ---------- Quietly backfill regions for older places (one request at a time, politely spaced) ---------- */
  useEffect(() => {
    if (!currentUser || !online) return;
    const pending = places.filter((p) => !p.region && !p.pending && !backfillTriedRef.current.has(p.id));
    if (!pending.length) return;
    let cancelled = false;
    (async () => {
      for (const p of pending.slice(0, 10)) {
        await sleep(1200);
        if (cancelled) return;
        backfillTriedRef.current.add(p.id);
        const region = await reverseGeocode(p.lat, p.lng);
        if (cancelled || !region) continue;
        try {
          const updated = await updatePlace(p.id, { region });
          setPlaces((prev) => prev.map((x) => (x.id === updated.id ? { ...updated, photo: updated.photo || x.photo } : x)));
        } catch (e) {}
      }
    })();
    return () => { cancelled = true; };
  }, [places, currentUser?.id, online]);

  // Remember that this phone has an account, so next time it opens on Sign in.
  useEffect(() => {
    if (!currentUser?.id) return;
    setSetting("hadAccount", true);
    setAuthForm((f) => ({ ...f, mode: "signin", name: "", password: "", error: "", notice: "" }));
  }, [currentUser?.id]);

  const showToast = (m) => {
    setToast(m);
    clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(""), Math.min(5000, Math.max(2200, String(m).length * 65)));
  };
  useEffect(() => () => clearTimeout(toastTimerRef.current), []);

  /* ============ AUTH ============ */
  const blankAuth = { name: "", email: "", password: "", mode: "signin", error: "", notice: "", busy: false };
  const doSignUp = async () => {
    const name = authForm.name.trim(), email = authForm.email.trim().toLowerCase(), password = authForm.password;
    if (!name) return setAuthForm((f) => ({ ...f, error: "Add your name." }));
    if (!isValidEmail(email)) return setAuthForm((f) => ({ ...f, error: "That email doesn't look right." }));
    if (!password || password.length < 6) return setAuthForm((f) => ({ ...f, error: "Password needs at least 6 characters." }));
    setAuthForm((f) => ({ ...f, busy: true, error: "", notice: "" }));
    try {
      await sbSignUp({ email, password, name });
      const u = await getCurrentUser();
      if (u) { setCurrentUser(u); setAuthForm(blankAuth); }
      else setAuthForm((f) => ({ ...f, busy: false, mode: "signin", error: "", notice: "Account created. Check your email to confirm, then sign in." }));
    } catch (e) {
      setAuthForm((f) => ({ ...f, busy: false, error: authMessage(e, "Couldn't create the account. Try again.") }));
    }
  };
  const doSignIn = async () => {
    const email = authForm.email.trim().toLowerCase(), password = authForm.password;
    if (!isValidEmail(email)) return setAuthForm((f) => ({ ...f, error: "That email doesn't look right." }));
    if (!password) return setAuthForm((f) => ({ ...f, error: "Enter your password." }));
    setAuthForm((f) => ({ ...f, busy: true, error: "", notice: "" }));
    try {
      await sbSignIn({ email, password });
      setCurrentUser(await getCurrentUser());
      setAuthForm(blankAuth);
    } catch (e) {
      setAuthForm((f) => ({ ...f, busy: false, error: authMessage(e, "Couldn't sign in. Try again.") }));
    }
  };
  const doForgot = async () => {
    const email = authForm.email.trim().toLowerCase();
    if (!isValidEmail(email)) return setAuthForm((f) => ({ ...f, error: "That email doesn't look right.", notice: "" }));
    setAuthForm((f) => ({ ...f, busy: true, error: "", notice: "" }));
    try {
      await requestPasswordReset(email);
      setAuthForm((f) => ({ ...f, busy: false, notice: "Check your email for a reset link. It can take a minute and may land in spam." }));
    } catch (e) {
      setAuthForm((f) => ({ ...f, busy: false, error: authMessage(e, "Couldn't send the reset email. Try again.") }));
    }
  };
  const doReset = async () => {
    const password = authForm.password;
    if (!password || password.length < 6) return setAuthForm((f) => ({ ...f, error: "Password needs at least 6 characters.", notice: "" }));
    setAuthForm((f) => ({ ...f, busy: true, error: "", notice: "" }));
    try {
      await updatePassword(password);
      const u = await getCurrentUser();
      setRecoveryMode(false); setCurrentUser(u); setAuthForm(blankAuth); showToast("Password updated");
    } catch (e) {
      setAuthForm((f) => ({ ...f, busy: false, error: authMessage(e, "Couldn't update the password. Try again.") }));
    }
  };
  const doSignOut = async () => {
    try { await sbSignOut(); } catch (e) {}
    setCurrentUser(null); setShowProfile(false); setHandsFreeOpen(false); setScreen("home");
    setAddOpen(false); setDraft(null); setPhotoAsk(null); setPinDrop(false); setMapFilter("all"); pinExtrasRef.current = null;
    setSelectedPlace(null); setEditingPlace(null);
    setTranscript(""); setSavePhase("idle"); setSaveError("");
    setManualMode(false); setManualName(""); setManualNotes(""); setManualPhoto(null);
    setAskInput(""); setAskResponse(null); setAskError("");
  };

  const doDeleteAccount = async () => {
    if (!online) { showToast("You're offline. Connect to delete your account."); return; }
    setDeleteStep("busy");
    try {
      await deleteAccount();
      try { saveQueue([]); cachePlaces([]); } catch (e) {}
      setDeleteStep(null); setPlaces([]);
      await doSignOut();
      showToast("Your account and places were deleted");
    } catch (e) {
      setDeleteStep("ask");
      showToast(e?.setupNeeded ? "Couldn't delete: this needs a one-time database setup first." : isNetworkError(e) ? "Can't reach the server. Nothing was deleted." : "Couldn't delete your account. Nothing was removed.");
    }
  };

  /* ============ VOICE SAVE FLOW ============ */
  const makeRecognizer = (onDone) => {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) return null;
    const rec = new SR();
    rec.continuous = false; rec.interimResults = true; rec.lang = "en-US";
    let finalText = "";
    rec.onresult = (e) => {
      let interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const t = e.results[i][0].transcript;
        if (e.results[i].isFinal) finalText += t; else interim += t;
      }
      const combined = (finalText + interim).trim();
      captureTranscriptRef.current = combined;
      setTranscript(combined);
    };
    rec.onerror = (ev) => {
      if (ev.error === "not-allowed" || ev.error === "service-not-allowed") { setSaveError("Microphone access is off. Type the name instead."); setManualMode(true); }
      else if (ev.error === "no-speech") { setSaveError("I didn't catch anything. Try again or type it."); setManualMode(true); }
      else if (ev.error !== "aborted") { setSaveError("Voice stopped unexpectedly. Type it, or try again."); setManualMode(true); }
    };
    rec.onend = onDone;
    return rec;
  };

  const startListening = () => {
    const rec = makeRecognizer(() => { captureTranscriptDoneRef.current = true; tryProcessSave(); });
    if (!rec) { setManualMode(true); setSaveError("Voice isn't available in this browser. Type below."); return; }
    try { rec.start(); recognitionRef.current = rec; }
    catch (e) { setManualMode(true); setSaveError("Couldn't start the microphone. Type below."); }
  };

  const resetCapture = () => {
    setPermissionDenied(false);
    captureLocationRef.current = null; captureLocationDoneRef.current = false;
    captureTranscriptRef.current = ""; captureTranscriptDoneRef.current = false;
    captureProcessedRef.current = false; captureCancelledRef.current = false;
    setTranscript(""); setSaveError(""); setGeneratedTitle("");
    setManualMode(false); setManualName(""); setManualNotes(""); setManualPhoto(null);
    setLocationTick((t) => t + 1);
  };

  // Voice save: listen for a description while GPS locks on.
  const handleSavePress = () => {
    resetCapture();
    quickRef.current = false; returnScreenRef.current = "home";
    setSavePhase("listening"); setScreen("capturing");
    startListening();
    requestLocationInParallel();
  };

  // Instant save: one tap, no talking. Pins the spot and files it under Unsorted.
  const handleQuickSave = () => {
    resetCapture();
    quickRef.current = true; returnScreenRef.current = "home";
    captureTranscriptDoneRef.current = true;
    setSavePhase("processing"); setScreen("capturing");
    requestLocationInParallel();
  };

  const requestLocationInParallel = () => {
    captureLocationRef.current = null; captureLocationDoneRef.current = false;
    setLocationTick((t) => t + 1);
    if (!navigator.geolocation) {
      captureLocationRef.current = { error: "Location isn't supported here" };
      captureLocationDoneRef.current = true; setLocationTick((t) => t + 1);
      tryProcessSave(); return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const loc = { lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy };
        captureLocationRef.current = loc; captureLocationDoneRef.current = true;
        setUserLocation(loc); setLocationTick((t) => t + 1);
        tryProcessSave();
      },
      (err) => {
        captureLocationRef.current = { error: err.message || "Couldn't get location", code: err.code };
        captureLocationDoneRef.current = true; setLocationTick((t) => t + 1);
        tryProcessSave();
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 15000 }
    );
  };

  const waitForLocation = (ms = 16000) => new Promise((resolve) => {
    const t0 = Date.now();
    const tick = () => {
      if (captureLocationDoneRef.current) return resolve(captureLocationRef.current);
      if (Date.now() - t0 > ms) return resolve({ error: "Timed out getting location" });
      setTimeout(tick, 200);
    };
    tick();
  });

  const failWithLocation = (loc) => {
    const denied = loc?.code === 1 || /denied|permission/i.test(loc?.error || "");
    setSavePhase("failed");
    setPermissionDenied(denied);
    setSaveError(denied
      ? "Location access is off for this app. Turn it on in Settings, then try again."
      : "Couldn't pin your location. Make sure Location Services are on, then try again.");
  };

  const tryProcessSave = async () => {
    if (captureCancelledRef.current || captureProcessedRef.current) return;
    if (!captureLocationDoneRef.current || !captureTranscriptDoneRef.current) return;
    captureProcessedRef.current = true;
    const loc = captureLocationRef.current, text = captureTranscriptRef.current;
    if (loc?.error) { failWithLocation(loc); return; }
    if (quickRef.current) {
      setSavePhase("processing");
      await commitSave("Pinned spot", "", "default", loc, null, { unsorted: true, autoNamed: true });
      return;
    }
    if (!text) { setSavePhase("listening"); setManualMode(true); return; }
    setSavePhase("processing");
    const result = await generateTitleFromTranscript(text, loc);
    if (captureCancelledRef.current) return;
    setGeneratedTitle(result.title);
    await commitSave(result.title, result.notes, result.category, loc, null);
  };

  // After an instant save, look up the street or landmark in the background and
  // give the pin a better name ("Near Sunset Boulevard"), unless it was renamed meanwhile.
  const refineAutoNamed = async (place) => {
    backfillTriedRef.current.add(place.id);
    const where = await describeLocation(place.lat, place.lng, 5000);
    if (!where.region && !where.near) return;
    const current = placesRef.current.find((p) => p.id === place.id);
    if (!current || current.pending) return;
    const patch = {};
    if (where.region && !current.region) patch.region = where.region;
    if (where.near && current.name === place.name && current.unsorted) patch.name = `Near ${where.near}`;
    if (!Object.keys(patch).length) return;
    try {
      const updated = await updatePlace(place.id, patch);
      setPlaces((prev) => prev.map((p) => (p.id === updated.id ? { ...updated, photo: updated.photo || p.photo } : p)));
    } catch (e) {}
  };

  // Saves a place. With signal it goes straight to the account. Without signal
  // (or on a connection too weak to answer in time) it is kept on the phone and
  // uploaded later. Either way the person sees "Saved".
  const commitSave = async (name, notes, categoryKey, loc, photo, opts = {}) => {
    const cleanName = (name || "").trim() || "Pinned spot";
    const cleanNotes = (notes || "").trim();
    const finalCategory = categoryKey || categorize(`${cleanName} ${cleanNotes}`);
    const subtype = detectSubtype(`${cleanName} ${cleanNotes}`, finalCategory);

    // Instant saves skip the street lookup so nothing slows them down; it happens afterwards.
    let region = null;
    if (!opts.autoNamed && isOnline()) {
      region = (await describeLocation(loc.lat, loc.lng, 3000)).region;
      if (captureCancelledRef.current) return;
    }

    const draft = {
      id: newId(), name: cleanName, notes: cleanNotes,
      lat: loc.lat, lng: loc.lng, accuracy: loc.accuracy ?? null,
      category: finalCategory, categoryOverride: null,
      photo: photo || null, region, subtype,
      unsorted: !!opts.unsorted, source: opts.source || "app", createdAt: opts.createdAt || Date.now(),
      folder: opts.folder || null,
      autoNamed: !!opts.autoNamed
    };

    let saved = null, queued = false;
    try {
      if (!isOnline()) { const off = new Error("offline"); off.isTimeout = true; throw off; }
      saved = await rejectAfter(createPlace(draft), 10000);
    } catch (e) {
      if (isNetworkError(e) || e?.code === "NO_SESSION") queued = true;
      else {
        console.error("commitSave failed", e);
        if (captureCancelledRef.current) return;
        setSavePhase("failed");
        setSaveError("Couldn't save to your account. " + (e?.message || ""));
        return;
      }
    }

    if (queued) {
      if (captureCancelledRef.current) return;
      await enqueue({ ...draft, needsDescribe: !region });
      setPlaces((prev) => [{ ...draft, pending: true }, ...prev.filter((p) => p.id !== draft.id)]);
    } else {
      setPlaces((prev) => [saved, ...prev.filter((p) => p.id !== saved.id)]);
      if (opts.autoNamed) refineAutoNamed(saved);
    }
    if (captureCancelledRef.current) return;

    const finalId = (saved || draft).id;
    const askDetails = afterSaveRef.current === "details" && !opts.skipDetails;
    setSavedInfo({ name: (saved || draft).name, offline: queued, unsorted: draft.unsorted && !askDetails });
    setScreen("saved");
    setTimeout(() => {
      setScreen((cur) => (cur === "saved" ? (returnScreenRef.current || "home") : cur));
      setSavePhase("idle");
      // "Ask for details" mode: open the new place so a name, folder, or photo can be added right away.
      if (askDetails && !captureCancelledRef.current) {
        const fresh = placesRef.current.find((p) => p.id === finalId);
        if (fresh) openEdit(fresh);
      }
    }, queued ? 2400 : 1600);
  };

  const stopSpeechRecognition = () => { try { recognitionRef.current?.stop(); } catch (e) {} };

  // "Done" button: stop the mic, and if iOS never fires the end event, move on anyway.
  const finishSpeaking = () => {
    stopSpeechRecognition();
    setTimeout(() => {
      if (!captureTranscriptDoneRef.current) { captureTranscriptDoneRef.current = true; tryProcessSave(); }
    }, 1500);
  };

  const manualSubmitSave = async () => {
    if (!manualName.trim()) return;
    stopSpeechRecognition();
    captureTranscriptDoneRef.current = true;
    captureProcessedRef.current = true;
    setSavePhase("processing");
    const loc = await waitForLocation();
    if (captureCancelledRef.current) return;
    if (!loc || loc.error) { failWithLocation(loc); return; }
    await commitSave(manualName, manualNotes, null, loc, manualPhoto);
  };

  const retryListening = () => {
    setSaveError(""); setSavePhase("listening"); setTranscript("");
    captureTranscriptRef.current = ""; captureTranscriptDoneRef.current = false; captureProcessedRef.current = false;
    setManualMode(false);
    startListening();
  };

  const retryLocation = () => {
    setSaveError(""); setPermissionDenied(false);
    captureProcessedRef.current = false;
    setSavePhase("processing");
    requestLocationInParallel();
  };

  const cancelSave = () => {
    captureCancelledRef.current = true;
    stopSpeechRecognition();
    setTranscript(""); setSavePhase("idle"); setSaveError("");
    setManualMode(false); setManualName(""); setManualNotes(""); setManualPhoto(null);
    setScreen("home");
  };

  /* ============ EDIT / DELETE / SHARE ============ */
  const openEdit = (p) => {
    setEditForm({ name: p.autoNamed || (p.unsorted && /^(Pinned spot|Saved place)$/.test(p.name)) ? "" : p.name, notes: p.notes || "", categoryOverride: p.categoryOverride || null, folder: p.folder || null });
    setEditPhoto(p.photo || null); setEditPhotoChanged(false);
    editFromDetailRef.current = selectedPlace?.id === p.id;
    setEditingPlace(p); setSelectedPlace(null); setConfirmDelete(false);
  };

  // The category a place gets when the person hasn't picked one by hand.
  // Places that were pinned without a description are re-sorted from their new name.
  const autoCategoryFor = (place, name, notes) => {
    if (!place) return "default";
    if (place.unsorted || !place.category || place.category === "default") return categorize(`${name} ${notes}`);
    return place.category;
  };

  const saveEdit = async () => {
    if (!editingPlace || !editForm.name.trim() || editBusy) return;
    stopEditDictation();
    setEditBusy(true);
    const place = editingPlace;
    const name = editForm.name.trim(), notes = editForm.notes.trim();
    const category = autoCategoryFor(place, name, notes);
    const finalCategory = editForm.categoryOverride || category;
    const subtype = detectSubtype(`${name} ${notes}`, finalCategory);
    try {
      if (place.pending) {
        // Still waiting to upload: change the copy on the phone.
        const patch = { name, notes, category, categoryOverride: editForm.categoryOverride, subtype, unsorted: false, autoNamed: false, folder: editForm.folder || null };
        if (editPhotoChanged) patch.photo = editPhoto;
    if (editPhotoChanged) patch.thumb = editPhoto ? await thumbOf(editPhoto) : null;
        await updateQueued(place.id, patch);
        const updated = { ...place, ...patch };
        setPlaces((prev) => prev.map((p) => (p.id === place.id ? updated : p)));
        setEditingPlace(null); setSelectedPlace(updated); showToast("Saved");
      } else {
        const patch = {
          name, notes, category, categoryOverride: editForm.categoryOverride, subtype, unsorted: false,
          folder: editForm.folder || null,
          photo: editPhotoChanged ? editPhoto : undefined
        };
        if (editPhotoChanged) patch.thumb = editPhoto ? await thumbOf(editPhoto) : null;
        const updated = await rejectAfter(updatePlace(place.id, patch), 12000);
        const merged = { ...updated, photo: updated.photo || (editPhotoChanged ? editPhoto : place.photo), thumb: updated.thumb || patch.thumb || (editPhotoChanged ? null : place.thumb) || null };
        setPlaces((prev) => prev.map((p) => (p.id === merged.id ? merged : p)));
        setEditingPlace(null); setSelectedPlace(merged); showToast("Saved");
      }
    } catch (e) {
      showToast(isNetworkError(e) ? "No signal. Try again when you're online." : "Couldn't save changes");
    }
    setEditBusy(false);
  };
  const cancelEdit = () => { stopEditDictation(); const c = editingPlace; setEditingPlace(null); if (c && editFromDetailRef.current) setSelectedPlace(placesRef.current.find((p) => p.id === c.id) || null); };
  const removePlace = async (id) => {
    const place = placesRef.current.find((p) => p.id === id);
    try {
      if (place?.pending) await dequeue(id);
      else await rejectAfter(sbDeletePlace(id), 12000);
      setPlaces((prev) => prev.filter((p) => p.id !== id));
      setSelectedPlace(null); setConfirmDelete(false); showToast("Removed");
    } catch (e) {
      showToast(isNetworkError(e) ? "No signal. Try again when you're online." : "Couldn't remove");
    }
  };

  // In the edit sheet: say a few words and the name, notes, and category fill in.
  const stopEditDictation = () => { try { editRecognitionRef.current?.stop(); } catch (e) {} setEditListening(false); };
  const startEditDictation = () => {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) { showToast("Voice isn't available here. Type it instead."); return; }
    try {
      const rec = new SR();
      rec.continuous = false; rec.interimResults = true; rec.lang = "en-US";
      let finalText = "", last = "";
      rec.onresult = (e) => {
        let interim = "";
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const t = e.results[i][0].transcript;
          if (e.results[i].isFinal) finalText += t; else interim += t;
        }
        last = (finalText + interim).trim();
      };
      rec.onerror = (ev) => { setEditListening(false); if (ev.error === "not-allowed" || ev.error === "service-not-allowed") showToast("Microphone access is off"); };
      rec.onend = async () => {
        setEditListening(false);
        const said = (finalText || last).trim();
        if (!said) return;
        setEditThinking(true);
        const place = placesRef.current.find((p) => p.id === editingPlaceIdRef.current);
        const result = await generateTitleFromTranscript(said, place || null);
        setEditThinking(false);
        if (!editingPlaceIdRef.current) return;
        setEditForm((f) => ({ ...f, name: result.title || f.name, notes: f.notes || result.notes || "" }));
      };
      rec.start(); editRecognitionRef.current = rec; setEditListening(true);
    } catch (e) { setEditListening(false); showToast("Couldn't start the microphone"); }
  };

  const handlePhotoPick = async (e, target) => {
    const file = e.target.files?.[0]; if (!file) return;
    try {
      const d = await compressImage(file);
      if (target === "edit") { setEditPhoto(d); setEditPhotoChanged(true); }
      else setManualPhoto(d);
    } catch (err) { showToast("Couldn't process photo"); }
    e.target.value = "";
  };

  const buildAppleUrl = (p) => `https://maps.apple.com/?q=${encodeURIComponent(p.name)}&ll=${p.lat},${p.lng}`;
  const buildGoogleUrl = (p) => `https://www.google.com/maps/search/?api=1&query=${p.lat},${p.lng}`;
  const openAppleMaps = (p) => window.open(buildAppleUrl(p), "_blank");
  const openGoogleMaps = (p) => window.open(buildGoogleUrl(p), "_blank");
  const copyText = async (t) => {
    try { await navigator.clipboard.writeText(t); return true; } catch (e) {
      try {
        const ta = document.createElement("textarea"); ta.value = t; ta.setAttribute("readonly", "");
        ta.style.position = "fixed"; ta.style.top = "0"; ta.style.left = "0"; ta.style.opacity = "0";
        document.body.appendChild(ta); ta.focus(); ta.select(); ta.setSelectionRange(0, t.length);
        const ok = document.execCommand("copy"); document.body.removeChild(ta); return ok;
      } catch (e2) { return false; }
    }
  };
  const sharePlace = async (p) => {
    const a = buildAppleUrl(p), g = buildGoogleUrl(p);
    const n = p.notes ? `\n\n${p.notes}` : "";
    const text = `${p.name}${n}\n\n\u{1F4CD} ${p.lat.toFixed(5)}, ${p.lng.toFixed(5)}\n\nApple Maps: ${a}\nGoogle Maps: ${g}\n\nSaved with Save This Place`;
    if (navigator.share) {
      try { await navigator.share({ title: p.name, text }); return; }
      catch (e) { if (e.name === "AbortError") return; }
    }
    showToast((await copyText(text)) ? "Copied. Paste it anywhere." : "Couldn't copy");
  };
  const shareApp = async () => {
    const url = window.location.origin;
    const text = "Save This Place is the easiest way to remember where you've been. Tap once to save the spot you're standing on.";
    if (navigator.share) {
      try { await navigator.share({ title: "Save This Place", text, url }); setShareAppOpen(false); return; }
      catch (e) { if (e.name === "AbortError") return; }
    }
    showToast((await copyText(`${text}\n${url}`)) ? "Link copied" : "Couldn't copy link");
    setShareAppOpen(false);
  };
  const shareRoute = async (list, label) => {
    const lines = list.map((p, i) => `${i + 1}. ${p.name}\n   ${buildAppleUrl(p)}`);
    const text = `${label || "A route from Save This Place"}\n\n${lines.join("\n\n")}`;
    if (navigator.share) {
      try { await navigator.share({ title: label || "A route", text }); return; }
      catch (e) { if (e.name === "AbortError") return; }
    }
    showToast((await copyText(text)) ? "Route copied" : "Couldn't copy");
  };

  /* ============ SAVE MODE + HANDS-FREE ============ */
  const setSaveMode = (mode) => { setSaveModeState(mode); setSetting("saveMode", mode); };

  const handsFreeUrl = `${typeof window !== "undefined" ? window.location.origin : ""}/api/quick-save?format=text`;
  const openHandsFree = async () => {
    setShowProfile(false); setHandsFreeOpen(true);
    const uid = currentUser?.id;
    const localKey = uid ? getSetting(`quickKey.${uid}`, null) : null;
    setHfConfirm(null); setHfManual(false);
    if (!isOnline()) { setHandsFree({ loading: false, exists: !!localKey, key: localKey, setupNeeded: false, busy: false, error: localKey ? "" : "You're offline. Connect to set this up." }); return; }
    setHandsFree({ loading: true, exists: false, key: localKey, setupNeeded: false, error: "", busy: false });
    try {
      const status = await rejectAfter(getQuickKeyStatus(), 10000);
      // A key saved on this phone is only good if the account still has one.
      if (!status.exists && uid) clearSetting(`quickKey.${uid}`);
      setHandsFree({ loading: false, exists: status.exists, key: status.exists ? localKey : null, setupNeeded: false, error: "", busy: false });
    } catch (e) {
      setHandsFree({ loading: false, exists: false, key: localKey, setupNeeded: !!e?.setupNeeded, busy: false,
        error: e?.setupNeeded ? "" : (isNetworkError(e) || e?.code === "NO_SESSION" ? "You're offline. Connect to set this up." : "Couldn't check hands-free saving. Try again.") });
    }
  };
  const makeHandsFreeKey = async () => {
    const uid = currentUser?.id; if (!uid) return;
    setHfConfirm(null);
    setHandsFree((h) => ({ ...h, busy: true, error: "" }));
    try {
      const key = await rejectAfter(createQuickKey(), 12000);
      setSetting(`quickKey.${uid}`, key);
      setHandsFree({ loading: false, exists: true, key, setupNeeded: false, error: "", busy: false });
    } catch (e) {
      setHandsFree((h) => ({ ...h, busy: false, setupNeeded: !!e?.setupNeeded,
        error: e?.setupNeeded ? "" : (isNetworkError(e) ? "No signal. Try again when you're online." : "Couldn't turn it on. Try again.") }));
    }
  };
  const turnOffHandsFree = async () => {
    const uid = currentUser?.id; if (!uid) return;
    setHfConfirm(null);
    setHandsFree((h) => ({ ...h, busy: true, error: "" }));
    try {
      await rejectAfter(revokeQuickKey(), 12000);
      clearSetting(`quickKey.${uid}`);
      setHandsFree({ loading: false, exists: false, key: null, setupNeeded: false, error: "", busy: false });
      showToast("Hands-free turned off");
    } catch (e) {
      setHandsFree((h) => ({ ...h, busy: false, error: isNetworkError(e) ? "No signal. Try again when you're online." : "Couldn't turn it off. Try again." }));
    }
  };

  /* ============ MAP, FOLDERS, AND OTHER WAYS TO ADD ============ */
  const setShowPath = (v) => { setShowPathState(v); setSetting("showPath", v); };
  const setFieldGroup = (v) => { setFieldGroupState(v); setSetting("fieldGroup", v); };
  const setAfterSave = (v) => { setAfterSaveState(v); setSetting("afterSave", v); };

  const openAdd = () => { setAddMode("menu"); setAddText(""); setAddError(""); setSearchResults(null); setAddBusy(false); setAddOpen(true); };
  const startDraft = (d) => {
    setAddOpen(false); setPhotoAsk(null);
    setDraftForm({ name: d.name || "", notes: "", folder: null });
    setDraft(d);
  };

  // Paste a link from Apple Maps or Google Maps, or plain coordinates.
  const submitLink = async () => {
    const text = addText.trim(); if (!text || addBusy) return;
    setAddBusy(true); setAddError("");
    try {
      const found = await locationFromText(text);
      startDraft({ lat: found.lat, lng: found.lng, name: found.name || "", source: "link" });
    } catch (e) { setAddError(e?.message || "Couldn't read that."); }
    setAddBusy(false);
  };
  const pasteFromClipboard = async () => {
    try { const t = await navigator.clipboard.readText(); if (t) { setAddText(t); setAddError(""); } else showToast("Nothing to paste"); }
    catch (e) { showToast("Paste it into the box instead"); }
  };

  // Look up a place or address by name.
  const submitSearch = async () => {
    const text = addText.trim(); if (text.length < 2 || addBusy) return;
    setAddBusy(true); setAddError(""); setSearchResults(null);
    try {
      const results = await searchAddress(text, userLocation);
      setSearchResults(results);
      if (!results.length) setAddError("Nothing found. Try a fuller name or add the city.");
    } catch (e) { setAddError(isNetworkError(e) ? "No signal. Search needs a connection." : "Search isn't available right now. Try again."); }
    setAddBusy(false);
  };

  // Pick a photo: its own location and date become the place.
  const handleAddPhoto = async (e) => {
    const file = e.target.files?.[0]; e.target.value = "";
    if (!file) return;
    setAddOpen(false);
    try {
      const [meta, photo, thumb] = await Promise.all([readPhotoMeta(file), compressImage(file), compressImage(file, 96, 0.6)]);
      if (meta.lat != null) startDraft({ lat: meta.lat, lng: meta.lng, photo, thumb, createdAt: meta.takenAt, source: "photo", fromPhoto: true });
      else setPhotoAsk({ photo, thumb, takenAt: meta.takenAt });
    } catch (err) { showToast("Couldn't read that photo"); }
  };
  const usePhotoHere = async () => {
    const pending = photoAsk; if (!pending) return;
    setPhotoAsk(null);
    const loc = userLocation || await getLocationOnce();
    if (!loc) { showToast(noLocationMessage()); setPhotoAsk(pending); return; }
    setUserLocation(loc);
    startDraft({ lat: loc.lat, lng: loc.lng, accuracy: loc.accuracy, photo: pending.photo, thumb: pending.thumb || null, source: "photo" });
  };
  const usePhotoOnMap = () => {
    const pending = photoAsk; if (!pending) return;
    pinExtrasRef.current = { photo: pending.photo, thumb: pending.thumb || null, createdAt: pending.takenAt || null, source: "photo" };
    setPhotoAsk(null); setScreen("map"); setPinDrop(true);
  };

  // Map: drop a pin at the middle of the screen.
  const startPinDrop = () => { setAddOpen(false); setSelectedPlace(null); setScreen("map"); setPinDrop(true); };
  const cancelPinDrop = () => { setPinDrop(false); pinExtrasRef.current = null; };
  const confirmPinDrop = () => {
    const c = mapRef.current?.getCenter();
    if (!c) { showToast("Map isn't ready yet"); return; }
    const extras = pinExtrasRef.current || {};
    pinExtrasRef.current = null; setPinDrop(false);
    startDraft({ lat: c.lat, lng: c.lng, source: "pin", ...extras });
  };
  const locateMe = async () => {
    const loc = await getLocationOnce();
    if (!loc) { showToast(noLocationMessage()); return; }
    setUserLocation(loc); mapRef.current?.flyTo(loc.lat, loc.lng, 14);
  };

  // Save a place that was added by link, search, photo, or dropped pin.
  const saveDraft = async (withName) => {
    const d = draft; if (!d) return;
    const name = withName ? draftForm.name.trim() : "";
    if (withName && !name) return;
    setDraft(null);
    resetCapture();
    quickRef.current = true; returnScreenRef.current = ["map", "list"].includes(screen) ? screen : "home";
    captureTranscriptDoneRef.current = true; captureProcessedRef.current = true;
    const loc = { lat: d.lat, lng: d.lng, accuracy: d.accuracy ?? null };
    captureLocationRef.current = loc; captureLocationDoneRef.current = true;
    setLocationTick((t) => t + 1);
    setSavePhase("processing"); setScreen("capturing");
    await commitSave(name || "Pinned spot", draftForm.notes, name ? null : "default", loc, d.photo || null, {
      thumb: d.thumb || null,
      unsorted: !name, autoNamed: !name, folder: draftForm.folder, createdAt: d.createdAt || null, source: d.source, skipDetails: true
    });
  };

  /* ============ ASK ============ */
  const startAskListening = () => {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) return;
    try {
      const rec = new SR();
      rec.continuous = false; rec.interimResults = true; rec.lang = "en-US";
      let finalText = "", lastCombined = "";
      rec.onresult = (e) => {
        let interim = "";
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const t = e.results[i][0].transcript;
          if (e.results[i].isFinal) finalText += t; else interim += t;
        }
        lastCombined = (finalText + interim).trim();
        setAskInput(lastCombined);
      };
      rec.onerror = () => setAskListening(false);
      rec.onend = () => {
        setAskListening(false);
        const txt = (finalText || lastCombined || "").trim();
        if (txt) setTimeout(() => runAsk(txt), 60);
      };
      rec.start(); askRecognitionRef.current = rec; setAskListening(true);
    } catch (e) {}
  };
  const stopAskListening = () => { try { askRecognitionRef.current?.stop(); } catch (e) {} setAskListening(false); };
  const lastLocationDeniedRef = useRef(false);
  const noLocationMessage = () => lastLocationDeniedRef.current
    ? "Location access is off for this app. Turn it on in Settings, then try again."
    : "Couldn't get your location. Check that Location Services are on, then try again.";
  const getLocationOnce = () => new Promise((resolve) => {
    lastLocationDeniedRef.current = false;
    if (!navigator.geolocation) return resolve(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy }),
      (err) => { lastLocationDeniedRef.current = err?.code === 1; resolve(null); },
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 60000 }
    );
  });

  const runAsk = async (rawQuery) => {
    const query = (rawQuery ?? askInput).trim();
    if (!query) return;
    stopAskListening();
    setAskLoading(true); setAskError(""); setAskResponse(null);
    let loc = userLocation;
    if (!loc) {
      loc = await getLocationOnce();
      if (loc) { setUserLocation(loc); setAskLocationStatus("granted"); } else setAskLocationStatus("denied");
    } else setAskLocationStatus("granted");

    const ctx = places.map((p) => ({
      id: p.id, name: p.name, category: getCategoryKey(p), notes: p.notes || "", region: p.region || "",
      distance_mi: loc ? Number(haversineMiles(loc.lat, loc.lng, p.lat, p.lng).toFixed(2)) : null,
      coords: `${p.lat.toFixed(4)},${p.lng.toFixed(4)}`
    }));
    const system = `You are a friendly local guide helping the user navigate their own saved places. Be warm and concise.

Respond with VALID JSON ONLY. No markdown fences. No preamble. Use exactly this shape:
{
  "intro": "1-2 sentence friendly opener",
  "places": [{"id": "<exact id from list>", "reason": "<short reason>"}],
  "is_route": false,
  "outro": "<optional 1 sentence, or empty string>"
}

RULES:
- Only use IDs from the saved places list. Never invent places.
- Default to 3-5 places. For road trips, order by sensible geographic flow and set is_route=true.
- For "near me" questions, prioritize by distance_mi (smallest first).
- If no places match, return places=[] and explain warmly in intro.`;
    const userMsg = `User question: "${query}"
User location: ${loc ? `${loc.lat.toFixed(4)}, ${loc.lng.toFixed(4)}` : "Not available"}

Saved places (${ctx.length} total):
${JSON.stringify(ctx, null, 2)}`;
    try {
      const data = await callAsk({ system, messages: [{ role: "user", content: userMsg }], max_tokens: 1000 });
      const text = (data.content || []).map((c) => (c.type === "text" ? c.text : "")).join("").trim();
      const clean = text.replace(/^```json\s*/i, "").replace(/^```\s*/i, "").replace(/```\s*$/i, "").trim();
      const parsed = JSON.parse(clean);
      parsed.placeObjects = (parsed.places || []).map((e) => {
        const place = places.find((p) => p.id === e.id);
        return place ? { place, reason: e.reason } : null;
      }).filter(Boolean);
      setAskResponse(parsed);
    } catch (e) {
      setAskError(isNetworkError(e) || !isOnline() ? "No signal. Ask needs a connection. Your places are still in the Field Book." : "Couldn't get an answer just now. Try again in a moment.");
    }
    setAskLoading(false);
  };
  const clearAsk = () => { setAskInput(""); setAskResponse(null); setAskError(""); };

  /* ============ FIELD BOOK DERIVED DATA ============ */
  const presentCategories = useMemo(() => CATEGORY_ORDER.filter((k) => places.some((p) => getCategoryKey(p) === k)), [places]);
  const filteredPlaces = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return places.filter((p) => {
      if (catFilter !== "all" && getCategoryKey(p) !== catFilter) return false;
      if (!q) return true;
      return p.name.toLowerCase().includes(q) || (p.notes || "").toLowerCase().includes(q) || (p.region || "").toLowerCase().includes(q) || (p.folder || "").toLowerCase().includes(q);
    });
  }, [places, searchQuery, catFilter]);
  const unsortedPlaces = useMemo(() => filteredPlaces.filter((p) => p.unsorted), [filteredPlaces]);
  const unsortedCount = useMemo(() => places.filter((p) => p.unsorted).length, [places]);
  const pendingCount = useMemo(() => places.filter((p) => p.pending).length, [places]);
  const groupedByRegion = useMemo(() => {
    const byRegion = {};
    for (const p of filteredPlaces) {
      if (p.unsorted) continue;
      const r = p.region || "Other places";
      (byRegion[r] = byRegion[r] || []).push(p);
    }
    const names = Object.keys(byRegion).sort((a, b) => {
      if (a === "Other places") return 1;
      if (b === "Other places") return -1;
      return a.localeCompare(b);
    });
    return names.map((r) => [r, byRegion[r].slice().sort((a, b) => {
      const ca = CATEGORY_ORDER.indexOf(getCategoryKey(a)), cb = CATEGORY_ORDER.indexOf(getCategoryKey(b));
      return ca !== cb ? ca - cb : b.createdAt - a.createdAt;
    })]);
  }, [filteredPlaces]);

  // One row in the Field Book. Unsorted rows open straight into naming.
  const hfConfirmBox = hfConfirm && (
    <div style={{ borderRadius: 18, padding: "14px 14px 12px", marginTop: 8, ...glass() }}>
      <p style={{ fontSize: 15, fontWeight: 600, marginBottom: 4 }}>{hfConfirm === "new" ? "Make a new key?" : "Turn off hands-free?"}</p>
      <p style={{ fontSize: 13, color: T.sub, lineHeight: 1.5, marginBottom: 12 }}>
        {hfConfirm === "new" ? "Your Siri shortcut stops working until you paste the new key into it." : "Your Siri shortcut stops saving places. You can turn it back on later with a new key."}
      </p>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
        <Btn variant="glass" onClick={() => setHfConfirm(null)}>Keep it</Btn>
        <Btn variant="danger" onClick={hfConfirm === "new" ? makeHandsFreeKey : turnOffHandsFree} disabled={handsFree.busy}>{hfConfirm === "new" ? "Yes, new key" : "Yes, turn off"}</Btn>
      </div>
    </div>
  );

  const renderPlaceRow = (place, i, isUnsorted) => {
    const cat = CATEGORIES[getCategoryKey(place)];
    const sub = getSubtypeMeta(getCategoryKey(place), place.subtype);
    return (
      <div key={place.id} style={{ display: "flex", alignItems: "center", borderTop: i === 0 ? "none" : `1px solid ${T.line}` }}>
        <motion.button whileTap={{ scale: 0.99 }} onClick={() => { if (isUnsorted) openEdit(place); else { setSelectedPlace(place); setConfirmDelete(false); } }}
          style={{ flex: 1, minWidth: 0, textAlign: "left", display: "flex", alignItems: "center", gap: 12, padding: "11px 10px 11px 12px" }}>
          <Thumb place={place} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <p style={{ fontSize: 16, fontWeight: 600, letterSpacing: "-0.01em", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{isUnsorted && !place.pending ? whenExact(place.createdAt) : place.name}</p>
            <p style={{ fontSize: 13, color: T.sub, marginTop: 2, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {place.pending ? (
                <span style={{ color: place.syncError ? T.danger : T.accent, fontWeight: 600 }}>{place.syncError ? "Couldn't upload" : "Waiting for signal"}</span>
              ) : isUnsorted ? (
                <span style={{ color: T.accent, fontWeight: 600 }}>Needs a name</span>
              ) : (
                <span style={{ color: cat.tint, fontWeight: 600 }}>{sub ? sub.label : cat.label}</span>
              )}
              <span style={{ color: T.faint }}> · </span>{isUnsorted ? (place.pending ? whenExact(place.createdAt) : place.name) : timeAgo(place.createdAt)}
              {place.notes && <><span style={{ color: T.faint }}> · </span>{place.notes}</>}
            </p>
          </div>
        </motion.button>
        {isUnsorted ? (
          <ChevronRight size={16} color={T.faint} style={{ marginRight: 14, flexShrink: 0 }} />
        ) : (
          <IconBtn onClick={(e) => { e.stopPropagation(); sharePlace(place); }} label="Share place" size={34} style={{ marginRight: 10, background: "transparent", border: "none", boxShadow: "none" }}>
            <Send size={15} strokeWidth={2.2} color={T.sub} />
          </IconBtn>
        )}
      </div>
    );
  };

  const folders = useMemo(() => [...new Set(places.map((p) => p.folder).filter(Boolean))].sort((a, b) => a.localeCompare(b)), [places]);
  const groupedByFolder = useMemo(() => {
    const by = {};
    for (const p of filteredPlaces) {
      if (p.unsorted) continue;
      const f = p.folder || "No folder";
      (by[f] = by[f] || []).push(p);
    }
    const names = Object.keys(by).sort((a, b) => (a === "No folder" ? 1 : b === "No folder" ? -1 : a.localeCompare(b)));
    return names.map((f) => [f, by[f].slice().sort((a, b) => b.createdAt - a.createdAt)]);
  }, [filteredPlaces]);
  const byFolder = fieldGroup === "folder" && folders.length > 0;
  const fieldGroups = byFolder ? groupedByFolder : groupedByRegion;

  const mapPlaces = useMemo(() => places.filter((p) => {
    if (mapFilter === "all") return true;
    if (mapFilter === "unsorted") return p.unsorted;
    if (mapFilter.startsWith("cat:")) return getCategoryKey(p) === mapFilter.slice(4);
    if (mapFilter.startsWith("folder:")) return p.folder === mapFilter.slice(7);
    return true;
  }), [places, mapFilter]);
  const mapPins = useMemo(() => mapPlaces.map((p) => {
    const key = getCategoryKey(p), sub = getSubtypeMeta(key, p.subtype);
    return { id: p.id, lat: p.lat, lng: p.lng, emoji: (sub || CATEGORIES[key]).emoji, tint: CATEGORIES[key].tint, pending: !!p.pending, unsorted: !!p.unsorted };
  }), [mapPlaces]);
  const pathPoints = useMemo(() => (showPath ? [...mapPlaces].sort((a, b) => a.createdAt - b.createdAt).map((p) => [p.lat, p.lng]) : null), [mapPlaces, showPath]);
  // A filter that no longer matches anything (folder emptied, last unsorted place named) falls back to All.
  useEffect(() => { if (mapFilter !== "all" && places.length > 0 && mapPlaces.length === 0) setMapFilter("all"); }, [mapFilter, mapPlaces.length, places.length]);

  const showTabBar = ["home", "list", "ask", "map"].includes(screen) && !pinDrop;
  const locDone = captureLocationDoneRef.current, locErr = captureLocationRef.current?.error;

  /* ============================================================
     RENDER: LOADING
     ============================================================ */
  if (authLoading) {
    return (
      <div className="app-shell" style={{ background: T.bg, display: "flex", alignItems: "center", justifyContent: "center" }}>
        <Spinner size={30} />
      </div>
    );
  }

  /* ============================================================
     RENDER: AUTH
     ============================================================ */
  if (!currentUser || recoveryMode) {
    const isReset = recoveryMode || authForm.mode === "reset";
    const isForgot = !isReset && authForm.mode === "forgot";
    const isSignUp = !isReset && !isForgot && authForm.mode === "signup";
    const isSignIn = !isReset && !isForgot && authForm.mode === "signin";
    const heading = isReset ? "Set a new password" : isForgot ? "Reset your password" : isSignUp ? "Start your field book" : "Welcome back";
    const subtext = isReset ? "Choose a new password for your account."
      : isForgot ? "Enter your email and we'll send you a link."
      : isSignUp ? "Save the spots worth coming back to. Each account keeps its own collection."
      : "Sign in to pick up where you left off.";
    const primaryHandler = isReset ? doReset : isForgot ? doForgot : isSignUp ? doSignUp : doSignIn;
    const primaryLabel = authForm.busy ? "One moment…" : isReset ? "Update password" : isForgot ? "Send reset link" : isSignUp ? "Get started" : "Sign in";
    const onEnter = (e) => { if (e.key === "Enter") primaryHandler(); };

    return (
      <div className="app-shell" style={{ background: T.bg, display: "flex", alignItems: "center", justifyContent: "center" }}>
        <Backdrop />
        <div style={{ position: "relative", width: "100%", maxWidth: 440, height: "100%", display: "flex", flexDirection: "column", overflowY: "auto",
          padding: "calc(var(--sat) + 48px) 28px calc(var(--sab) + 32px)" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 40 }}>
            <LogoMark size={34} />
            <span style={{ fontSize: 17, fontWeight: 600, letterSpacing: "-0.02em" }}>Save This Place</span>
          </div>
          <Title size={32} style={{ marginBottom: 10 }}>{heading}</Title>
          <p style={{ fontSize: 16, color: T.sub, lineHeight: 1.45, marginBottom: 28 }}>{subtext}</p>

          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {isSignUp && <input className="field" type="text" value={authForm.name} onChange={(e) => setAuthForm((f) => ({ ...f, name: e.target.value, error: "" }))} placeholder="Your name" autoComplete="name" onKeyDown={onEnter} />}
            {(isSignUp || isSignIn || isForgot) && <input className="field" type="email" value={authForm.email} onChange={(e) => setAuthForm((f) => ({ ...f, email: e.target.value, error: "" }))} placeholder="Email" autoComplete="email" inputMode="email" autoCapitalize="none" onKeyDown={onEnter} />}
            {(isSignUp || isSignIn || isReset) && <div style={{ position: "relative" }}><input className="field" style={{ paddingRight: 52 }} type={showPassword ? "text" : "password"} value={authForm.password} onChange={(e) => setAuthForm((f) => ({ ...f, password: e.target.value, error: "" }))} placeholder={isReset ? "New password (6+ characters)" : isSignUp ? "Password (6+ characters)" : "Password"} autoComplete={isSignUp || isReset ? "new-password" : "current-password"} onKeyDown={onEnter} />
              <button type="button" onClick={() => setShowPassword((v) => !v)} aria-label={showPassword ? "Hide password" : "Show password"} aria-pressed={showPassword}
                style={{ position: "absolute", right: 4, top: 0, bottom: 0, width: 44, display: "flex", alignItems: "center", justifyContent: "center", color: T.mute }}>
                {showPassword ? <EyeOff size={18} strokeWidth={2} /> : <Eye size={18} strokeWidth={2} />}
              </button></div>}
          </div>
          {isSignIn && (
            <button onClick={() => setAuthForm((f) => ({ ...f, mode: "forgot", error: "", notice: "", password: "" }))} style={{ alignSelf: "flex-start", marginTop: 12, fontSize: 14, fontWeight: 600, color: T.accent }}>Forgot password?</button>
          )}
          {authForm.error && <p style={{ marginTop: 14, fontSize: 14, color: T.danger, fontWeight: 500 }}>{authForm.error}</p>}
          {authForm.notice && <p style={{ marginTop: 14, fontSize: 14, color: T.ok, fontWeight: 500 }}>{authForm.notice}</p>}

          <div style={{ marginTop: 22 }}>
            <Btn variant="primary" size="lg" onClick={primaryHandler} disabled={authForm.busy}>{primaryLabel}</Btn>
          </div>
          {(isForgot || isReset) ? (
            <Btn variant="ghost" onClick={() => { setRecoveryMode(false); setAuthForm((f) => ({ ...f, mode: "signin", error: "", notice: "", password: "" })); }} style={{ marginTop: 8 }}>{currentUser ? "Cancel" : "Back to sign in"}</Btn>
          ) : (
            <Btn variant="ghost" onClick={() => setAuthForm((f) => ({ ...f, mode: isSignUp ? "signin" : "signup", error: "", notice: "" }))} style={{ marginTop: 8 }}>
              {isSignUp ? "Already have an account? Sign in" : "New here? Create an account"}
            </Btn>
          )}
        </div>
      </div>
    );
  }

  /* ============================================================
     RENDER: MAIN APP
     ============================================================ */
  const firstName = (currentUser.name || "").split(" ")[0] || "there";

  return (
    <div className="app-shell" style={{ background: T.bg, display: "flex", alignItems: "center", justifyContent: "center" }}>
      <div className="app-shell" style={{ position: "relative", width: "100%", maxWidth: 440, display: "flex", flexDirection: "column", overflow: "hidden", color: T.text }}>
        <Backdrop />

        <input ref={editFileInputRef} type="file" accept="image/*" onChange={(e) => handlePhotoPick(e, "edit")} style={{ display: "none" }} />
        <input ref={fileInputRef} type="file" accept="image/*" onChange={(e) => handlePhotoPick(e, "manual")} style={{ display: "none" }} />
        <input ref={addPhotoInputRef} type="file" accept="image/*" aria-label="Choose a photo to save as a place" onChange={handleAddPhoto} style={{ display: "none" }} />

        {/* Header */}
        <div style={{ position: "relative", zIndex: 10, display: "flex", alignItems: "center", justifyContent: "space-between",
          padding: "calc(var(--sat) + 14px) 20px 10px" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 9 }}>
            <LogoMark size={26} />
            {/* The wordmark steps aside when the connection status needs the room. */}
            {(online && pendingCount === 0) && <span style={{ fontSize: 15, fontWeight: 600, letterSpacing: "-0.02em", color: T.text, opacity: 0.92, whiteSpace: "nowrap" }}>Save This Place</span>}
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            {(!online || pendingCount > 0) && (
              <Pill onClick={() => { if (online) syncQueue(); else showToast(pendingCount ? `${pendingCount} saved on your phone. Uploads when you're online.` : "You're offline. Saving still works."); }}
                tint={online ? T.accent : undefined} style={{ fontSize: 12, padding: "6px 10px" }}>
                {online ? <RefreshCw size={12} strokeWidth={2.4} style={syncing ? { animation: "stp-spin 0.9s linear infinite" } : undefined} /> : <CloudOff size={12} strokeWidth={2.4} />}
                {online ? `${pendingCount} uploading` : (pendingCount ? `Offline · ${pendingCount} waiting` : "Offline")}
              </Pill>
            )}
            <IconBtn onClick={() => setShareAppOpen(true)} label="Share app"><Share2 size={15} strokeWidth={2.2} /></IconBtn>
            <motion.button whileTap={{ scale: 0.9 }} onClick={() => setShowProfile(true)} aria-label="Profile" className="stp-hit"
              style={{ width: 34, height: 34, borderRadius: "50%", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 12, fontWeight: 700, color: "#fff",
                background: `linear-gradient(145deg, ${T.accent}, ${T.accentDeep})`, border: `1px solid ${alpha(T.accent, 0.6)}`, boxShadow: "inset 0 1px 0 rgba(255,255,255,0.35)" }}>
              {initialsOf(currentUser.name)}
            </motion.button>
          </div>
        </div>

        <AnimatePresence mode="wait">
          {/* ---------------- HOME ---------------- */}
          {screen === "home" && (
            <motion.div key="home" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }}
              style={{ position: "relative", zIndex: 10, flex: 1, minHeight: 0, display: "flex", flexDirection: "column", padding: "8px 24px 0" }}>
              <Title size={34} style={{ marginTop: 6 }}>Hi {firstName}.</Title>
              <p style={{ fontSize: 17, color: T.sub, marginTop: 6 }}>Where are you right now?</p>

              <div style={{ flex: 1, minHeight: 0, display: "flex", alignItems: "center", justifyContent: "center" }}>
                <SaveOrb onClick={saveMode === "quick" ? handleQuickSave : handleSavePress} />
              </div>

              <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 12, paddingBottom: 106 }}>
                <p style={{ textAlign: "center", fontSize: 13, color: T.mute }}>
                  {saveMode === "quick" ? "One tap pins this spot. Name it later." : "Tap, then describe the spot. I'll name it for you."}
                </p>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 8, flexWrap: "wrap" }}>
                  {saveMode === "quick" ? (
                    <Pill onClick={handleSavePress} style={{ padding: "9px 14px" }}><Mic size={14} strokeWidth={2.2} />Describe it instead</Pill>
                  ) : (
                    <Pill onClick={handleQuickSave} style={{ padding: "9px 14px" }}><Zap size={14} strokeWidth={2.2} />Instant save, no talking</Pill>
                  )}
                  <Pill onClick={openAdd} style={{ padding: "9px 14px" }}><Plus size={14} strokeWidth={2.4} />More ways</Pill>
                </div>
              </div>
            </motion.div>
          )}

          {/* ---------------- CAPTURING ---------------- */}
          {screen === "capturing" && (
            <motion.div key="capturing" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.2 }}
              style={{ position: "relative", zIndex: 10, flex: 1, minHeight: 0, display: "flex", flexDirection: "column", padding: "4px 24px", paddingBottom: "calc(var(--sab) + 20px)", overflowY: "auto" }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 10 }}>
                <button onClick={cancelSave} style={{ fontSize: 16, fontWeight: 600, color: T.accent, padding: "6px 0" }}>Cancel</button>
                <Pill tint={locDone ? (locErr ? T.danger : T.ok) : undefined} style={{ fontSize: 12, padding: "6px 11px" }}>
                  <span style={{ width: 7, height: 7, borderRadius: 4, background: locDone ? (locErr ? T.danger : T.ok) : T.mute, boxShadow: locDone && !locErr ? `0 0 10px ${T.ok}` : "none" }} />
                  {locDone ? (locErr ? "No location" : "Pinned") : "Pinning…"}
                </Pill>
              </div>

              {savePhase === "listening" && !manualMode && (
                <div style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", textAlign: "center" }}>
                  <MicOrb active size={150} />
                  <h2 style={{ fontSize: 28, fontWeight: 700, letterSpacing: "-0.03em", marginTop: 30, marginBottom: 6 }}>Listening</h2>
                  <p style={{ fontSize: 15, color: T.sub }}>Describe the place. I'll name it for you.</p>
                  <AnimatePresence>
                    {transcript && (
                      <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
                        style={{ marginTop: 22, padding: "14px 16px", borderRadius: 18, width: "100%", textAlign: "left", ...glass() }}>
                        <p style={{ fontSize: 16, lineHeight: 1.45, color: T.text }}>"{transcript}"</p>
                      </motion.div>
                    )}
                  </AnimatePresence>
                  <div style={{ width: "100%", marginTop: 26, display: "flex", flexDirection: "column", gap: 8 }}>
                    <Btn variant="primary" onClick={finishSpeaking} icon={Check}>Done</Btn>
                    <Btn variant="ghost" onClick={() => { stopSpeechRecognition(); captureTranscriptDoneRef.current = true; captureProcessedRef.current = true; setManualMode(true); setManualName(transcript); }} icon={Keyboard}>Type instead</Btn>
                  </div>
                </div>
              )}

              {savePhase === "processing" && (
                <div style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", textAlign: "center" }}>
                  <Spinner size={34} />
                  <h2 style={{ fontSize: 24, fontWeight: 700, letterSpacing: "-0.03em", marginTop: 24, marginBottom: 6 }}>{locDone ? (quickRef.current ? "Saving" : "Naming it") : "Finding your location"}</h2>
                  <p style={{ fontSize: 15, color: T.sub }}>{locDone ? "Just a second." : "Hold tight while GPS settles."}</p>
                  {transcript && <p style={{ marginTop: 20, padding: "10px 14px", borderRadius: 14, fontSize: 14, color: T.sub, fontStyle: "italic", ...glass() }}>"{transcript}"</p>}
                </div>
              )}

              {savePhase === "failed" && (
                <div style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", textAlign: "center" }}>
                  <div style={{ width: 64, height: 64, borderRadius: "50%", display: "flex", alignItems: "center", justifyContent: "center", background: T.dangerSoft, border: `1px solid ${alpha(T.danger, 0.3)}` }}>
                    <AlertCircle size={28} strokeWidth={2} color={T.danger} />
                  </div>
                  <h2 style={{ fontSize: 22, fontWeight: 700, letterSpacing: "-0.02em", marginTop: 18, marginBottom: 6 }}>Couldn't save</h2>
                  <p style={{ fontSize: 15, color: T.sub, lineHeight: 1.45, maxWidth: 300 }}>{saveError}</p>
                  <div style={{ width: "100%", marginTop: 26, display: "flex", flexDirection: "column", gap: 8 }}>
                    {locErr ? (
                      <Btn variant="primary" onClick={retryLocation} icon={RefreshCw}>Try again</Btn>
                    ) : (
                      <Btn variant="primary" onClick={() => { captureProcessedRef.current = false; setSavePhase("listening"); setManualMode(true); setManualName(generatedTitle || manualName || transcript); }} icon={RefreshCw}>Try again</Btn>
                    )}
                    <Btn variant="ghost" onClick={cancelSave}>Back</Btn>
                  </div>
                </div>
              )}

              {manualMode && savePhase === "listening" && (
                <div style={{ flex: 1, display: "flex", flexDirection: "column" }}>
                  <h2 style={{ fontSize: 26, fontWeight: 700, letterSpacing: "-0.03em", marginBottom: 4 }}>Name this place</h2>
                  <p style={{ fontSize: 14, color: saveError ? T.danger : T.sub, marginBottom: 16 }}>{saveError || "A few words is plenty."}</p>
                  <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                    <input className="field" type="text" autoFocus value={manualName} onChange={(e) => setManualName(e.target.value)} placeholder="Place name" style={{ fontSize: 17, fontWeight: 500 }} />
                    <input className="field" type="text" value={manualNotes} onChange={(e) => setManualNotes(e.target.value)} placeholder="Notes (optional)" />
                    <Btn variant="primary" size="lg" onClick={manualSubmitSave} disabled={!manualName.trim()}>Save place</Btn>
                    {manualPhoto ? (
                      <div style={{ position: "relative", borderRadius: 18, overflow: "hidden", border: `1px solid ${T.line}` }}>
                        <img src={manualPhoto} alt="" style={{ width: "100%", height: 170, objectFit: "cover", display: "block" }} />
                        <IconBtn onClick={() => setManualPhoto(null)} label="Remove photo" size={32} style={{ position: "absolute", top: 10, right: 10, ...frosted(), color: "#fff" }}><X size={14} strokeWidth={2.4} /></IconBtn>
                      </div>
                    ) : (
                      <Btn variant="glass" onClick={() => fileInputRef.current?.click()} icon={Camera}>Add a photo</Btn>
                    )}
                    <Btn variant="ghost" onClick={retryListening} icon={Mic}>Try voice again</Btn>
                  </div>
                </div>
              )}
            </motion.div>
          )}

          {/* ---------------- SAVED ---------------- */}
          {screen === "saved" && (
            <motion.div key="saved" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
              style={{ position: "relative", zIndex: 10, flex: 1, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", padding: "0 28px", textAlign: "center" }}>
              <motion.div initial={{ scale: 0.6, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ type: "spring", stiffness: 260, damping: 18 }}
                style={{ width: 108, height: 108, borderRadius: "50%", display: "flex", alignItems: "center", justifyContent: "center",
                  background: `radial-gradient(circle at 50% 35%, ${alpha(T.ok, 0.45)}, ${alpha(T.ok, 0.08)} 70%)`, border: `1px solid ${alpha(T.ok, 0.5)}`,
                  boxShadow: `inset 0 1px 0 rgba(255,255,255,0.3), 0 20px 60px -20px ${alpha(T.ok, 0.7)}` }}>
                <Check size={48} strokeWidth={2.6} color="#fff" />
              </motion.div>
              <p style={{ fontSize: 13, fontWeight: 600, color: T.mute, marginTop: 24, textTransform: "uppercase", letterSpacing: "0.04em" }}>Saved</p>
              <p style={{ fontSize: 24, fontWeight: 700, letterSpacing: "-0.03em", lineHeight: 1.2, marginTop: 6 }}>{savedInfo.name || "Pinned"}</p>
              {(savedInfo.offline || savedInfo.unsorted) && (
                <p style={{ fontSize: 14, color: T.sub, lineHeight: 1.45, marginTop: 10, maxWidth: 280 }}>
                  {savedInfo.offline ? "No signal, so it's saved on your phone. It uploads by itself when you're back online." : "It's in Unsorted. Name it whenever you like."}
                </p>
              )}
            </motion.div>
          )}

          {/* ---------------- MAP ---------------- */}
          {screen === "map" && (
            <motion.div key="map" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }}
              style={{ position: "relative", zIndex: 10, flex: 1, minHeight: 0, overflow: "hidden", borderTop: `1px solid ${T.line}` }}>
              <MapView ref={mapRef} pins={mapPins} pathPoints={pathPoints} userLocation={userLocation} fitKey={`${mapFilter}|${places.length > 0}`}
                onSelect={(id) => { if (pinDrop) return; const pl = placesRef.current.find((x) => x.id === id); if (pl) { setSelectedPlace(pl); setConfirmDelete(false); } }}
                onSelectGroup={(ids) => { if (!pinDrop) setGroupPick(ids); }} />

              {/* Filter chips */}
              {!pinDrop && places.length > 0 && (
                <div style={{ position: "absolute", top: 10, left: 0, right: 0, zIndex: 5, display: "flex", gap: 8, overflowX: "auto", padding: "0 16px" }}>
                  {[{ id: "all", label: `All ${places.length}` },
                    ...(unsortedCount > 0 ? [{ id: "unsorted", label: "Unsorted", tint: T.accent }] : []),
                    ...folders.map((f) => ({ id: `folder:${f}`, label: f, icon: true })),
                    ...presentCategories.map((k) => ({ id: `cat:${k}`, label: CATEGORIES[k].label, tint: CATEGORIES[k].tint, emoji: CATEGORIES[k].emoji }))
                  ].map((chip) => (
                    <Pill key={chip.id} active={mapFilter === chip.id} tint={chip.tint} onClick={() => setMapFilter(mapFilter === chip.id ? "all" : chip.id)}
                      style={{ flexShrink: 0, backdropFilter: BLUR, WebkitBackdropFilter: BLUR, ...(mapFilter === chip.id ? {} : { background: T.panel }) }}>
                      {chip.icon && <Folder size={13} strokeWidth={2.2} />}{chip.emoji && <span>{chip.emoji}</span>}{chip.label}
                    </Pill>
                  ))}
                </div>
              )}

              {/* Map controls */}
              {!pinDrop && (
                <div style={{ position: "absolute", right: 14, bottom: "calc(var(--sab) + 100px)", zIndex: 5, display: "flex", flexDirection: "column", gap: 8 }}>
                  <IconBtn onClick={() => setShowPath(!showPath)} label={showPath ? "Hide trip path" : "Show trip path"} size={44} style={{ ...frosted(), color: showPath ? T.accent : T.text, ...(showPath ? { border: `1px solid ${alpha(T.accent, 0.5)}` } : {}) }}><Route size={19} strokeWidth={2.1} /></IconBtn>
                  <IconBtn onClick={() => mapRef.current?.fit()} label="Show all places" size={44} style={{ ...frosted(), color: T.text }}><Maximize2 size={18} strokeWidth={2.1} /></IconBtn>
                  <IconBtn onClick={locateMe} label="Go to my location" size={44} style={{ ...frosted(), color: T.text }}><LocateFixed size={19} strokeWidth={2.1} /></IconBtn>
                </div>
              )}
              {!pinDrop && (
                <div style={{ position: "absolute", left: 14, bottom: "calc(var(--sab) + 100px)", zIndex: 5 }}>
                  <motion.button whileTap={{ scale: 0.96 }} onClick={startPinDrop}
                    style={{ display: "flex", alignItems: "center", gap: 8, padding: "12px 16px", borderRadius: 999, fontSize: 14, fontWeight: 600, color: T.text, ...frosted() }}>
                    <Plus size={16} strokeWidth={2.4} color={T.accent} />Drop a pin
                  </motion.button>
                </div>
              )}

              {/* Empty and offline notes */}
              {!pinDrop && places.length === 0 && !placesLoading && (
                <div style={{ position: "absolute", left: 24, right: 24, top: "32%", zIndex: 4, textAlign: "center", padding: "18px 20px", borderRadius: 22, ...frosted() }}>
                  <p style={{ fontSize: 17, fontWeight: 600, letterSpacing: "-0.01em" }}>Your map starts here</p>
                  <p style={{ fontSize: 14, color: T.sub, marginTop: 6, lineHeight: 1.5 }}>Every place you save shows up as a pin. Save one, or drop a pin anywhere.</p>
                </div>
              )}
              {!online && !pinDrop && (
                <div style={{ position: "absolute", left: "50%", transform: "translateX(-50%)", top: places.length > 0 ? 56 : 12, zIndex: 5, padding: "7px 12px", borderRadius: 999, fontSize: 12, fontWeight: 600, color: T.sub, whiteSpace: "nowrap", ...frosted() }}>
                  No signal. Your pins still show.
                </div>
              )}

              {/* Drop-a-pin mode */}
              {pinDrop && (<>
                <div aria-hidden style={{ position: "absolute", left: "50%", top: "50%", zIndex: 5, pointerEvents: "none", transform: "translate(-50%, -100%)" }}>
                  <MapPin size={46} strokeWidth={1.6} color="#fff" fill={T.accent} style={{ filter: "drop-shadow(0 8px 14px rgba(0,0,0,0.6))" }} />
                </div>
                <div aria-hidden style={{ position: "absolute", left: "50%", top: "50%", zIndex: 5, pointerEvents: "none", width: 8, height: 4, borderRadius: "50%", background: "rgba(0,0,0,0.55)", transform: "translate(-50%, -1px)" }} />
                <div style={{ position: "absolute", left: 16, right: 16, top: 12, zIndex: 5, textAlign: "center", padding: "10px 14px", borderRadius: 16, fontSize: 14, fontWeight: 600, ...frosted() }}>
                  Move the map so the pin sits on the spot
                </div>
                <div style={{ position: "absolute", left: 16, right: 16, bottom: "calc(var(--sab) + 18px)", zIndex: 5, display: "grid", gridTemplateColumns: "1fr 1.6fr", gap: 8 }}>
                  <Btn variant="dark" onClick={cancelPinDrop} style={{ ...frosted() }}>Cancel</Btn>
                  <Btn variant="primary" onClick={confirmPinDrop} icon={Check}>Save this spot</Btn>
                </div>
              </>)}
            </motion.div>
          )}

          {/* ---------------- ASK ---------------- */}
          {screen === "ask" && (
            <motion.div key="ask" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }}
              style={{ position: "relative", zIndex: 10, flex: 1, minHeight: 0, display: "flex", flexDirection: "column", overflow: "hidden" }}>
              <div style={{ padding: "8px 24px 10px" }}>
                <Title size={34}>Ask</Title>
                <p style={{ fontSize: 16, color: T.sub, marginTop: 4 }}>Find anything in your field book.</p>
              </div>
              <div style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: "0 24px", paddingBottom: places.length > 0 && !askResponse ? 12 : 120 }}>
                {places.length === 0 ? (
                  <EmptyState icon={Sparkles} title="Save some places first" sub="Then I can help you find them by mood, distance, or vibe." />
                ) : (<>
                  {!askResponse && !askLoading && (<>
                    <div style={{ display: "flex", justifyContent: "center", padding: "18px 0 14px" }}>
                      <motion.button whileTap={{ scale: 0.95 }} onClick={askListening ? stopAskListening : startAskListening} aria-label="Ask by voice" style={{ borderRadius: "50%" }}>
                        <MicOrb active={askListening} size={124} label={askListening ? null : "Ask"} />
                      </motion.button>
                    </div>
                    <p style={{ textAlign: "center", fontSize: 14, color: T.sub, marginBottom: 18, minHeight: 20 }}>{askListening ? (askInput || "Listening…") : "Tap to ask out loud"}</p>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 8, justifyContent: "center" }}>
                      {SUGGESTED_PROMPTS.map((p) => <Pill key={p} onClick={() => { setAskInput(p); runAsk(p); }}>{p}</Pill>)}
                    </div>
                  </>)}
                  {askLoading && (
                    <div style={{ padding: "48px 0", display: "flex", flexDirection: "column", alignItems: "center", gap: 14 }}>
                      <Spinner />
                      <p style={{ fontSize: 14, color: T.sub }}>Checking your field book…</p>
                    </div>
                  )}
                  {askError && !askLoading && (
                    <div style={{ padding: "12px 16px", borderRadius: 16, fontSize: 14, color: T.danger, textAlign: "center", background: T.dangerSoft, border: `1px solid ${alpha(T.danger, 0.25)}` }}>{askError}</div>
                  )}
                  {askResponse && !askLoading && (
                    <div style={{ paddingTop: 4 }}>
                      {askResponse.intro && <p style={{ fontSize: 16, lineHeight: 1.5, color: T.text, marginBottom: 16 }}>{askResponse.intro}</p>}
                      {askLocationStatus === "denied" && <p style={{ fontSize: 13, color: T.mute, marginBottom: 12 }}>Turn on location to get distance-based answers.</p>}
                      {askResponse.placeObjects?.length > 0 && (
                        <div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 16 }}>
                          {askResponse.placeObjects.map(({ place, reason }, idx) => {
                            const cat = CATEGORIES[getCategoryKey(place)];
                            const dist = userLocation ? formatDistance(haversineMiles(userLocation.lat, userLocation.lng, place.lat, place.lng)) : null;
                            return (
                              <motion.button key={place.id} onClick={() => { setSelectedPlace(place); setConfirmDelete(false); }} whileTap={{ scale: 0.985 }}
                                initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: idx * 0.05 }}
                                style={{ width: "100%", textAlign: "left", borderRadius: 20, padding: 12, display: "flex", alignItems: "flex-start", gap: 12, position: "relative", ...glass() }}>
                                {askResponse.is_route && (
                                  <div style={{ position: "absolute", top: -6, left: -6, width: 24, height: 24, borderRadius: 12, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 12, fontWeight: 700, color: "#fff", background: T.accent, boxShadow: `0 4px 12px ${alpha(T.accent, 0.5)}` }}>{idx + 1}</div>
                                )}
                                <Thumb place={place} />
                                <div style={{ flex: 1, minWidth: 0 }}>
                                  <p style={{ fontSize: 16, fontWeight: 600, letterSpacing: "-0.01em", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{place.name}</p>
                                  <p style={{ fontSize: 13, color: T.sub, lineHeight: 1.4, marginTop: 2 }}>{reason}</p>
                                  {dist && <p style={{ fontSize: 12, fontWeight: 600, color: cat.tint, marginTop: 6 }}>{dist} away</p>}
                                </div>
                                <ChevronRight size={16} color={T.faint} style={{ alignSelf: "center", flexShrink: 0 }} />
                              </motion.button>
                            );
                          })}
                        </div>
                      )}
                      {askResponse.outro && <p style={{ fontSize: 14, color: T.sub, fontStyle: "italic", marginBottom: 16 }}>{askResponse.outro}</p>}
                      {askResponse.is_route && askResponse.placeObjects?.length > 1 && (
                        <Btn variant="primary" onClick={() => shareRoute(askResponse.placeObjects.map((x) => x.place), `My route: ${askInput}`)} icon={Send} style={{ marginBottom: 8 }}>Send whole route</Btn>
                      )}
                      <Btn variant="glass" onClick={clearAsk}>Ask something else</Btn>
                      <div style={{ height: 110 }} />
                    </div>
                  )}
                </>)}
              </div>
              {places.length > 0 && !askResponse && (
                <div style={{ padding: "6px 20px", paddingBottom: "calc(var(--sab) + 92px)" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, borderRadius: 999, padding: "6px 6px 6px 18px", ...frosted() }}>
                    <input type="text" value={askInput} onChange={(e) => setAskInput(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") runAsk(); }} placeholder="Or type a question" disabled={askLoading}
                      style={{ flex: 1, background: "transparent", border: "none", outline: "none", fontSize: 16, color: T.text, minWidth: 0 }} />
                    <motion.button whileTap={{ scale: 0.9 }} onClick={() => runAsk()} disabled={!askInput.trim() || askLoading} aria-label="Send"
                      style={{ width: 36, height: 36, borderRadius: 18, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0, color: "#fff",
                        background: askInput.trim() ? T.accent : "rgba(255,255,255,0.12)", opacity: askInput.trim() ? 1 : 0.5, transition: "background 160ms ease" }}>
                      <ArrowUp size={16} strokeWidth={2.6} />
                    </motion.button>
                  </div>
                </div>
              )}
            </motion.div>
          )}

          {/* ---------------- FIELD BOOK ---------------- */}
          {screen === "list" && (
            <motion.div key="list" initial={{ opacity: 0, x: 12 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -12 }} transition={{ duration: 0.2 }}
              style={{ position: "relative", zIndex: 10, flex: 1, minHeight: 0, display: "flex", flexDirection: "column", overflow: "hidden" }}>
              <div style={{ padding: "6px 24px 10px", display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 12 }}>
                <Title size={30}>Field Book</Title>
                <p style={{ fontSize: 14, color: T.sub, flexShrink: 0 }}>{places.length === 0 ? "Nothing saved yet." : `${places.length} ${places.length === 1 ? "place" : "places"}`}</p>
              </div>
              {places.length > 0 && (
                <div style={{ padding: "0 24px 8px" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, borderRadius: 16, padding: "0 6px 0 14px", ...glass() }}>
                    <Search size={16} strokeWidth={2.2} color={T.mute} style={{ flexShrink: 0 }} />
                    <input type="text" value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} placeholder="Search places" style={{ flex: 1, minWidth: 0, background: "transparent", border: "none", outline: "none", padding: "12px 4px", fontSize: 16, color: T.text }} />
                    {searchQuery && <IconBtn onClick={() => setSearchQuery("")} label="Clear" size={26}><X size={12} strokeWidth={2.6} /></IconBtn>}
                  </div>
                  {folders.length > 0 && (
                    <div role="group" aria-label="Group places by" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 3, padding: 3, borderRadius: 12, marginTop: 8, ...glass() }}>
                      {[{ id: "area", label: "By area" }, { id: "folder", label: "By folder" }].map((opt) => {
                        const on = (byFolder ? "folder" : "area") === opt.id;
                        return (
                          <motion.button key={opt.id} whileTap={{ scale: 0.97 }} onClick={() => setFieldGroup(opt.id)} aria-pressed={on}
                            style={{ padding: "5px 6px", borderRadius: 9, fontSize: 13, fontWeight: 600, color: on ? T.text : T.mute, background: on ? "rgba(255,255,255,0.12)" : "transparent", border: `1px solid ${on ? T.lineHi : "transparent"}` }}>
                            {opt.label}
                          </motion.button>
                        );
                      })}
                    </div>
                  )}
                  {presentCategories.length > 1 && (
                    <div style={{ display: "flex", gap: 8, overflowX: "auto", padding: "8px 0 2px", margin: "0 -24px", paddingLeft: 24, paddingRight: 24 }}>
                      <Pill active={catFilter === "all"} onClick={() => setCatFilter("all")}>All</Pill>
                      {presentCategories.map((k) => (
                        <Pill key={k} tint={CATEGORIES[k].tint} active={catFilter === k} onClick={() => setCatFilter(catFilter === k ? "all" : k)}>
                          <span>{CATEGORIES[k].emoji}</span>{CATEGORIES[k].label}
                        </Pill>
                      ))}
                    </div>
                  )}
                </div>
              )}
              <div style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: "6px 24px", paddingBottom: "calc(var(--sab) + 110px)" }}>
                {placesLoading ? (
                  <div style={{ display: "flex", justifyContent: "center", padding: "56px 0" }}><Spinner /></div>
                ) : places.length === 0 ? (
                  <EmptyState icon={BookOpen} title="No entries yet" sub="Your saved places will show up here, grouped by where they are." />
                ) : (fieldGroups.length === 0 && unsortedPlaces.length === 0) ? (
                  <EmptyState icon={Search} title="Nothing matches" sub={searchQuery ? `No places match "${searchQuery}".` : "No places in that category."} />
                ) : (<>
                  {unsortedPlaces.length > 0 && (
                    <div style={{ marginBottom: 22 }}>
                      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", padding: "0 4px 8px" }}>
                        <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 13, fontWeight: 600, color: T.accent, letterSpacing: "0.02em", textTransform: "uppercase" }}><Inbox size={13} strokeWidth={2.4} />Unsorted</span>
                        <span style={{ fontSize: 12, fontWeight: 600, color: T.faint }}>{unsortedPlaces.length}</span>
                      </div>
                      <div style={{ borderRadius: 22, overflow: "hidden", ...glass({ border: `1px solid ${alpha(T.accent, 0.28)}` }) }}>
                        {unsortedPlaces.map((place, i) => renderPlaceRow(place, i, true))}
                      </div>
                      <p style={{ fontSize: 12, color: T.mute, padding: "8px 4px 0" }}>Tap one to name it. Say a few words or type.</p>
                    </div>
                  )}
                  {fieldGroups.map(([regionName, list]) => (
                    <div key={regionName} style={{ marginBottom: 22 }}>
                      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", padding: "0 4px 8px" }}>
                        <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 13, fontWeight: 600, color: T.mute, letterSpacing: "0.02em", textTransform: "uppercase" }}>{byFolder && regionName !== "No folder" && <Folder size={13} strokeWidth={2.4} />}{regionName}</span>
                        <span style={{ display: "inline-flex", alignItems: "center", gap: 10 }}>
                          {byFolder && regionName !== "No folder" && (
                            <button onClick={() => shareRoute(list, `${regionName}: ${list.length} ${list.length === 1 ? "place" : "places"} from my Save This Place`)} aria-label={`Share folder ${regionName}`}
                              style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 12, fontWeight: 600, color: T.accent, padding: "12px 6px", margin: "-12px -6px" }}>
                              <Share2 size={12} strokeWidth={2.4} />Share folder
                            </button>
                          )}
                          <span style={{ fontSize: 12, fontWeight: 600, color: T.faint }}>{list.length}</span>
                        </span>
                      </div>
                      <div style={{ borderRadius: 22, overflow: "hidden", ...glass() }}>
                        {list.map((place, i) => renderPlaceRow(place, i, false))}
                      </div>
                    </div>
                  ))}
                </>)}
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Floating tab bar */}
        {showTabBar && (
          <div style={{ position: "absolute", left: 0, right: 0, bottom: 0, zIndex: 20, display: "flex", justifyContent: "center", padding: "0 20px", paddingBottom: "calc(var(--sab) + 12px)", pointerEvents: "none" }}>
            <div style={{ display: "flex", alignItems: "stretch", gap: 2, padding: 5, borderRadius: 999, pointerEvents: "auto", width: "100%", maxWidth: 360, ...frosted() }}>
              {[
                { id: "home", label: "Save", icon: MapPin },
                { id: "map", label: "Map", icon: Map },
                { id: "ask", label: "Ask", icon: Sparkles },
                { id: "list", label: "Field Book", icon: BookOpen }
              ].map((tab) => {
                const active = screen === tab.id; const Icon = tab.icon;
                return (
                  <motion.button key={tab.id} onClick={() => setScreen(tab.id)} whileTap={{ scale: 0.94 }}
                    style={{ flex: 1, position: "relative", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 3, padding: "9px 0 8px", borderRadius: 999,
                      color: active ? T.text : T.mute, transition: "color 160ms ease" }}>
                    {active && <motion.div layoutId="tab-pill" style={{ position: "absolute", inset: 0, borderRadius: 999, background: "rgba(255,255,255,0.10)", border: `1px solid ${T.line}`, boxShadow: "inset 0 1px 0 rgba(255,255,255,0.12)" }} transition={{ type: "spring", stiffness: 420, damping: 36 }} />}
                    <span style={{ position: "relative", display: "flex" }}>
                      <Icon size={19} strokeWidth={active ? 2.4 : 2} color={active ? T.accent : "currentColor"} />
                      {tab.id === "list" && unsortedCount > 0 && (
                        <span aria-label={`${unsortedCount} unsorted`} style={{ position: "absolute", top: -5, right: -11, minWidth: 16, height: 16, padding: "0 4px", borderRadius: 8, background: T.accent, color: "#fff", fontSize: 10, fontWeight: 700, display: "flex", alignItems: "center", justifyContent: "center", lineHeight: 1 }}>{unsortedCount > 99 ? "99+" : unsortedCount}</span>
                      )}
                    </span>
                    <span style={{ position: "relative", fontSize: 11, fontWeight: 600, letterSpacing: "0.01em" }}>{tab.label}</span>
                  </motion.button>
                );
              })}
            </div>
          </div>
        )}

        {/* ---------------- PROFILE SHEET ---------------- */}
        <Sheet open={showProfile} onClose={() => setShowProfile(false)} z={40}>
          <div style={{ display: "flex", alignItems: "center", gap: 14, marginBottom: 18 }}>
            <div style={{ width: 56, height: 56, borderRadius: "50%", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 20, fontWeight: 700, color: "#fff", flexShrink: 0,
              background: `linear-gradient(145deg, ${T.accent}, ${T.accentDeep})`, border: `1px solid ${alpha(T.accent, 0.6)}`, boxShadow: `inset 0 1px 0 rgba(255,255,255,0.35), 0 12px 30px -12px ${alpha(T.accent, 0.7)}` }}>
              {initialsOf(currentUser.name)}
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <p style={{ fontSize: 19, fontWeight: 700, letterSpacing: "-0.02em", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{currentUser.name}</p>
              <p style={{ fontSize: 14, color: T.sub, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{currentUser.email}</p>
            </div>
            <IconBtn onClick={() => setShowProfile(false)} label="Close" style={{ alignSelf: "flex-start" }}><X size={15} strokeWidth={2.2} /></IconBtn>
          </div>
          <div style={{ borderRadius: 18, padding: 14, display: "flex", alignItems: "center", gap: 12, marginBottom: 14, ...glass() }}>
            <BookOpen size={18} strokeWidth={2.2} color={T.sub} />
            <div>
              <p style={{ fontSize: 15, fontWeight: 600 }}>{places.length} {places.length === 1 ? "place" : "places"} saved</p>
              <p style={{ fontSize: 12, color: T.mute }}>Member since {new Date(currentUser.createdAt).toLocaleDateString(undefined, { month: "short", year: "numeric" })}</p>
            </div>
          </div>
          <p style={{ fontSize: 13, fontWeight: 600, color: T.mute, textTransform: "uppercase", letterSpacing: "0.02em", margin: "4px 4px 8px" }}>Main button</p>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 4, padding: 4, borderRadius: 18, marginBottom: 6, ...glass() }}>
            {[{ id: "voice", label: "Describe it", icon: Mic }, { id: "quick", label: "Instant save", icon: Zap }].map((opt) => {
              const on = saveMode === opt.id; const Icon = opt.icon;
              return (
                <motion.button key={opt.id} whileTap={{ scale: 0.97 }} onClick={() => setSaveMode(opt.id)} aria-pressed={on}
                  style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 7, padding: "11px 8px", borderRadius: 14, fontSize: 14, fontWeight: 600,
                    color: on ? T.text : T.mute, background: on ? "rgba(255,255,255,0.12)" : "transparent", border: `1px solid ${on ? T.lineHi : "transparent"}`, transition: "background 160ms ease, color 160ms ease" }}>
                  <Icon size={15} strokeWidth={2.2} color={on ? T.accent : "currentColor"} />{opt.label}
                </motion.button>
              );
            })}
          </div>
          <p style={{ fontSize: 12, color: T.mute, lineHeight: 1.5, margin: "0 4px 14px" }}>
            {saveMode === "quick" ? "One tap pins the spot and files it under Unsorted to name later." : "Tap, say a few words, and it's named for you."}
          </p>
          <p style={{ fontSize: 13, fontWeight: 600, color: T.mute, textTransform: "uppercase", letterSpacing: "0.02em", margin: "4px 4px 8px" }}>After each save</p>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 4, padding: 4, borderRadius: 18, marginBottom: 6, ...glass() }}>
            {[{ id: "none", label: "Just save" }, { id: "details", label: "Ask for details" }].map((opt) => {
              const on = afterSave === opt.id;
              return (
                <motion.button key={opt.id} whileTap={{ scale: 0.97 }} onClick={() => setAfterSave(opt.id)} aria-pressed={on}
                  style={{ padding: "11px 8px", borderRadius: 14, fontSize: 14, fontWeight: 600, color: on ? T.text : T.mute, background: on ? "rgba(255,255,255,0.12)" : "transparent", border: `1px solid ${on ? T.lineHi : "transparent"}`, transition: "background 160ms ease, color 160ms ease" }}>
                  {opt.label}
                </motion.button>
              );
            })}
          </div>
          <p style={{ fontSize: 12, color: T.mute, lineHeight: 1.5, margin: "0 4px 14px" }}>
            {afterSave === "details" ? "After saving, the place opens so you can add a name, folder, notes, or photo." : "Saves and gets out of your way. Add details later if you want."}
          </p>
          <motion.button whileTap={{ scale: 0.985 }} onClick={openHandsFree}
            style={{ width: "100%", textAlign: "left", borderRadius: 18, padding: 14, display: "flex", alignItems: "center", gap: 12, marginBottom: 14, ...glass() }}>
            <Mic size={18} strokeWidth={2.2} color={T.accent} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <p style={{ fontSize: 15, fontWeight: 600 }}>Hands-free saving</p>
              <p style={{ fontSize: 12, color: T.mute }}>"Hey Siri, save this place." Works while driving.</p>
            </div>
            <ChevronRight size={16} color={T.faint} />
          </motion.button>
          {pendingCount > 0 && (
            <p style={{ fontSize: 12, color: T.accent, textAlign: "center", marginBottom: 12, lineHeight: 1.5 }}>
              {pendingCount} {pendingCount === 1 ? "place is" : "places are"} still on this phone waiting to upload. Signing out keeps them here until you sign back in.
            </p>
          )}
          <Btn variant="danger" onClick={doSignOut} icon={LogOut}>Sign out</Btn>
          <Btn variant="ghost" onClick={() => { setShowProfile(false); setAuthForm({ ...blankAuth, mode: "reset" }); setRecoveryMode(true); }} style={{ marginTop: 8 }}>Change password</Btn>
          {deleteStep ? (
            <div style={{ borderRadius: 18, padding: "14px 14px 12px", marginTop: 8, ...glass() }}>
              <p style={{ fontSize: 15, fontWeight: 600, marginBottom: 4 }}>Delete your account?</p>
              <p style={{ fontSize: 13, color: T.sub, lineHeight: 1.5, marginBottom: 12 }}>
                This permanently removes your account and all {places.length} saved {places.length === 1 ? "place" : "places"}, photos included. It can't be undone.
              </p>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                <Btn variant="glass" onClick={() => setDeleteStep(null)} disabled={deleteStep === "busy"}>Keep it</Btn>
                <Btn variant="danger" onClick={doDeleteAccount} disabled={deleteStep === "busy"}>{deleteStep === "busy" ? "Deleting…" : "Yes, delete"}</Btn>
              </div>
            </div>
          ) : (
            <Btn variant="ghost" onClick={() => setDeleteStep("ask")} style={{ marginTop: 2, color: T.danger }}>Delete account</Btn>
          )}
          <p style={{ fontSize: 12, color: T.mute, textAlign: "center", marginTop: 14, lineHeight: 1.5 }}>Your places sync to every device you sign in on.</p>
        </Sheet>

        {/* ---------------- DETAIL SHEET ---------------- */}
        <Sheet open={!!selectedPlace} onClose={() => setSelectedPlace(null)} z={20} maxH="90%">
          {selectedPlace && (() => {
            const p = selectedPlace, catKey = getCategoryKey(p), cat = CATEGORIES[catKey], sub = getSubtypeMeta(catKey, p.subtype);
            const dist = userLocation ? formatDistance(haversineMiles(userLocation.lat, userLocation.lng, p.lat, p.lng)) : null;
            return (<>
              {(p.photo || p.thumb || p.hasPhoto) && (
                <div style={{ borderRadius: 20, overflow: "hidden", marginBottom: 16, border: `1px solid ${T.line}`, height: 210, position: "relative", background: alpha(cat.tint, 0.12) }}>
                  {(p.photo || p.thumb) && <img src={p.photo || p.thumb} alt={p.name} style={{ width: "100%", height: "100%", objectFit: "cover", display: "block", filter: p.photo ? "none" : "blur(14px)", transform: p.photo ? "none" : "scale(1.15)" }} />}
                  {!p.photo && photoLoading && <div style={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center" }}><Spinner /></div>}
                </div>
              )}
              <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12, marginBottom: 10 }}>
                <h3 style={{ fontSize: 24, fontWeight: 700, letterSpacing: "-0.03em", lineHeight: 1.15, margin: 0 }}>{p.name}</h3>
                <div style={{ display: "flex", gap: 6, flexShrink: 0 }}>
                  <IconBtn onClick={() => openEdit(p)} label="Edit"><Pencil size={14} strokeWidth={2.2} /></IconBtn>
                  <IconBtn onClick={() => setSelectedPlace(null)} label="Close"><X size={15} strokeWidth={2.2} /></IconBtn>
                </div>
              </div>
              {p.notes && <p style={{ fontSize: 15, lineHeight: 1.5, color: T.sub, marginBottom: 14 }}>{p.notes}</p>}
              {p.pending && (
                <div style={{ borderRadius: 16, padding: "10px 14px", marginBottom: 14, display: "flex", alignItems: "center", gap: 10, fontSize: 13, lineHeight: 1.4, color: p.syncError ? T.danger : T.text, background: p.syncError ? T.dangerSoft : T.accentSoft, border: `1px solid ${alpha(p.syncError ? T.danger : T.accent, 0.28)}` }}>
                  <CloudOff size={15} strokeWidth={2.2} style={{ flexShrink: 0 }} />
                  <span>{p.syncError ? `Saved on your phone, but the upload was refused: ${p.syncError}` : "Saved on your phone. It uploads by itself when you have signal."}</span>
                </div>
              )}
              {p.unsorted && <Btn variant="dark" onClick={() => openEdit(p)} icon={Pencil} style={{ marginBottom: 14 }}>Name this place</Btn>}
              <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", marginBottom: 14 }}>
                <Pill tint={cat.tint} style={{ fontSize: 12, padding: "5px 10px" }}><span>{cat.emoji}</span>{cat.label}</Pill>
                {sub && <Pill tint={cat.tint} style={{ fontSize: 12, padding: "5px 10px" }}><span>{sub.emoji}</span>{sub.label}</Pill>}
                {p.folder && <Pill style={{ fontSize: 12, padding: "5px 10px" }}><Folder size={12} strokeWidth={2.2} />{p.folder}</Pill>}
                {p.region && <span style={{ fontSize: 13, fontWeight: 500, color: T.sub, marginLeft: 4 }}>{p.region}</span>}
              </div>
              <div style={{ margin: "0 2px 16px", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, fontSize: 14, color: T.sub }}>
                <span>{dist && <b style={{ color: T.text, fontWeight: 600 }}>{dist} away · </b>}Saved {timeAgo(p.createdAt)}</span>
                <button onClick={async () => showToast((await copyText(`${p.lat.toFixed(5)}, ${p.lng.toFixed(5)}`)) ? "Coordinates copied" : "Couldn't copy")} aria-label="Copy coordinates"
                  style={{ fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", fontSize: 11, color: T.mute, flexShrink: 0, padding: "16px 0", margin: "-10px 0" }}>{p.accuracy ? `±${Math.round(p.accuracy)} m · ` : ""}{p.lat.toFixed(5)}, {p.lng.toFixed(5)}</button>
              </div>
              <Btn variant="primary" size="lg" onClick={() => sharePlace(p)} icon={Share2} style={{ marginBottom: 8 }}>Share</Btn>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginBottom: 8 }}>
                <Btn variant="dark" onClick={() => openAppleMaps(p)} icon={Navigation}>Apple Maps</Btn>
                <Btn variant="glass" onClick={() => openGoogleMaps(p)} icon={Map}>Google Maps</Btn>
              </div>
              {screen !== "map" && (
                <Btn variant="glass" onClick={() => { setSelectedPlace(null); setMapFilter("all"); setScreen("map"); setTimeout(() => mapRef.current?.flyTo(p.lat, p.lng, 15), 450); }} icon={MapPin} style={{ marginBottom: 8 }}>Show on my map</Btn>
              )}
              {confirmDelete ? (
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                  <Btn variant="danger" onClick={() => removePlace(p.id)} icon={Trash2}>Yes, remove</Btn>
                  <Btn variant="glass" onClick={() => setConfirmDelete(false)}>Keep it</Btn>
                </div>
              ) : (
                <Btn variant="ghost" onClick={() => setConfirmDelete(true)} icon={Trash2} style={{ color: T.danger }}>Remove entry</Btn>
              )}
            </>);
          })()}
        </Sheet>

        {/* ---------------- EDIT SHEET ---------------- */}
        <Sheet open={!!editingPlace} onClose={cancelEdit} z={40} maxH="92%">
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 16 }}>
            <button onClick={cancelEdit} style={{ fontSize: 16, fontWeight: 500, color: T.sub }}>Cancel</button>
            <p style={{ fontSize: 15, fontWeight: 600 }}>{editingPlace?.unsorted ? "Name this place" : "Edit"}</p>
            <button onClick={saveEdit} disabled={!editForm.name.trim() || editBusy} style={{ fontSize: 16, fontWeight: 700, color: T.accent, opacity: editForm.name.trim() && !editBusy ? 1 : 0.4 }}>{editBusy ? "Saving…" : "Save"}</button>
          </div>
          {editPhoto && (
            <div style={{ position: "relative", borderRadius: 18, overflow: "hidden", marginBottom: 10, border: `1px solid ${T.line}` }}>
              <img src={editPhoto} alt="" style={{ width: "100%", height: 170, objectFit: "cover", display: "block" }} />
              <div style={{ position: "absolute", top: 10, right: 10, display: "flex", gap: 6 }}>
                <IconBtn onClick={() => editFileInputRef.current?.click()} label="Replace photo" size={32} style={{ ...frosted(), color: "#fff" }}><Camera size={14} strokeWidth={2.2} /></IconBtn>
                <IconBtn onClick={() => { setEditPhoto(null); setEditPhotoChanged(true); }} label="Remove photo" size={32} style={{ ...frosted(), color: "#fff" }}><X size={14} strokeWidth={2.2} /></IconBtn>
              </div>
            </div>
          )}
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <Btn variant={editListening ? "primary" : "glass"} onClick={editListening ? stopEditDictation : startEditDictation} disabled={editThinking} icon={Mic}>
              {editThinking ? "Naming it…" : editListening ? "Listening. Tap when done" : "Say what this place is"}
            </Btn>
            <input className="field" type="text" value={editForm.name} onChange={(e) => setEditForm((f) => ({ ...f, name: e.target.value }))} placeholder="Place name" style={{ fontSize: 17, fontWeight: 500 }} />
            <textarea className="field" value={editForm.notes} onChange={(e) => setEditForm((f) => ({ ...f, notes: e.target.value }))} placeholder="Notes (optional)" rows={3} />
            {!editPhoto && <Btn variant="glass" onClick={() => editFileInputRef.current?.click()} icon={Camera}>Add a photo</Btn>}
          </div>
          <p style={{ fontSize: 13, fontWeight: 600, color: T.mute, textTransform: "uppercase", letterSpacing: "0.02em", margin: "18px 0 10px" }}>Folder</p>
          <FolderPicker folders={folders} value={editForm.folder} onChange={(folder) => setEditForm((f) => ({ ...f, folder }))} />
          <p style={{ fontSize: 13, fontWeight: 600, color: T.mute, textTransform: "uppercase", letterSpacing: "0.02em", margin: "18px 0 10px" }}>Category</p>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            {CATEGORY_ORDER.map((key) => {
              const cat = CATEGORIES[key];
              const isActive = (editForm.categoryOverride || autoCategoryFor(editingPlace, editForm.name, editForm.notes)) === key;
              return (
                <Pill key={key} tint={cat.tint} active={isActive} onClick={() => setEditForm((f) => ({ ...f, categoryOverride: f.categoryOverride === key ? null : key }))}>
                  <span>{cat.emoji}</span>{cat.label}
                </Pill>
              );
            })}
          </div>
          {editForm.categoryOverride && (
            <button onClick={() => setEditForm((f) => ({ ...f, categoryOverride: null }))} style={{ fontSize: 13, fontWeight: 600, color: T.accent, marginTop: 12 }}>Reset to automatic</button>
          )}
          <Btn variant="primary" size="lg" onClick={saveEdit} disabled={!editForm.name.trim() || editBusy} style={{ marginTop: 20 }}>{editBusy ? "Saving…" : "Save changes"}</Btn>
        </Sheet>

        {/* ---------------- PLACES STACKED ON ONE MAP SPOT ---------------- */}
        <Sheet open={!!groupPick} onClose={() => setGroupPick(null)} z={16}>
          {groupPick && (() => {
            const here = groupPick.map((id) => places.find((x) => x.id === id)).filter(Boolean);
            return (<>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 12 }}>
                <p style={{ fontSize: 19, fontWeight: 700, letterSpacing: "-0.02em" }}>{here.length} places here</p>
                <IconBtn onClick={() => setGroupPick(null)} label="Close"><X size={15} strokeWidth={2.2} /></IconBtn>
              </div>
              <div onClick={() => setGroupPick(null)} style={{ borderRadius: 20, overflow: "hidden", ...glass() }}>
                {here.map((pl, i) => renderPlaceRow(pl, i, !!pl.unsorted))}
              </div>
            </>);
          })()}
        </Sheet>

        {/* ---------------- MORE WAYS TO ADD ---------------- */}
        <Sheet open={addOpen} onClose={() => setAddOpen(false)} z={30} maxH="92%">
          <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12, marginBottom: 14 }}>
            <h3 style={{ fontSize: 24, fontWeight: 700, letterSpacing: "-0.03em", margin: 0 }}>
              {addMode === "link" ? "Paste a map link" : addMode === "search" ? "Search for a place" : "Add a place"}
            </h3>
            <IconBtn onClick={() => (addMode === "menu" ? setAddOpen(false) : (setAddMode("menu"), setAddError(""), setAddText(""), setSearchResults(null)))} label={addMode === "menu" ? "Close" : "Back"}><X size={15} strokeWidth={2.2} /></IconBtn>
          </div>

          {addMode === "menu" && (
            <div style={{ borderRadius: 22, overflow: "hidden", ...glass() }}>
              {[
                { icon: ImageIcon, title: "From a photo", sub: "Uses where and when the photo was taken", go: () => addPhotoInputRef.current?.click() },
                { icon: Link2, title: "Paste a map link", sub: "From Apple Maps or Google Maps", go: () => { setAddMode("link"); setAddText(""); setAddError(""); } },
                { icon: Search, title: "Search a place or address", sub: "Find it by name", go: () => { setAddMode("search"); setAddText(""); setAddError(""); setSearchResults(null); } },
                { icon: MapPin, title: "Drop a pin on the map", sub: "Pick the exact spot yourself", go: startPinDrop },
              ].map((row, i) => (
                <motion.button key={row.title} whileTap={{ scale: 0.99 }} onClick={row.go}
                  style={{ width: "100%", textAlign: "left", display: "flex", alignItems: "center", gap: 14, padding: "14px 14px", borderTop: i === 0 ? "none" : `1px solid ${T.line}` }}>
                  <span style={{ width: 40, height: 40, borderRadius: 12, flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center", background: T.accentSoft, border: `1px solid ${alpha(T.accent, 0.28)}` }}><row.icon size={18} strokeWidth={2.1} color={T.accent} /></span>
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <span style={{ display: "block", fontSize: 16, fontWeight: 600, letterSpacing: "-0.01em" }}>{row.title}</span>
                    <span style={{ display: "block", fontSize: 13, color: T.sub, marginTop: 1 }}>{row.sub}</span>
                  </span>
                  <ChevronRight size={16} color={T.faint} />
                </motion.button>
              ))}
            </div>
          )}

          {addMode === "link" && (<>
            <p style={{ fontSize: 14, color: T.sub, lineHeight: 1.5, marginBottom: 12 }}>In Maps, open the place, tap Share, then Copy. Paste it here. Plain coordinates work too.</p>
            <textarea className="field" rows={3} value={addText} onChange={(e) => { setAddText(e.target.value); setAddError(""); }} placeholder="https://maps.apple.com/…" aria-label="Map link" autoCapitalize="none" autoCorrect="off" spellCheck={false} />
            {addError && <p style={{ marginTop: 10, fontSize: 14, color: T.danger, lineHeight: 1.45 }}>{addError}</p>}
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1.6fr", gap: 8, marginTop: 12 }}>
              <Btn variant="glass" onClick={pasteFromClipboard} icon={Copy}>Paste</Btn>
              <Btn variant="primary" onClick={submitLink} disabled={!addText.trim() || addBusy}>{addBusy ? "Looking…" : "Find it"}</Btn>
            </div>
          </>)}

          {addMode === "search" && (<>
            <div style={{ display: "flex", gap: 8 }}>
              <input className="field" type="search" value={addText} onChange={(e) => { setAddText(e.target.value); setAddError(""); }} onKeyDown={(e) => { if (e.key === "Enter") submitSearch(); }} placeholder="Griffith Observatory, or an address" aria-label="Place or address" autoFocus enterKeyHint="search" />
              <motion.button whileTap={{ scale: 0.94 }} onClick={submitSearch} disabled={addText.trim().length < 2 || addBusy} aria-label="Search"
                style={{ width: 52, borderRadius: 16, flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center", color: "#fff", background: `linear-gradient(180deg, ${T.accent}, ${T.accentDeep})`, opacity: addText.trim().length < 2 || addBusy ? 0.45 : 1 }}>
                {addBusy ? <Spinner size={18} color="#fff" /> : <Search size={18} strokeWidth={2.4} />}
              </motion.button>
            </div>
            {addError && <p style={{ marginTop: 10, fontSize: 14, color: searchResults && !searchResults.length ? T.sub : T.danger, lineHeight: 1.45 }}>{addError}</p>}
            {searchResults && searchResults.length > 0 && (
              <div style={{ borderRadius: 20, overflow: "hidden", marginTop: 12, ...glass() }}>
                {searchResults.map((r, i) => (
                  <motion.button key={`${r.lat},${r.lng},${i}`} whileTap={{ scale: 0.99 }} onClick={() => startDraft({ lat: r.lat, lng: r.lng, name: r.name, address: r.detail || "", source: "search" })}
                    style={{ width: "100%", textAlign: "left", display: "flex", alignItems: "center", gap: 12, padding: "12px 14px", borderTop: i === 0 ? "none" : `1px solid ${T.line}` }}>
                    <MapPin size={17} strokeWidth={2.1} color={T.accent} style={{ flexShrink: 0 }} />
                    <span style={{ flex: 1, minWidth: 0 }}>
                      <span style={{ display: "block", fontSize: 15, fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{r.name}</span>
                      {r.detail && <span style={{ display: "block", fontSize: 13, color: T.sub, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{r.detail}</span>}
                    </span>
                  </motion.button>
                ))}
              </div>
            )}
          </>)}
        </Sheet>

        {/* ---------------- PHOTO WITH NO LOCATION ---------------- */}
        <Sheet open={!!photoAsk} onClose={() => setPhotoAsk(null)} z={40}>
          {photoAsk && (<>
            <div style={{ borderRadius: 18, overflow: "hidden", marginBottom: 14, border: `1px solid ${T.line}` }}>
              <img src={photoAsk.photo} alt="" style={{ width: "100%", height: 150, objectFit: "cover", display: "block" }} />
            </div>
            <h3 style={{ fontSize: 22, fontWeight: 700, letterSpacing: "-0.03em", margin: "0 0 6px" }}>This photo has no location</h3>
            <p style={{ fontSize: 14, color: T.sub, lineHeight: 1.5, marginBottom: 16 }}>
              Some photos don't carry where they were taken (screenshots, photos sent in messages, or ones shared with location turned off). Where should this one go?
            </p>
            <Btn variant="primary" size="lg" onClick={usePhotoHere} icon={LocateFixed} style={{ marginBottom: 8 }}>Use where I am now</Btn>
            <Btn variant="glass" onClick={usePhotoOnMap} icon={MapPin} style={{ marginBottom: 8 }}>Pick the spot on the map</Btn>
            <Btn variant="ghost" onClick={() => setPhotoAsk(null)}>Cancel</Btn>
          </>)}
        </Sheet>

        {/* ---------------- NEW PLACE (from link, search, photo, or pin) ---------------- */}
        <Sheet open={!!draft} onClose={() => setDraft(null)} z={40} maxH="92%">
          {draft && (<>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 16 }}>
              <button onClick={() => setDraft(null)} style={{ fontSize: 16, fontWeight: 500, color: T.sub }}>Cancel</button>
              <p style={{ fontSize: 15, fontWeight: 600 }}>New place</p>
              <button onClick={() => saveDraft(true)} disabled={!draftForm.name.trim()} style={{ fontSize: 16, fontWeight: 700, color: T.accent, opacity: draftForm.name.trim() ? 1 : 0.4 }}>Save</button>
            </div>
            {draft.photo && (
              <div style={{ borderRadius: 18, overflow: "hidden", marginBottom: 10, border: `1px solid ${T.line}` }}>
                <img src={draft.photo} alt="" style={{ width: "100%", height: 170, objectFit: "cover", display: "block" }} />
              </div>
            )}
            <div style={{ height: 120, borderRadius: 18, overflow: "hidden", marginBottom: 10, border: `1px solid ${T.line}`, position: "relative" }}>
              <MiniMap lat={draft.lat} lng={draft.lng} />
            </div>
            <div style={{ borderRadius: 16, padding: "10px 14px", marginBottom: 10, display: "flex", alignItems: "center", gap: 10, ...glass() }}>
              <MapPin size={16} strokeWidth={2.1} color={T.accent} style={{ flexShrink: 0 }} />
              <div style={{ minWidth: 0 }}>
                {draft.address
                  ? <p style={{ fontSize: 14, color: T.text, lineHeight: 1.35 }}>{draft.address}</p>
                  : <p style={{ fontSize: 13, fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", color: T.text }}>{draft.lat.toFixed(5)}, {draft.lng.toFixed(5)}</p>}
                <p style={{ fontSize: 12, color: T.mute }}>
                  {draft.fromPhoto ? `From the photo${draft.createdAt ? `, taken ${new Date(draft.createdAt).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}` : ""}`
                    : draft.source === "link" ? "From your link" : draft.source === "search" ? (draft.address ? `From search · ${draft.lat.toFixed(5)}, ${draft.lng.toFixed(5)}` : "From search") : draft.source === "pin" ? "Where you dropped the pin" : "Where you are now"}
                </p>
              </div>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <input className="field" type="text" value={draftForm.name} onChange={(e) => setDraftForm((f) => ({ ...f, name: e.target.value }))} placeholder="Place name" aria-label="Place name" style={{ fontSize: 17, fontWeight: 500 }} />
              <input className="field" type="text" value={draftForm.notes} onChange={(e) => setDraftForm((f) => ({ ...f, notes: e.target.value }))} placeholder="Notes (optional)" aria-label="Notes" />
            </div>
            <p style={{ fontSize: 13, fontWeight: 600, color: T.mute, textTransform: "uppercase", letterSpacing: "0.02em", margin: "18px 0 10px" }}>Folder</p>
            <FolderPicker folders={folders} value={draftForm.folder} onChange={(folder) => setDraftForm((f) => ({ ...f, folder }))} />
            <div style={{ marginTop: 18, display: "flex", flexDirection: "column", gap: 8 }}>
              <Btn variant="primary" size="lg" onClick={() => saveDraft(true)} disabled={!draftForm.name.trim()}>Save place</Btn>
              <Btn variant="ghost" onClick={() => saveDraft(false)}>Save without a name</Btn>
            </div>
          </>)}
        </Sheet>

        {/* ---------------- HANDS-FREE SHEET ---------------- */}
        <Sheet open={handsFreeOpen} onClose={() => setHandsFreeOpen(false)} z={40} maxH="92%">
          <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12, marginBottom: 8 }}>
            <h3 style={{ fontSize: 24, fontWeight: 700, letterSpacing: "-0.03em", margin: 0 }}>Hands-free saving</h3>
            <IconBtn onClick={() => setHandsFreeOpen(false)} label="Close"><X size={15} strokeWidth={2.2} /></IconBtn>
          </div>
          <p style={{ fontSize: 15, color: T.sub, lineHeight: 1.5, marginBottom: 18 }}>
            Say "Hey Siri, save this place" and your spot is saved without touching the phone. It also works from CarPlay, the Action Button, or a tap on the back of your iPhone.
          </p>

          {handsFree.loading && <div style={{ display: "flex", justifyContent: "center", padding: "28px 0" }}><Spinner /></div>}

          {!handsFree.loading && handsFree.setupNeeded && (
            <div style={{ borderRadius: 16, padding: "12px 14px", fontSize: 14, lineHeight: 1.45, color: T.text, background: T.accentSoft, border: `1px solid ${alpha(T.accent, 0.28)}` }}>
              Hands-free saving isn't switched on for this app yet. It needs a one-time update on the server.
            </div>
          )}
          {!handsFree.loading && handsFree.error && (
            <div style={{ borderRadius: 16, padding: "12px 14px", marginBottom: 12, fontSize: 14, lineHeight: 1.45, color: T.danger, background: T.dangerSoft, border: `1px solid ${alpha(T.danger, 0.25)}` }}>{handsFree.error}</div>
          )}

          {!handsFree.loading && !handsFree.setupNeeded && !handsFree.key && (<>
            {handsFree.exists && (
              <p style={{ fontSize: 14, color: T.sub, lineHeight: 1.5, marginBottom: 12 }}>
                Hands-free is on for your account, but its key isn't on this phone. Making a new key sets this phone up. A shortcut made with the old key will stop working.
              </p>
            )}
            <Btn variant="primary" size="lg" onClick={makeHandsFreeKey} disabled={handsFree.busy || !!handsFree.error && !online}>{handsFree.busy ? "One moment…" : handsFree.exists ? "Make a new key" : "Turn it on"}</Btn>
            {handsFree.exists && (hfConfirm ? hfConfirmBox : <Btn variant="ghost" onClick={() => setHfConfirm("off")} disabled={handsFree.busy} style={{ marginTop: 8, color: T.danger }}>Turn off hands-free</Btn>)}
          </>)}

          {!handsFree.loading && !handsFree.setupNeeded && handsFree.key && (<>
            <div style={{ borderRadius: 16, padding: "10px 10px 10px 14px", marginBottom: 8, display: "flex", alignItems: "center", gap: 10, ...glass() }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <p style={{ fontSize: 11, fontWeight: 600, color: T.mute, textTransform: "uppercase", letterSpacing: "0.04em" }}>Your key</p>
                <p style={{ fontSize: 13, fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", color: T.text, marginTop: 2, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{`${handsFree.key.slice(0, 6)}••••••••${handsFree.key.slice(-4)}`}</p>
              </div>
              <Pill onClick={async () => showToast((await copyText(handsFree.key)) ? "Your key copied" : "Couldn't copy")}><Copy size={13} strokeWidth={2.2} />Copy key</Pill>
            </div>
            <p style={{ fontSize: 12, color: T.mute, lineHeight: 1.5, margin: "0 4px 14px" }}>Treat the key like a password. Anyone who has it can add places to your account.</p>

            <a href={`shortcuts://import-shortcut?url=${encodeURIComponent((typeof window !== "undefined" ? window.location.origin : "") + "/save-this-place.shortcut")}&name=${encodeURIComponent("Save this place")}`}
              style={{ width: "100%", padding: "16px 20px", borderRadius: 18, fontSize: 17, fontWeight: 600, display: "flex", alignItems: "center", justifyContent: "center", gap: 8, letterSpacing: "-0.01em", textDecoration: "none", color: "#FFFFFF", background: `linear-gradient(180deg, ${T.accent} 0%, ${T.accentDeep} 100%)`, border: `1px solid ${alpha(T.accent, 0.6)}`, boxShadow: `inset 0 1px 0 rgba(255,255,255,0.35), 0 12px 30px -10px ${alpha(T.accent, 0.6)}`, marginBottom: 10 }}>
              <Mic size={18} strokeWidth={2.2} />Add to Siri
            </a>
            <ol style={{ margin: "0 0 12px", padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 10 }}>
              {[
                <>Tap <b>Copy key</b> above.</>,
                <>Tap <b>Add to Siri</b>, then <b>Add Shortcut</b> in the Shortcuts app.</>,
                <>When Shortcuts asks <b>"Paste your key"</b>, paste it and tap <b>Done</b>.</>,
              ].map((step, i) => (
                <li key={i} style={{ display: "flex", gap: 12, alignItems: "flex-start" }}>
                  <span style={{ width: 24, height: 24, borderRadius: 12, flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 12, fontWeight: 700, color: T.accent, background: T.accentSoft, border: `1px solid ${alpha(T.accent, 0.28)}` }}>{i + 1}</span>
                  <span style={{ fontSize: 14, lineHeight: 1.5, color: T.sub }}>{step}</span>
                </li>
              ))}
            </ol>
            <p style={{ fontSize: 13, color: T.sub, lineHeight: 1.5, margin: "0 4px 12px" }}>
              Then say <b style={{ color: T.text }}>"Hey Siri, save this place."</b> Siri pins where you are, asks what it is, and names it from what you say.
            </p>
            <a href={`shortcuts://import-shortcut?url=${encodeURIComponent((typeof window !== "undefined" ? window.location.origin : "") + "/pin-this-place.shortcut")}&name=${encodeURIComponent("Pin this place")}`}
              style={{ width: "100%", padding: "13px 16px", borderRadius: 16, fontSize: 15, fontWeight: 600, display: "flex", alignItems: "center", justifyContent: "center", gap: 8, textDecoration: "none", color: T.text, marginBottom: 6, ...glass() }}>
              <Zap size={16} strokeWidth={2.2} />Also add a silent one
            </a>
            <p style={{ fontSize: 12, color: T.mute, lineHeight: 1.5, margin: "0 4px 14px" }}>
              <b style={{ color: T.sub }}>"Hey Siri, pin this place"</b> saves the spot with no questions. It lands in Unsorted to name later.
            </p>
            <button onClick={() => setHfManual((v) => !v)} aria-expanded={hfManual} style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13, fontWeight: 600, color: T.sub, margin: "0 4px 12px" }}>
              {hfManual ? <ChevronDown size={14} strokeWidth={2.4} /> : <ChevronRight size={14} strokeWidth={2.4} />}Set it up by hand instead
            </button>
            {hfManual && (
              <div style={{ borderRadius: 16, padding: "10px 10px 10px 14px", marginBottom: 12, display: "flex", alignItems: "center", gap: 10, ...glass() }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <p style={{ fontSize: 11, fontWeight: 600, color: T.mute, textTransform: "uppercase", letterSpacing: "0.04em" }}>Address</p>
                  <p style={{ fontSize: 12, fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", color: T.text, marginTop: 2, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{handsFreeUrl}</p>
                </div>
                <Pill onClick={async () => showToast((await copyText(handsFreeUrl)) ? "Address copied" : "Couldn't copy")}><Copy size={13} strokeWidth={2.2} />Copy</Pill>
              </div>
            )}
            {hfManual && <ol style={{ margin: "0 0 14px", padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 10 }}>
              {[
                <>Open the <b>Shortcuts</b> app, tap <b>+</b>, and name the shortcut <b>Save this place</b>.</>,
                <>Add the action <b>Get Current Location</b>.</>,
                <>Add the action <b>Get Contents of URL</b> and paste the <b>Address</b> from above.</>,
                <>Tap the arrow on that action. Set <b>Method</b> to <b>POST</b> and <b>Request Body</b> to <b>JSON</b>.</>,
                <>Add three <b>Text</b> fields named <Mono>key</Mono> (paste your key), <Mono>lat</Mono> (choose Current Location, then Latitude), and <Mono>lng</Mono> (choose Current Location, then Longitude).</>,
                <>Add the action <b>Speak Text</b> so Siri tells you what was saved.</>,
              ].map((step, i) => (
                <li key={i} style={{ display: "flex", gap: 12, alignItems: "flex-start" }}>
                  <span style={{ width: 24, height: 24, borderRadius: 12, flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 12, fontWeight: 700, color: T.accent, background: T.accentSoft, border: `1px solid ${alpha(T.accent, 0.28)}` }}>{i + 1}</span>
                  <span style={{ fontSize: 14, lineHeight: 1.5, color: T.sub }}>{step}</span>
                </li>
              ))}
            </ol>}
            {hfConfirm ? hfConfirmBox : (
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                <Btn variant="glass" onClick={() => setHfConfirm("new")} disabled={handsFree.busy}>New key</Btn>
                <Btn variant="danger" onClick={() => setHfConfirm("off")} disabled={handsFree.busy}>Turn off</Btn>
              </div>
            )}
          </>)}
        </Sheet>

        {/* ---------------- SHARE APP SHEET ---------------- */}
        <Sheet open={shareAppOpen} onClose={() => setShareAppOpen(false)} z={40}>
          <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12, marginBottom: 8 }}>
            <h3 style={{ fontSize: 24, fontWeight: 700, letterSpacing: "-0.03em", margin: 0 }}>Share the app</h3>
            <IconBtn onClick={() => setShareAppOpen(false)} label="Close"><X size={15} strokeWidth={2.2} /></IconBtn>
          </div>
          <p style={{ fontSize: 15, color: T.sub, lineHeight: 1.5, marginBottom: 20 }}>Send it to a friend so they can save their own spots. Everyone gets their own account.</p>
          <Btn variant="primary" size="lg" onClick={shareApp} icon={Send} style={{ marginBottom: 8 }}>Share</Btn>
          <Btn variant="glass" onClick={async () => { showToast((await copyText(window.location.origin)) ? "Link copied" : "Couldn't copy"); setShareAppOpen(false); }} icon={Copy}>Copy link</Btn>
        </Sheet>

        {/* Toast */}
        <AnimatePresence>
          {toast && (
            <div style={{ position: "absolute", left: 16, right: 16, bottom: screen === "map" ? "calc(var(--sab) + 158px)" : "calc(var(--sab) + 96px)", zIndex: 60, display: "flex", justifyContent: "center", pointerEvents: "none" }}>
              <motion.div role="status" initial={{ opacity: 0, y: 16, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 10, scale: 0.98 }} transition={{ duration: 0.18 }}
                style={{ maxWidth: "100%", padding: "11px 18px", borderRadius: 22, display: "flex", alignItems: "center", gap: 8, fontSize: 14, fontWeight: 600, lineHeight: 1.35, ...frosted() }}>
                {/^(Couldn't|No signal|Microphone|Map isn't|Voice isn't|Nothing to paste|Location access is off|Can't reach|You're offline\. Connect)/.test(toast)
                  ? <AlertCircle size={15} strokeWidth={2.4} color={T.danger} style={{ flexShrink: 0 }} />
                  : <Check size={14} strokeWidth={2.6} color={T.ok} style={{ flexShrink: 0 }} />}
                <span>{toast}</span>
              </motion.div>
            </div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}

/* ============================================================
   COMPOSED VISUAL PIECES
   ============================================================ */

// Soft ambient light behind the whole app. Very low contrast, never loud.
function Backdrop() {
  return (
    <div aria-hidden style={{ position: "absolute", inset: 0, zIndex: 0, pointerEvents: "none", overflow: "hidden" }}>
      <div style={{ position: "absolute", top: "-20%", left: "-30%", width: "90%", height: "55%", borderRadius: "50%", background: `radial-gradient(circle, ${alpha(T.accent, 0.16)} 0%, transparent 65%)`, filter: "blur(40px)" }} />
      <div style={{ position: "absolute", bottom: "-15%", right: "-30%", width: "90%", height: "55%", borderRadius: "50%", background: "radial-gradient(circle, rgba(90,140,255,0.11) 0%, transparent 65%)", filter: "blur(44px)" }} />
      <div style={{ position: "absolute", inset: 0, background: "linear-gradient(180deg, rgba(255,255,255,0.025) 0%, transparent 30%)" }} />
    </div>
  );
}

function LogoMark({ size = 28 }) {
  return (
    <div style={{ width: size, height: size, borderRadius: "50%", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0,
      background: `radial-gradient(circle at 40% 30%, ${alpha(T.accent, 0.55)}, ${alpha(T.accent, 0.12)} 70%)`, border: `1px solid ${alpha(T.accent, 0.45)}`, boxShadow: "inset 0 1px 0 rgba(255,255,255,0.35)" }}>
      <MapPin size={size * 0.52} strokeWidth={2.4} color="#fff" fill={alpha("#FFFFFF", 0.9)} />
    </div>
  );
}

// The main button. A frosted glass sphere with a warm core, a specular edge, and quiet concentric halos.
function SaveOrb({ onClick }) {
  const D = 220;
  return (
    <div style={{ position: "relative", width: D, height: D, display: "flex", alignItems: "center", justifyContent: "center" }}>
      <div aria-hidden style={{ position: "absolute", inset: -46, borderRadius: "50%", border: `1px solid ${alpha("#FFFFFF", 0.05)}` }} />
      <div aria-hidden style={{ position: "absolute", inset: -24, borderRadius: "50%", border: `1px solid ${alpha("#FFFFFF", 0.08)}` }} />
      <div aria-hidden style={{ position: "absolute", inset: 18, borderRadius: "50%", background: `radial-gradient(circle, ${alpha(T.accent, 0.55)} 0%, transparent 70%)`, filter: "blur(28px)", animation: "stp-breathe 4s ease-in-out infinite" }} />
      <motion.button onClick={onClick} whileTap={{ scale: 0.94 }} transition={{ type: "spring", stiffness: 500, damping: 30 }} aria-label="Save this place"
        style={{ position: "relative", width: D, height: D, borderRadius: "50%", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", color: "#fff", overflow: "hidden",
          background: `radial-gradient(circle at 50% 42%, ${alpha(T.accent, 0.30)} 0%, ${alpha(T.accent, 0.08)} 48%, rgba(255,255,255,0.03) 100%)`,
          backdropFilter: "blur(18px)", WebkitBackdropFilter: "blur(18px)",
          border: "1px solid rgba(255,255,255,0.22)",
          boxShadow: `inset 0 2px 0 rgba(255,255,255,0.42), inset 0 -30px 60px ${alpha(T.accent, 0.28)}, inset 0 0 0 1px rgba(255,255,255,0.04), 0 40px 90px -30px ${alpha(T.accent, 0.65)}, 0 0 0 1px rgba(0,0,0,0.5)` }}>
        <div aria-hidden style={{ position: "absolute", top: 12, left: "18%", width: "64%", height: "36%", borderRadius: "50%", background: "linear-gradient(180deg, rgba(255,255,255,0.28) 0%, rgba(255,255,255,0) 100%)", filter: "blur(2px)" }} />
        <div aria-hidden style={{ position: "absolute", bottom: 14, left: "25%", width: "50%", height: "26%", borderRadius: "50%", background: `radial-gradient(circle, ${alpha(T.accent, 0.7)} 0%, transparent 70%)`, filter: "blur(16px)" }} />
        <MapPin size={40} strokeWidth={2} fill="#fff" style={{ position: "relative", marginBottom: 6, filter: "drop-shadow(0 4px 10px rgba(0,0,0,0.3))" }} />
        <span style={{ position: "relative", fontSize: 17, fontWeight: 600, letterSpacing: "-0.02em", textShadow: "0 1px 2px rgba(0,0,0,0.3)" }}>Save this place</span>
      </motion.button>
    </div>
  );
}

// Smaller glass orb with a microphone. When active, it pulses outward.
function MicOrb({ active, size = 140, label }) {
  return (
    <div style={{ position: "relative", width: size, height: size, display: "flex", alignItems: "center", justifyContent: "center" }}>
      {active && (<>
        <div aria-hidden style={{ position: "absolute", inset: 0, borderRadius: "50%", border: `1.5px solid ${alpha(T.accent, 0.6)}`, animation: "stp-pulse-ring 1.6s ease-out infinite" }} />
        <div aria-hidden style={{ position: "absolute", inset: 0, borderRadius: "50%", border: `1.5px solid ${alpha(T.accent, 0.6)}`, animation: "stp-pulse-ring 1.6s ease-out infinite 0.5s" }} />
      </>)}
      <div aria-hidden style={{ position: "absolute", inset: size * 0.1, borderRadius: "50%", background: `radial-gradient(circle, ${alpha(T.accent, active ? 0.65 : 0.4)} 0%, transparent 70%)`, filter: "blur(22px)", transition: "opacity 300ms ease" }} />
      <div style={{ position: "relative", width: size, height: size, borderRadius: "50%", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", color: "#fff", overflow: "hidden",
        background: `radial-gradient(circle at 50% 42%, ${alpha(T.accent, 0.3)} 0%, ${alpha(T.accent, 0.08)} 50%, rgba(255,255,255,0.03) 100%)`,
        backdropFilter: "blur(18px)", WebkitBackdropFilter: "blur(18px)",
        border: "1px solid rgba(255,255,255,0.22)",
        boxShadow: `inset 0 2px 0 rgba(255,255,255,0.4), inset 0 -20px 40px ${alpha(T.accent, 0.28)}, 0 30px 70px -26px ${alpha(T.accent, 0.6)}` }}>
        <div aria-hidden style={{ position: "absolute", top: 8, left: "20%", width: "60%", height: "34%", borderRadius: "50%", background: "linear-gradient(180deg, rgba(255,255,255,0.28), rgba(255,255,255,0))", filter: "blur(2px)" }} />
        <motion.div animate={active ? { scale: [1, 1.1, 1] } : { scale: 1 }} transition={{ duration: 0.9, repeat: active ? Infinity : 0 }} style={{ position: "relative", display: "flex", flexDirection: "column", alignItems: "center" }}>
          <Mic size={size * 0.3} strokeWidth={2} fill="#fff" />
          {label && <span style={{ fontSize: 15, fontWeight: 600, marginTop: 4, letterSpacing: "-0.01em" }}>{label}</span>}
        </motion.div>
      </div>
    </div>
  );
}

function EmptyState({ icon: Icon, title, sub }) {
  return (
    <div style={{ textAlign: "center", padding: "56px 20px" }}>
      <div style={{ width: 60, height: 60, borderRadius: 20, margin: "0 auto 16px", display: "flex", alignItems: "center", justifyContent: "center", ...glass() }}>
        <Icon size={26} strokeWidth={1.8} color={T.sub} />
      </div>
      <p style={{ fontSize: 17, fontWeight: 600, letterSpacing: "-0.01em" }}>{title}</p>
      <p style={{ fontSize: 14, color: T.mute, marginTop: 6, lineHeight: 1.5 }}>{sub}</p>
    </div>
  );
}
