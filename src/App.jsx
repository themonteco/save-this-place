import { useState, useEffect, useRef, useMemo } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  MapPin, Mic, X, Trash2, Check, Navigation, Map,
  Share2, Copy, Send, Camera, Pencil, Search, Sparkles,
  ArrowUp, BookOpen, RefreshCw, LogOut, ChevronRight, AlertCircle, Keyboard
} from "lucide-react";
import {
  signUp as sbSignUp, signIn as sbSignIn, signOut as sbSignOut,
  getCurrentUser, onAuthChange,
  requestPasswordReset, updatePassword,
  fetchPlaces, createPlace, updatePlace, deletePlace as sbDeletePlace,
  callAsk, reverseGeocode
} from "./lib/supabase.js";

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
const CATEGORIES = {
  food:    { label: "Food & Drink",    tint: "#FF8A5B", emoji: "\u{1F374}",
    keywords: ["restaurant","cafe","coffee","eat","food","drink","bar","brunch","dinner","lunch","breakfast","bakery","pizza","taco","burger","noodles","ramen","sushi","wine","brewery","cocktail","diner","ice cream","pastry"] },
  nature:  { label: "Trails & Nature", tint: "#5BD3A1", emoji: "\u{1F332}",
    keywords: ["waterfall","mountain","trail","hike","beach","park","forest","lake","river","view","vista","creek","spring","canyon","valley","peak","summit","ocean","tide","meadow","wildflower","tree","swimming hole","overlook","scenic"] },
  camping: { label: "Camping",         tint: "#E6B96B", emoji: "\u{26FA}",
    keywords: ["camp","campsite","tent","fire","cabin","hot spring","boondock","rv","dispersed"] },
  shop:    { label: "Shops",           tint: "#C98BFF", emoji: "\u{1F6CD}",
    keywords: ["shop","store","market","boutique","thrift","vintage","bookstore","record"] },
  city:    { label: "City",            tint: "#6EB9FF", emoji: "\u{1F3D9}",
    keywords: ["plaza","bridge","downtown","rooftop","museum","gallery","club","venue","theater","mural","art"] },
  default: { label: "Places",          tint: "#A7B0C0", emoji: "\u{1F4CD}", keywords: [] }
};
const CATEGORY_ORDER = ["nature","camping","food","city","shop","default"];

