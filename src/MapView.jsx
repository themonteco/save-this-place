import { useEffect, useRef, forwardRef, useImperativeHandle } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";

// The interactive map. It only draws; all decisions live in App.jsx.
//
// props
//   pins          [{ id, lat, lng, emoji, tint, pending, unsorted }]
//   pathPoints    [[lat, lng], ...] in visiting order, or null for no path
//   userLocation  { lat, lng } or null
//   fitKey        changes whenever the view should re-frame the pins (filter changed, first load)
//   onSelect(id)  a pin was tapped
//   onSelectGroup(ids)  a bubble of pins that can't be pulled apart by zooming was tapped
//
// ref methods
//   getCenter()   -> { lat, lng } of the middle of the screen (for dropping a pin)
//   flyTo(lat, lng, zoom)
//   fit()         re-frame all pins

// OpenStreetMap standard tiles need no key. They are light, so index.css darkens them (.stp-tiles).
const TILE_URL = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
const TILE_OPTIONS = { maxZoom: 20, maxNativeZoom: 19, className: "stp-tiles", detectRetina: false };
const TILE_ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a>';

function pinIcon(pin) {
  const ring = pin.pending ? "rgba(255,122,69,0.95)" : pin.tint;
  const html = `
    <div class="stp-pin${pin.unsorted ? " stp-pin-unsorted" : ""}" style="--tint:${pin.tint};--ring:${ring}">
      <span class="stp-pin-emoji">${pin.emoji}</span>
    </div>`;
  return L.divIcon({ html, className: "stp-pin-wrap", iconSize: [38, 46], iconAnchor: [19, 44] });
}

function groupIcon(count) {
  return L.divIcon({ html: `<div class="stp-group">${count}</div>`, className: "stp-pin-wrap", iconSize: [44, 44], iconAnchor: [22, 22] });
}

// Pins closer than this many screen pixels are shown as one numbered bubble.
const GROUP_PX = 34;
function groupPins(map, pins) {
  const zoom = map.getZoom();
  const groups = [];
  for (const pin of pins) {
    const pt = map.project([pin.lat, pin.lng], zoom);
    let home = null;
    for (const g of groups) {
      if (Math.abs(g.x - pt.x) < GROUP_PX && Math.abs(g.y - pt.y) < GROUP_PX) { home = g; break; }
    }
    if (home) {
      home.pins.push(pin);
      const n = home.pins.length;
      home.x += (pt.x - home.x) / n; home.y += (pt.y - home.y) / n;
    } else groups.push({ x: pt.x, y: pt.y, pins: [pin] });
  }
  return groups;
}

