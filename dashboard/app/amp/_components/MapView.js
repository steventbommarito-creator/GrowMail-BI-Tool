'use client';

import { useEffect, useRef, useState } from 'react';
import 'leaflet/dist/leaflet.css';

// One small interface, two maps: Google when a key is set, otherwise
// OpenStreetMap. Each returns { draw, restyle, fit, destroy }.
// shade is 0 to 1 when the map is colored by a demographic, null when the figure
// is missing, and undefined when shading is off. Selected routes keep their outline.
const style = (t, on, hover, shade) => ({
  color: on ? t.selected : t.route, weight: on ? 3 : hover ? 2.5 : 1, opacity: on ? 1 : 0.75,
  fillColor: shade !== undefined ? t.shade : on ? t.selected : t.route,
  fillOpacity: Math.min(0.95, (shade !== undefined ? (shade === null ? 0 : 0.08 + shade * 0.72) : on ? 0.45 : 0.1) + (hover ? 0.15 : 0)),
});
const tip = (r) => `${r.id} · ${r.homes.toLocaleString('en-US')} homes`;
const feature = (g, properties) => ({ type: 'Feature', geometry: g, properties });

async function leafletMap(el, cb) {
  const L = (await import('leaflet')).default;
  const map = L.map(el, { preferCanvas: true, zoomControl: false }).setView([39.5, -96], 4);
  L.control.zoom({ position: 'topright' }).addTo(map);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' }).addTo(map);
  let routes = null, areas = null, theme, selected = new Set(), shades = null;
  const look = (id, hover) => style(theme, selected.has(id), hover, shades ? shades.get(id) ?? null : undefined);
  const layers = new Map();
  const size = new ResizeObserver(() => map.invalidateSize());
  size.observe(el);
  return {
    draw(list, atzs, t, sel) {
      theme = t; selected = sel;
      routes?.remove(); areas?.remove(); layers.clear();
      areas = L.geoJSON(atzs.map((a) => feature(a.geometry, {})), { interactive: false, style: { color: t.atz, weight: 3, dashArray: '7 5', fill: false } }).addTo(map);
      routes = L.geoJSON(list.map((r) => feature(r.geometry, { r })), {
        style: (f) => look(f.properties.r.id),
        onEachFeature(f, layer) {
          const { r } = f.properties;
          layers.set(r.id, layer);
          layer.on({
            click: () => cb.current(r.id),
            mouseover: () => layer.setStyle(look(r.id, true)),
            mouseout: () => layer.setStyle(look(r.id)),
          });
          layer.bindTooltip(tip(r), { sticky: true });
        },
      }).addTo(map);
    },
    restyle(sel, sh) { selected = sel; shades = sh; for (const [id, l] of layers) l.setStyle(look(id)); },
    fit() { const b = routes?.getBounds(); if (b?.isValid()) map.fitBounds(b, { padding: [24, 24] }); },
    destroy() { size.disconnect(); routes?.remove(); areas?.remove(); map.remove(); },
  };
}