const SUBTYPES = {
  nature: [
    { key: "mountain",  label: "Mountain",  emoji: "\u{1F3D4}\u{FE0F}", keywords: ["mountain","peak","summit","mt.","mt "] },
    { key: "waterfall", label: "Waterfall", emoji: "\u{1F4A7}",         keywords: ["waterfall","falls"] },
    { key: "lake",      label: "Lake",      emoji: "\u{1F305}",         keywords: ["lake","pond","reservoir"] },
    { key: "river",     label: "River",     emoji: "\u{1F30A}",         keywords: ["river","creek","stream"] },
    { key: "beach",     label: "Beach",     emoji: "\u{1F3D6}\u{FE0F}", keywords: ["beach","shore","coast"] },
    { key: "forest",    label: "Forest",    emoji: "\u{1F332}",         keywords: ["forest","woods","grove"] },
    { key: "trail",     label: "Trail",     emoji: "\u{1F97E}",         keywords: ["trail","hike","trailhead","path"] },
    { key: "park",      label: "Park",      emoji: "\u{1F333}",         keywords: ["park","preserve"] }
  ],
  food: [
    { key: "restaurant", label: "Restaurant", emoji: "\u{1F37D}\u{FE0F}", keywords: ["restaurant","eatery","diner"] },
    { key: "cafe",       label: "Cafe",       emoji: "\u{2615}",         keywords: ["cafe","coffee","espresso"] },
    { key: "bar",        label: "Bar",        emoji: "\u{1F37A}",         keywords: ["bar","pub","brewery","tavern","cocktail","wine"] },
    { key: "bakery",     label: "Bakery",     emoji: "\u{1F950}",         keywords: ["bakery","pastry","bread"] },
    { key: "icecream",   label: "Ice Cream",  emoji: "\u{1F366}",         keywords: ["ice cream","gelato","sorbet"] },
    { key: "pizza",      label: "Pizza",      emoji: "\u{1F355}",         keywords: ["pizza","pizzeria"] }
  ],
  camping: [
    { key: "campsite",  label: "Campsite",   emoji: "\u{26FA}",         keywords: ["camp","campsite","campground"] },
    { key: "cabin",     label: "Cabin",      emoji: "\u{1FAB5}",        keywords: ["cabin","lodge"] },
    { key: "hotspring", label: "Hot Spring", emoji: "\u{2668}\u{FE0F}", keywords: ["hot spring","spring"] },
    { key: "rv",        label: "RV",         emoji: "\u{1F69A}",        keywords: ["rv","boondock"] }
  ],
  shop: [
    { key: "boutique",  label: "Boutique",  emoji: "\u{1F457}", keywords: ["boutique","clothing","fashion"] },
    { key: "thrift",    label: "Thrift",    emoji: "\u{1F9F5}", keywords: ["thrift","vintage","consignment"] },
    { key: "bookstore", label: "Bookstore", emoji: "\u{1F4DA}", keywords: ["bookstore","books"] },
    { key: "records",   label: "Records",   emoji: "\u{1F4BF}", keywords: ["record","vinyl","music store"] },
    { key: "market",    label: "Market",    emoji: "\u{1F6D2}", keywords: ["market","grocery","farmer"] }
  ],
  city: [
    { key: "stadium",   label: "Stadium",   emoji: "\u{1F3DF}\u{FE0F}", keywords: ["stadium","arena","ballpark"] },
    { key: "venue",     label: "Venue",     emoji: "\u{1F3A4}",         keywords: ["venue","club","theater","concert"] },
    { key: "museum",    label: "Museum",    emoji: "\u{1F3DB}\u{FE0F}", keywords: ["museum","gallery","exhibit"] },
    { key: "plaza",     label: "Plaza",     emoji: "\u{26F2}",          keywords: ["plaza","square","fountain"] },
    { key: "viewpoint", label: "Viewpoint", emoji: "\u{1F306}",         keywords: ["rooftop","viewpoint","overlook"] }
  ]
};

const SUGGESTED_PROMPTS = ["What's near me?", "Plan a small day trip", "A good food spot", "Somewhere quiet in nature"];

/* ============================================================
   HELPERS
   ============================================================ */
function detectSubtype(text, categoryKey) {
  const lower = (text || "").toLowerCase();
  for (const sub of SUBTYPES[categoryKey] || []) {
    if (sub.keywords.some((kw) => lower.includes(kw))) return sub.key;
  }
  return null;
}
function getSubtypeMeta(categoryKey, subtypeKey) {
  if (!subtypeKey) return null;
  return (SUBTYPES[categoryKey] || []).find((s) => s.key === subtypeKey) || null;
}
function categorize(text) {
  const lower = (text || "").toLowerCase();
  for (const [key, cat] of Object.entries(CATEGORIES)) {
    if (key === "default") continue;
    if (cat.keywords.some((kw) => lower.includes(kw))) return key;
  }
  return "default";
}
function getCategoryKey(p) { return p.categoryOverride || p.category || categorize(p.name); }
function timeAgo(ts) {
  const d = Date.now() - ts, m = Math.floor(d / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const days = Math.floor(h / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(ts).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}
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
    <motion.button whileTap={{ scale: 0.9 }} onClick={onClick} aria-label={label}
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

function Grabber() {
  return <div style={{ width: 38, height: 5, borderRadius: 3, background: "rgba(255,255,255,0.22)", margin: "0 auto 18px" }} />;
}

// Bottom sheet with a frosted panel over a dimmed backdrop.
function Sheet({ open, onClose, children, z = 30, maxH = "88%" }) {
  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div key="bd" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose}
            style={{ position: "absolute", inset: 0, zIndex: z, background: "rgba(0,0,0,0.55)" }} />
          <motion.div key="sh" initial={{ y: "100%" }} animate={{ y: 0 }} exit={{ y: "100%" }} transition={{ type: "spring", stiffness: 380, damping: 38 }}
            style={{ position: "absolute", left: 0, right: 0, bottom: 0, zIndex: z + 1, maxHeight: maxH, display: "flex", flexDirection: "column",
              borderRadius: "30px 30px 0 0", overflow: "hidden", ...frosted({ borderBottom: "none" }) }}>
            <div style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: "14px 22px", paddingBottom: "calc(var(--sab) + 26px)" }}>
              <Grabber />
              {children}
            </div>
          </motion.div>
        </>
      )}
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
  if (place.photo) return <div style={style}><img src={place.photo} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} /></div>;
  return <div style={style}>{sub ? sub.emoji : cat.emoji}</div>;
}

