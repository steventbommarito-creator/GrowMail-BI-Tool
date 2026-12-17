// Server-side client for the ADC map data service: routes, ATZs, LDP weeks.
const BASE = (process.env.ADC_EMAP_DATA_URL || 'https://emapdata.adc4gis.com').replace(/\/+$/, '');
const HOUR = 3600000;

export class AppError extends Error {
  constructor(status, message, extra) { super(message); this.status = status; this.extra = extra; }
}

// At most 3 requests at once; the service has no published limit.
let active = 0;
const waiting = [];
async function limited(fn) {
  if (active >= 3) await new Promise((r) => waiting.push(r));
  active += 1;
  try { return await fn(); } finally { active -= 1; waiting.shift()?.(); }
}

function adcFetch(path, form) {
  return limited(() => fetch(BASE + path, {
    cache: 'no-store',
    signal: AbortSignal.timeout(25000),
    ...(form && { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(form).toString() }),
  }));
}

async function geo(path, form) {
  let res;
  try { res = await adcFetch(path, form); } catch { throw new AppError(503, "The map data service didn't respond. Try again in a moment."); }
  if (!res.ok) throw new AppError(503, "Map data isn't available right now. Try again in a moment.");
  return (await res.json()).features ?? [];
}

const chunk = (list, n) => Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, (i + 1) * n));
const round = (c) => (typeof c === 'number' ? Math.round(c * 1e5) / 1e5 : c.map(round));
const shape = (f) => ({ type: f.geometry.type, coordinates: round(f.geometry.coordinates) });
const n = (v) => (Number.isFinite(v) ? v : 0);

// Small in-process caches. Losing them only costs another lookup.
const routeCache = new Map(); // id -> { at, v }
const atzCache = new Map();
const availCache = new Map();
const fresh = (hit, ttl) => hit && Date.now() - hit.at < ttl;
function put(map, key, v) {
  if (map.size > 20000) map.clear();
  map.set(key, { at: Date.now(), v });
}

function toRoute(f) {
  const p = f.properties ?? {};
  if (!p.zipcrid || !f.geometry) return null;
  const route = {
    id: p.zipcrid, zip: p.zip, city: p.city, state: p.state, atz: p.geocode || null,
    ldp: !!(p.geocode && p.is_vdp && p.is_available), homes: n(p.residential),
  };
  put(routeCache, route.id, route);
  return { ...route, geometry: f.geometry };
}
const unique = (list) => [...new Map(list.filter(Boolean).map((r) => [r.id, r])).values()];
const withShape = (routes) => routes.map((r) => ({ ...r, geometry: shape(r) }));

export async function routesByZips(zips) {
  const parts = await Promise.all(chunk(zips, 40).map((z) => geo(`/routes?zips=${z.join(',')}`)));
  return withShape(unique(parts.flat().map(toRoute)));
}
export async function routesByWkt(wkt) {
  return withShape(unique((await geo(`/routes?wkt=${encodeURIComponent(wkt)}`)).map(toRoute)));
}
export async function routesByAtz(codes) {
  const parts = await Promise.all(chunk(codes, 40).map((c) => geo('/routes', { atzs: c.join(',') })));
  return withShape(unique(parts.flat().map(toRoute)));
}

export async function routesByIds(ids) {
  const parts = await Promise.all(chunk(ids, 400).map((c) => geo('/routes', { crs: c.join(',') })));
  return withShape(unique(parts.flat().map(toRoute)));
}

// Properties only, from cache where possible.
export async function routeProps(ids) {
  const need = ids.filter((id) => !fresh(routeCache.get(id), HOUR));
  await Promise.all(chunk(need, 400).map(async (c) => (await geo('/routes', { crs: c.join(',') })).forEach(toRoute)));
  return ids.map((id) => routeCache.get(id)?.v).filter(Boolean);
}

// Center of a shape's bounding box. Close enough for "which zone is nearer".
function middle(g) {
  const b = [Infinity, Infinity, -Infinity, -Infinity];
  const walk = (c) => {
    if (typeof c[0] !== 'number') return c.forEach(walk);
    b[0] = Math.min(b[0], c[0]); b[1] = Math.min(b[1], c[1]); b[2] = Math.max(b[2], c[0]); b[3] = Math.max(b[3], c[1]);
    return undefined;
  };
  walk(g.coordinates);
  return [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];
}