let googleReady;
function loadGoogle(key) {
  googleReady ??= new Promise((resolve, reject) => {
    window.__ampGoogleReady = () => resolve(window.google.maps);
    const s = document.createElement('script');
    s.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(key)}&v=quarterly&loading=async&callback=__ampGoogleReady`;
    s.async = true;
    s.onerror = () => reject(new Error('Google Maps did not load'));
    document.head.append(s);
    setTimeout(() => reject(new Error('Google Maps timed out')), 12000);
  });
  return googleReady;
}

async function googleMap(el, cb, key, dark) {
  const g = await loadGoogle(key);
  const map = new g.Map(el, { center: { lat: 39.5, lng: -96 }, zoom: 4, mapTypeControl: false, streetViewControl: false, fullscreenControl: false, colorScheme: dark ? 'DARK' : 'LIGHT' });
  const info = new g.InfoWindow({ disableAutoPan: true, headerDisabled: true });
  const routes = new g.Data({ map });
  const areas = new g.Data({ map });
  let theme, selected = new Set(), hover = null, shades = null;
  const gs = (id) => { const s = style(theme, selected.has(id), hover === id, shades ? shades.get(id) ?? null : undefined); return { strokeColor: s.color, strokeWeight: s.weight, strokeOpacity: s.opacity, fillColor: s.fillColor, fillOpacity: s.fillOpacity }; };
  const paint = () => routes.setStyle((f) => gs(f.getProperty('id')));
  routes.addListener('click', (e) => cb.current(e.feature.getProperty('id')));
  routes.addListener('mouseover', (e) => {
    hover = e.feature.getProperty('id');
    routes.overrideStyle(e.feature, gs(hover));
    info.setContent(Object.assign(document.createElement('span'), { textContent: tip({ id: hover, homes: e.feature.getProperty('homes') }), style: 'color:#10131A' }));
    info.setPosition(e.latLng); info.open({ map });
  });
  routes.addListener('mouseout', () => { hover = null; routes.revertStyle(); info.close(); });
  const clear = (layer) => { const all = []; layer.forEach((f) => all.push(f)); all.forEach((f) => layer.remove(f)); };
  return {
    draw(list, atzs, t, sel) {
      theme = t; selected = sel;
      clear(routes); clear(areas);
      routes.addGeoJson({ type: 'FeatureCollection', features: list.map((r) => feature(r.geometry, { id: r.id, homes: r.homes })) });
      areas.addGeoJson({ type: 'FeatureCollection', features: atzs.map((a) => feature(a.geometry, {})) });
      areas.setStyle({ clickable: false, fillOpacity: 0, strokeColor: t.atz, strokeWeight: 3 });
      paint();
    },
    restyle(sel, sh) { selected = sel; shades = sh; paint(); },
    fit() {
      const b = new g.LatLngBounds();
      routes.forEach((f) => f.getGeometry().forEachLatLng((p) => b.extend(p)));
      if (!b.isEmpty()) map.fitBounds(b, 24);
    },
    destroy() { g.event.clearInstanceListeners(routes); el.replaceChildren(); },
  };
}

export default function MapView({ routes, atzs, selected, onToggle, mapKey, theme, dark, fitKey, onFail, hidden, shades }) {
  const el = useRef(null);
  const toggle = useRef(onToggle);
  const latest = useRef(selected);
  const [map, setMap] = useState(null);
  const [noGoogle, setNoGoogle] = useState(false);
  useEffect(() => { toggle.current = onToggle; latest.current = selected; });

  useEffect(() => {
    let live = true, made;
    const holder = document.createElement('div');
    holder.style.cssText = 'position:absolute;inset:0';
    el.current.append(holder);
    const useGoogle = mapKey && !noGoogle;
    // Google calls this if the key is rejected.
    window.gm_authFailure = () => live && setNoGoogle(true);
    (useGoogle ? googleMap(holder, toggle, mapKey, dark) : leafletMap(holder, toggle))
      .then((m) => { made = m; if (live) setMap(m); else m.destroy(); })
      .catch(() => { if (live) { if (useGoogle) setNoGoogle(true); else onFail?.(); } });
    return () => { live = false; setMap(null); made?.destroy(); holder.remove(); };
    // Google fixes its color scheme when created; the free map uses CSS.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapKey, noGoogle, mapKey && dark]);

  useEffect(() => { map?.draw(routes, atzs, theme, latest.current); }, [map, routes, atzs, theme]);
  useEffect(() => { map?.restyle(selected, shades); }, [map, selected, shades, routes, theme]);
  useEffect(() => { if (map && fitKey) map.fit(); }, [map, fitKey]);

  return <div ref={el} className="map" style={{ visibility: hidden ? 'hidden' : undefined }} aria-hidden="true" />;
}