/* ============================================================
   APP
   ============================================================ */
export default function App() {
  const [currentUser, setCurrentUser] = useState(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [authForm, setAuthForm] = useState({ name: "", email: "", password: "", mode: "signup", error: "", notice: "", busy: false });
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
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [editingPlace, setEditingPlace] = useState(null);
  const [editForm, setEditForm] = useState({ name: "", notes: "", categoryOverride: null });
  const [editPhoto, setEditPhoto] = useState(null);
  const [editPhotoChanged, setEditPhotoChanged] = useState(false);
  const [editBusy, setEditBusy] = useState(false);
  const [toast, setToast] = useState("");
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
        if (session?.user) { try { setCurrentUser(await getCurrentUser()); } catch (e) {} }
        else setCurrentUser(null);
      }, 0);
    });
    return () => { clearTimeout(guard); sub?.subscription?.unsubscribe?.(); };
  }, []);

  /* ---------- Load places on sign-in ---------- */
  useEffect(() => {
    if (!currentUser) { setPlaces([]); return; }
    (async () => {
      setPlacesLoading(true);
      try { setPlaces(await fetchPlaces()); }
      catch (e) { console.error("fetch places", e); showToast("Couldn't load places"); }
      setPlacesLoading(false);
    })();
  }, [currentUser?.id]);

  /* ---------- Quietly backfill regions for older places (one request at a time, politely spaced) ---------- */
  useEffect(() => {
    if (!currentUser) return;
    const pending = places.filter((p) => !p.region && !backfillTriedRef.current.has(p.id));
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
          setPlaces((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
        } catch (e) {}
      }
    })();
    return () => { cancelled = true; };
  }, [places, currentUser?.id]);

  const showToast = (m) => {
    setToast(m);
    clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(""), 2200);
  };
  useEffect(() => () => clearTimeout(toastTimerRef.current), []);

  /* ============ AUTH ============ */
  const blankAuth = { name: "", email: "", password: "", mode: "signup", error: "", notice: "", busy: false };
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
      setAuthForm((f) => ({ ...f, busy: false, error: e.message || "Sign up failed." }));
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
      setAuthForm((f) => ({ ...f, busy: false, error: e.message || "Sign in failed." }));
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
      setAuthForm((f) => ({ ...f, busy: false, error: e.message || "Couldn't send reset email." }));
    }
  };
  const doReset = async () => {
    const password = authForm.password;
    if (!password || password.length < 6) return setAuthForm((f) => ({ ...f, error: "Password needs at least 6 characters.", notice: "" }));
    setAuthForm((f) => ({ ...f, busy: true, error: "", notice: "" }));
    try {
      await updatePassword(password);
      const u = await getCurrentUser();
      setRecoveryMode(false); setCurrentUser(u); setAuthForm(blankAuth);
    } catch (e) {
      setAuthForm((f) => ({ ...f, busy: false, error: e.message || "Couldn't update password." }));
    }
  };
  const doSignOut = async () => {
    try { await sbSignOut(); } catch (e) {}
    setCurrentUser(null); setShowProfile(false); setScreen("home");
    setSelectedPlace(null); setEditingPlace(null);
    setTranscript(""); setSavePhase("idle"); setSaveError("");
    setManualMode(false); setManualName(""); setManualNotes(""); setManualPhoto(null);
    setAskInput(""); setAskResponse(null); setAskError("");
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

  const handleSavePress = () => {
    setPermissionDenied(false);
    captureLocationRef.current = null; captureLocationDoneRef.current = false;
    captureTranscriptRef.current = ""; captureTranscriptDoneRef.current = false;
    captureProcessedRef.current = false; captureCancelledRef.current = false;
    setTranscript(""); setSaveError(""); setGeneratedTitle("");
    setManualMode(false); setManualName(""); setManualNotes(""); setManualPhoto(null);
    setLocationTick((t) => t + 1);
    setSavePhase("listening"); setScreen("capturing");
    startListening();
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
    if (!text) { setSavePhase("listening"); setManualMode(true); return; }
    setSavePhase("processing");
    const result = await generateTitleFromTranscript(text, loc);
    if (captureCancelledRef.current) return;
    setGeneratedTitle(result.title);
    await commitSave(result.title, result.notes, result.category, loc, null);
  };

  const commitSave = async (name, notes, categoryKey, loc, photo) => {
    try {
      const finalCategory = categoryKey || categorize(name);
      const subtype = detectSubtype(`${name} ${notes || ""}`, finalCategory);
      const region = await Promise.race([reverseGeocode(loc.lat, loc.lng).catch(() => null), sleep(3000).then(() => null)]);
      if (captureCancelledRef.current) return;
      const newPlace = await createPlace({
        name: name.trim(), notes: (notes || "").trim(),
        lat: loc.lat, lng: loc.lng, accuracy: loc.accuracy,
        category: finalCategory, categoryOverride: null,
        photo: photo || null, region, subtype
      });
      if (captureCancelledRef.current) return;
      setPlaces((prev) => [newPlace, ...prev]);
      setScreen("saved");
      setTimeout(() => { setScreen("home"); setSavePhase("idle"); }, 1600);
    } catch (e) {
      console.error("commitSave failed", e);
      setSavePhase("failed");
      setSaveError("Couldn't save to your account. " + (e.message || ""));
    }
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
    setEditForm({ name: p.name, notes: p.notes || "", categoryOverride: p.categoryOverride || null });
    setEditPhoto(p.photo || null); setEditPhotoChanged(false);
    setEditingPlace(p); setSelectedPlace(null); setConfirmDelete(false);
  };
  const saveEdit = async () => {
    if (!editingPlace || !editForm.name.trim() || editBusy) return;
    setEditBusy(true);
    try {
      const name = editForm.name.trim(), notes = editForm.notes.trim();
      const finalCategory = editForm.categoryOverride || editingPlace.category || categorize(name);
      const subtype = detectSubtype(`${name} ${notes}`, finalCategory);
      const updated = await updatePlace(editingPlace.id, {
        name, notes, categoryOverride: editForm.categoryOverride, subtype,
        photo: editPhotoChanged ? editPhoto : undefined
      });
      setPlaces((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
      setEditingPlace(null); setSelectedPlace(updated); showToast("Saved");
    } catch (e) { showToast("Couldn't save changes"); }
    setEditBusy(false);
  };
  const cancelEdit = () => { const c = editingPlace; setEditingPlace(null); if (c) setSelectedPlace(c); };
  const removePlace = async (id) => {
    try {
      await sbDeletePlace(id);
      setPlaces((prev) => prev.filter((p) => p.id !== id));
      setSelectedPlace(null); setConfirmDelete(false); showToast("Removed");
    } catch (e) { showToast("Couldn't remove"); }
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
      try { const ta = document.createElement("textarea"); ta.value = t; document.body.appendChild(ta); ta.select(); document.execCommand("copy"); document.body.removeChild(ta); return true; } catch (e2) { return false; }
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
  const getLocationOnce = () => new Promise((resolve) => {
    if (!navigator.geolocation) return resolve(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy }),
      () => resolve(null),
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
      setAskError("Couldn't reach the guide right now. Try again in a moment.");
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
      return p.name.toLowerCase().includes(q) || (p.notes || "").toLowerCase().includes(q) || (p.region || "").toLowerCase().includes(q);
    });
  }, [places, searchQuery, catFilter]);
  const groupedByRegion = useMemo(() => {
    const byRegion = {};
    for (const p of filteredPlaces) {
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

  const showTabBar = ["home", "list", "ask"].includes(screen);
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
            {(isSignUp || isSignIn || isReset) && <input className="field" type="password" value={authForm.password} onChange={(e) => setAuthForm((f) => ({ ...f, password: e.target.value, error: "" }))} placeholder={isReset ? "New password (6+ characters)" : isSignUp ? "Password (6+ characters)" : "Password"} autoComplete={isSignUp || isReset ? "new-password" : "current-password"} onKeyDown={onEnter} />}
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
            <Btn variant="ghost" onClick={() => { setRecoveryMode(false); setAuthForm((f) => ({ ...f, mode: "signin", error: "", notice: "", password: "" })); }} style={{ marginTop: 8 }}>Back to sign in</Btn>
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

        {/* Header */}
        <div style={{ position: "relative", zIndex: 10, display: "flex", alignItems: "center", justifyContent: "space-between",
          padding: "calc(var(--sat) + 14px) 20px 10px" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 9 }}>
            <LogoMark size={26} />
            <span style={{ fontSize: 15, fontWeight: 600, letterSpacing: "-0.02em", color: T.text, opacity: 0.92 }}>Save This Place</span>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <IconBtn onClick={() => setShareAppOpen(true)} label="Share app"><Share2 size={15} strokeWidth={2.2} /></IconBtn>
            <motion.button whileTap={{ scale: 0.9 }} onClick={() => setShowProfile(true)} aria-label="Profile"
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
                <SaveOrb onClick={handleSavePress} />
              </div>

              <p style={{ textAlign: "center", fontSize: 13, color: T.mute, paddingBottom: 110 }}>Tap, then describe the spot. I'll name it for you.</p>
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
                  <h2 style={{ fontSize: 24, fontWeight: 700, letterSpacing: "-0.03em", marginTop: 24, marginBottom: 6 }}>{locDone ? "Naming it" : "Finding your location"}</h2>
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
                  <div style={{ marginTop: "auto", paddingTop: 16 }}>
                    <Btn variant="primary" size="lg" onClick={manualSubmitSave} disabled={!manualName.trim()}>Save place</Btn>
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
              <p style={{ fontSize: 24, fontWeight: 700, letterSpacing: "-0.03em", lineHeight: 1.2, marginTop: 6 }}>{generatedTitle || manualName || "Pinned"}</p>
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
              <div style={{ padding: "8px 24px 10px" }}>
                <Title size={34}>Field Book</Title>
                <p style={{ fontSize: 16, color: T.sub, marginTop: 4 }}>{places.length === 0 ? "Nothing saved yet." : `${places.length} ${places.length === 1 ? "place" : "places"}`}</p>
              </div>
              {places.length > 0 && (
                <div style={{ padding: "0 24px 8px" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, borderRadius: 16, padding: "0 6px 0 14px", ...glass() }}>
                    <Search size={16} strokeWidth={2.2} color={T.mute} style={{ flexShrink: 0 }} />
                    <input type="text" value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} placeholder="Search places" style={{ flex: 1, minWidth: 0, background: "transparent", border: "none", outline: "none", padding: "12px 4px", fontSize: 16, color: T.text }} />
                    {searchQuery && <IconBtn onClick={() => setSearchQuery("")} label="Clear" size={26}><X size={12} strokeWidth={2.6} /></IconBtn>}
                  </div>
                  {presentCategories.length > 1 && (
                    <div style={{ display: "flex", gap: 8, overflowX: "auto", padding: "12px 0 2px", margin: "0 -24px", paddingLeft: 24, paddingRight: 24 }}>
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
                ) : groupedByRegion.length === 0 ? (
                  <EmptyState icon={Search} title="Nothing matches" sub={searchQuery ? `No places match "${searchQuery}".` : "No places in that category."} />
                ) : (
                  groupedByRegion.map(([regionName, list]) => (
                    <div key={regionName} style={{ marginBottom: 22 }}>
                      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", padding: "0 4px 8px" }}>
                        <span style={{ fontSize: 13, fontWeight: 600, color: T.mute, letterSpacing: "0.02em", textTransform: "uppercase" }}>{regionName}</span>
                        <span style={{ fontSize: 12, fontWeight: 600, color: T.faint }}>{list.length}</span>
                      </div>
                      <div style={{ borderRadius: 22, overflow: "hidden", ...glass() }}>
                        {list.map((place, i) => {
                          const cat = CATEGORIES[getCategoryKey(place)];
                          const sub = getSubtypeMeta(getCategoryKey(place), place.subtype);
                          return (
                            <div key={place.id} style={{ display: "flex", alignItems: "center", borderTop: i === 0 ? "none" : `1px solid ${T.line}` }}>
                              <motion.button whileTap={{ scale: 0.99 }} onClick={() => { setSelectedPlace(place); setConfirmDelete(false); }}
                                style={{ flex: 1, minWidth: 0, textAlign: "left", display: "flex", alignItems: "center", gap: 12, padding: "11px 10px 11px 12px" }}>
                                <Thumb place={place} />
                                <div style={{ flex: 1, minWidth: 0 }}>
                                  <p style={{ fontSize: 16, fontWeight: 600, letterSpacing: "-0.01em", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{place.name}</p>
                                  <p style={{ fontSize: 13, color: T.sub, marginTop: 2, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                                    <span style={{ color: cat.tint, fontWeight: 600 }}>{sub ? sub.label : cat.label}</span>
                                    <span style={{ color: T.faint }}> · </span>{timeAgo(place.createdAt)}
                                    {place.notes && <><span style={{ color: T.faint }}> · </span>{place.notes}</>}
                                  </p>
                                </div>
                              </motion.button>
                              <IconBtn onClick={(e) => { e.stopPropagation(); sharePlace(place); }} label="Share place" size={34} style={{ marginRight: 10, background: "transparent", border: "none", boxShadow: "none" }}>
                                <Send size={15} strokeWidth={2.2} color={T.sub} />
                              </IconBtn>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))
                )}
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
                { id: "ask", label: "Ask", icon: Sparkles },
                { id: "list", label: "Field Book", icon: BookOpen }
              ].map((tab) => {
                const active = screen === tab.id; const Icon = tab.icon;
                return (
                  <motion.button key={tab.id} onClick={() => setScreen(tab.id)} whileTap={{ scale: 0.94 }}
                    style={{ flex: 1, position: "relative", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 3, padding: "9px 0 8px", borderRadius: 999,
                      color: active ? T.text : T.mute, transition: "color 160ms ease" }}>
                    {active && <motion.div layoutId="tab-pill" style={{ position: "absolute", inset: 0, borderRadius: 999, background: "rgba(255,255,255,0.10)", border: `1px solid ${T.line}`, boxShadow: "inset 0 1px 0 rgba(255,255,255,0.12)" }} transition={{ type: "spring", stiffness: 420, damping: 36 }} />}
                    <Icon size={19} strokeWidth={active ? 2.4 : 2} color={active ? T.accent : "currentColor"} style={{ position: "relative" }} />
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
          </div>
          <div style={{ borderRadius: 18, padding: 14, display: "flex", alignItems: "center", gap: 12, marginBottom: 14, ...glass() }}>
            <BookOpen size={18} strokeWidth={2.2} color={T.sub} />
            <div>
              <p style={{ fontSize: 15, fontWeight: 600 }}>{places.length} {places.length === 1 ? "place" : "places"} saved</p>
              <p style={{ fontSize: 12, color: T.mute }}>Member since {new Date(currentUser.createdAt).toLocaleDateString(undefined, { month: "short", year: "numeric" })}</p>
            </div>
          </div>
          <Btn variant="danger" onClick={doSignOut} icon={LogOut}>Sign out</Btn>
          <p style={{ fontSize: 12, color: T.mute, textAlign: "center", marginTop: 14, lineHeight: 1.5 }}>Your places sync to every device you sign in on.</p>
        </Sheet>

        {/* ---------------- DETAIL SHEET ---------------- */}
        <Sheet open={!!selectedPlace} onClose={() => setSelectedPlace(null)} z={20} maxH="90%">
          {selectedPlace && (() => {
            const p = selectedPlace, catKey = getCategoryKey(p), cat = CATEGORIES[catKey], sub = getSubtypeMeta(catKey, p.subtype);
            const dist = userLocation ? formatDistance(haversineMiles(userLocation.lat, userLocation.lng, p.lat, p.lng)) : null;
            return (<>
              {p.photo && (
                <div style={{ borderRadius: 20, overflow: "hidden", marginBottom: 16, border: `1px solid ${T.line}` }}>
                  <img src={p.photo} alt={p.name} style={{ width: "100%", height: 210, objectFit: "cover", display: "block" }} />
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
              <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", marginBottom: 14 }}>
                <Pill tint={cat.tint} style={{ fontSize: 12, padding: "5px 10px" }}><span>{cat.emoji}</span>{cat.label}</Pill>
                {sub && <Pill tint={cat.tint} style={{ fontSize: 12, padding: "5px 10px" }}><span>{sub.emoji}</span>{sub.label}</Pill>}
                {p.region && <span style={{ fontSize: 13, fontWeight: 500, color: T.sub, marginLeft: 4 }}>{p.region}</span>}
              </div>
              <div style={{ borderRadius: 18, padding: "12px 14px", marginBottom: 16, display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, ...glass() }}>
                <div>
                  <p style={{ fontSize: 11, fontWeight: 600, color: T.mute, textTransform: "uppercase", letterSpacing: "0.04em" }}>Coordinates</p>
                  <p style={{ fontSize: 14, fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", color: T.text, marginTop: 2 }}>{p.lat.toFixed(5)}, {p.lng.toFixed(5)}</p>
                </div>
                <div style={{ textAlign: "right", fontSize: 12, color: T.mute, lineHeight: 1.5 }}>
                  {dist && <div style={{ color: T.sub, fontWeight: 600 }}>{dist} away</div>}
                  <div>{timeAgo(p.createdAt)}{p.accuracy ? ` · ±${Math.round(p.accuracy)} m` : ""}</div>
                </div>
              </div>
              <Btn variant="primary" size="lg" onClick={() => sharePlace(p)} icon={Share2} style={{ marginBottom: 8 }}>Share</Btn>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginBottom: 8 }}>
                <Btn variant="dark" onClick={() => openAppleMaps(p)} icon={Navigation}>Apple Maps</Btn>
                <Btn variant="glass" onClick={() => openGoogleMaps(p)} icon={Map}>Google Maps</Btn>
              </div>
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
            <p style={{ fontSize: 15, fontWeight: 600 }}>Edit</p>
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
            <input className="field" type="text" value={editForm.name} onChange={(e) => setEditForm((f) => ({ ...f, name: e.target.value }))} placeholder="Place name" style={{ fontSize: 17, fontWeight: 500 }} />
            <textarea className="field" value={editForm.notes} onChange={(e) => setEditForm((f) => ({ ...f, notes: e.target.value }))} placeholder="Notes (optional)" rows={3} />
            {!editPhoto && <Btn variant="glass" onClick={() => editFileInputRef.current?.click()} icon={Camera}>Add a photo</Btn>}
          </div>
          <p style={{ fontSize: 13, fontWeight: 600, color: T.mute, textTransform: "uppercase", letterSpacing: "0.02em", margin: "18px 0 10px" }}>Category</p>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            {CATEGORY_ORDER.map((key) => {
              const cat = CATEGORIES[key];
              const isActive = (editForm.categoryOverride || editingPlace?.category || categorize(editForm.name)) === key;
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
            <motion.div initial={{ opacity: 0, y: 16, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 10, scale: 0.98 }} transition={{ duration: 0.18 }}
              style={{ position: "absolute", left: "50%", transform: "translateX(-50%)", bottom: "calc(var(--sab) + 96px)", zIndex: 60, padding: "11px 18px", borderRadius: 999, display: "flex", alignItems: "center", gap: 8, fontSize: 14, fontWeight: 600, whiteSpace: "nowrap", ...frosted() }}>
              <Check size={14} strokeWidth={2.6} color={T.ok} />{toast}
            </motion.div>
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
