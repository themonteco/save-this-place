// Categories, subtypes, and the keyword rules that sort a place into them.
// Shared by the app and by the /api/quick-save endpoint, so both classify the same way.

export const CATEGORIES = {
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
  default: { label: "Other",           tint: "#A7B0C0", emoji: "\u{1F4CD}", keywords: [] }
};
export const CATEGORY_ORDER = ["nature","camping","food","city","shop","default"];

export const SUBTYPES = {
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

export function detectSubtype(text, categoryKey) {
  const lower = (text || "").toLowerCase();
  for (const sub of SUBTYPES[categoryKey] || []) {
    if (sub.keywords.some((kw) => lower.includes(kw))) return sub.key;
  }
  return null;
}
export function getSubtypeMeta(categoryKey, subtypeKey) {
  if (!subtypeKey) return null;
  return (SUBTYPES[categoryKey] || []).find((s) => s.key === subtypeKey) || null;
}
export function categorize(text) {
  // The longest matching keyword wins, so "hot spring" (camping) beats "spring"
  // (nature) and "ice cream" beats "cream".
  const lower = (text || "").toLowerCase();
  let best = "default", bestLength = 0;
  for (const [key, cat] of Object.entries(CATEGORIES)) {
    if (key === "default") continue;
    for (const kw of cat.keywords) {
      if (kw.length > bestLength && lower.includes(kw)) { best = key; bestLength = kw.length; }
    }
  }
  return best;
}