const MapView = forwardRef(function MapView({ pins, pathPoints, userLocation, fitKey, onSelect, onSelectGroup }, ref) {
  const elRef = useRef(null);
  const mapRef = useRef(null);
  const pinLayerRef = useRef(null);
  const pathLayerRef = useRef(null);
  const meLayerRef = useRef(null);
  const onSelectRef = useRef(onSelect);
  const pinsRef = useRef(pins);
  const userRef = useRef(userLocation);
  const lastFitRef = useRef(null);
  const onSelectGroupRef = useRef(onSelectGroup);
  onSelectGroupRef.current = onSelectGroup;
  onSelectRef.current = onSelect;
  pinsRef.current = pins;
  userRef.current = userLocation;

  const fit = (animate = false) => {
    const map = mapRef.current; if (!map) return;
    const list = pinsRef.current;
    if (list.length > 1) {
      // Padding leaves room for the chips on top, the tab bar below, and the round buttons on the right. Far-apart places need the whole world.
      map.fitBounds(L.latLngBounds(list.map((p) => [p.lat, p.lng])), { paddingTopLeft: [44, 96], paddingBottomRight: [84, 120], maxZoom: 15, animate });
    } else if (list.length === 1) {
      map.setView([list[0].lat, list[0].lng], 14, { animate });
    } else if (userRef.current) {
      map.setView([userRef.current.lat, userRef.current.lng], 12, { animate });
    } else {
      map.setView([25, 0], 2, { animate });
    }
  };

  useImperativeHandle(ref, () => ({
    getCenter: () => { const c = mapRef.current?.getCenter(); return c ? { lat: c.lat, lng: c.lng } : null; },
    flyTo: (lat, lng, zoom = 15) => { mapRef.current?.flyTo([lat, lng], Math.max(mapRef.current.getZoom(), zoom), { duration: 0.6 }); },
    fit: () => fit(true),
  }));

  // Create the map once.
  useEffect(() => {
    const map = L.map(elRef.current, { zoomControl: false, attributionControl: true, worldCopyJump: true, minZoom: 0, zoomSnap: 0.25, zoomDelta: 1 });
    map.attributionControl.setPrefix(false);
    L.tileLayer(TILE_URL, { ...TILE_OPTIONS, attribution: TILE_ATTRIBUTION }).addTo(map);
    pathLayerRef.current = L.layerGroup().addTo(map);
    meLayerRef.current = L.layerGroup().addTo(map);
    pinLayerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;
    fit(false);
    // The screen slides in, so the map has to re-measure itself once it has settled.
    const t1 = setTimeout(() => { map.invalidateSize(); if (lastFitRef.current === null) fit(false); }, 260);
    const onResize = () => map.invalidateSize();
    window.addEventListener("resize", onResize);
    return () => { clearTimeout(t1); window.removeEventListener("resize", onResize); map.remove(); mapRef.current = null; };
  }, []);

  // Pins
  useEffect(() => {
    const layer = pinLayerRef.current; if (!layer) return;
    const map = mapRef.current;
    const draw = () => {
      layer.clearLayers();
      for (const group of groupPins(map, pinsRef.current)) {
        if (group.pins.length === 1) {
          const pin = group.pins[0];
          const marker = L.marker([pin.lat, pin.lng], { icon: pinIcon(pin), keyboard: false, riseOnHover: true });
          marker.on("click", () => onSelectRef.current?.(pin.id));
          marker.addTo(layer);
          continue;
        }
        const bounds = L.latLngBounds(group.pins.map((p) => [p.lat, p.lng]));
        const marker = L.marker(bounds.getCenter(), { icon: groupIcon(group.pins.length), keyboard: false, title: `${group.pins.length} places` });
        marker.on("click", () => {
          // Zoom in to pull them apart. If they sit on the same spot, hand back the list instead.
          const spread = bounds.getNorthEast().distanceTo(bounds.getSouthWest());
          if (spread < 25 || map.getZoom() >= 18) onSelectGroupRef.current?.(group.pins.map((p) => p.id));
          else map.fitBounds(bounds, { padding: [70, 70], maxZoom: 19, animate: true });
        });
        marker.addTo(layer);
      }
    };
    draw();
    map.on("zoomend", draw);
    return () => { map.off("zoomend", draw); };
  }, [pins]);

  // Re-frame when asked (filter changed, or the first time pins arrive).
  useEffect(() => {
    if (!mapRef.current) return;
    if (lastFitRef.current === fitKey) return;
    if (pins.length === 0 && lastFitRef.current === null && !userLocation) return; // nothing to frame yet
    lastFitRef.current = fitKey;
    fit(false);
  }, [fitKey, pins.length, !!userLocation]);

  // Trip path
  useEffect(() => {
    const layer = pathLayerRef.current; if (!layer) return;
    layer.clearLayers();
    if (pathPoints && pathPoints.length > 1) {
      L.polyline(pathPoints, { color: "#FF7A45", weight: 3, opacity: 0.85, dashArray: "2 9", lineCap: "round" }).addTo(layer);
    }
  }, [pathPoints]);

  // "You are here" dot
  useEffect(() => {
    const layer = meLayerRef.current; if (!layer) return;
    layer.clearLayers();
    if (!userLocation) return;
    L.circleMarker([userLocation.lat, userLocation.lng], { radius: 15, color: "#5AA8FF", weight: 0, fillColor: "#5AA8FF", fillOpacity: 0.18, interactive: false }).addTo(layer);
    L.circleMarker([userLocation.lat, userLocation.lng], { radius: 6, color: "#FFFFFF", weight: 2, fillColor: "#5AA8FF", fillOpacity: 1, interactive: false }).addTo(layer);
  }, [userLocation?.lat, userLocation?.lng]);

  return <div ref={elRef} className="stp-map" aria-label="Map of your saved places" style={{ position: "absolute", inset: 0 }} />;
});

export default MapView;

// A small still map with one pin, for confirming a spot before saving it.
export function MiniMap({ lat, lng }) {
  const elRef = useRef(null);
  useEffect(() => {
    const map = L.map(elRef.current, { zoomControl: false, attributionControl: false, dragging: false, touchZoom: false, scrollWheelZoom: false,
      doubleClickZoom: false, boxZoom: false, keyboard: false, tap: false });
    L.tileLayer(TILE_URL, TILE_OPTIONS).addTo(map);
    map.setView([lat, lng], 15, { animate: false });
    L.marker([lat, lng], { icon: pinIcon({ emoji: "📍", tint: "#FF7A45" }), keyboard: false, interactive: false }).addTo(map);
    const t = setTimeout(() => map.invalidateSize(), 320);   // the sheet slides in first
    return () => { clearTimeout(t); map.remove(); };
  }, [lat, lng]);
  return <div ref={elRef} className="stp-map" aria-label="Map of this spot" style={{ position: "absolute", inset: 0 }} />;
}