// LDP zones touching a circle, for areas too small to reach the minimum alone.
export async function zonesNear(center, miles) {
  const found = await geo(`/atzs?wkt=${encodeURIComponent(circleWkt({ lon: center[0], lat: center[1] }, miles))}`);
  return found.filter((f) => f.properties?.is_vdp && f.properties.is_available).map((f) => f.properties.geocode);
}

// ATZ records plus each one's complete route list.
export async function atzInfo(codes) {
  const need = codes.filter((c) => !fresh(atzCache.get(c), HOUR));
  await Promise.all(chunk(need, 40).map(async (c) => {
    const [records, routes] = await Promise.all([geo('/atzs', { atzs: c.join(',') }), geo('/routes', { atzs: c.join(',') })]);
    const members = unique(routes.map(toRoute));
    for (const f of records) {
      const p = f.properties;
      put(atzCache, p.geocode, {
        code: p.geocode, homes: n(p.residential), ldp: !!(p.is_vdp && p.is_available), at: f.geometry ? middle(f.geometry) : null,
        routes: members.filter((r) => r.atz === p.geocode).map(({ id, homes }) => ({ id, homes })),
      });
    }
  }));
  return Object.fromEntries(codes.map((c) => [c, atzCache.get(c)?.v]).filter(([, v]) => v));
}

export async function atzShapes(codes) {
  const parts = await Promise.all(chunk(codes, 60).map((c) => geo('/atzs', { atzs: c.join(',') })));
  return parts.flat().filter((f) => f.geometry).map((f) => ({ code: f.properties.geocode, geometry: shape(f) }));
}

// "Nothing offered" arrives as an HTTP 500 with one exact message.
export function parseAvailability(status, text) {
  let body = null;
  try { body = JSON.parse(text); } catch { /* handled below */ }
  if (status === 200 && Array.isArray(body)) return body;
  if (status === 500 && body?.error === 'upstream error: Geocodes are not available in the data range.') return [];
  throw new Error(`availability failed (${status})`);
}

// Map of week -> Set of open ATZ codes. A missing row means not available.
export async function availability(codes, start, end, { skipCache = false } = {}) {
  const key = (c) => `${c}|${start}|${end}`;
  const need = codes.filter((c) => skipCache || !fresh(availCache.get(key(c)), 300000));
  await Promise.all(chunk(need, 40).map(async (part) => {
    const res = await adcFetch(`/availability?ids=${part.map(encodeURIComponent).join(',')}&startDate=${start}&endDate=${end}`);
    const rows = parseAvailability(res.status, await res.text());
    for (const c of part) put(availCache, key(c), rows.filter((r) => r.code === c && r.available === true).map((r) => r.weekOf));
  }));
  const out = new Map();
  for (const c of codes) for (const w of availCache.get(key(c))?.v ?? []) {
    if (!out.has(w)) out.set(w, new Set());
    out.get(w).add(c);
  }
  return out;
}

export async function geocode(address) {
  let res;
  try { res = await adcFetch(`/geocodes?address=${encodeURIComponent(address)}`); } catch { throw new AppError(503, "Address search didn't respond. Try a ZIP code instead."); }
  const b = res.ok ? await res.json().catch(() => null) : null;
  if (!Number.isFinite(b?.lon) || !Number.isFinite(b?.lat)) throw new AppError(404, "We couldn't find that address. Check it, or search by ZIP code.");
  return { lon: b.lon, lat: b.lat, address: b.address };
}

export function circleWkt({ lon, lat }, miles) {
  const pts = Array.from({ length: 33 }, (_, i) => {
    const a = ((i % 32) / 32) * 2 * Math.PI;
    const dLat = (miles / 69) * Math.sin(a);
    const dLon = (miles / (69 * Math.cos((lat * Math.PI) / 180))) * Math.cos(a);
    return `${(lon + dLon).toFixed(5)} ${(lat + dLat).toFixed(5)}`;
  });
  return `POLYGON((${pts.join(',')}))`;
}
