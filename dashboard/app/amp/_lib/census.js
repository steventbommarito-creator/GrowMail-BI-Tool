// US Census demographics for carrier routes.
// The Census doesn't publish by route, so each route is estimated from the
// block groups it overlaps, weighted by how many households likely fall inside.
const YEAR = 2024; // ACS 5-year: 2020-2024. Shapes and figures must use the same year.
export const CENSUS_LABEL = `US Census, ACS ${YEAR - 4}–${YEAR}`;
const SHAPES = `https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/tigerWMS_ACS${YEAR}/MapServer/10/query`;
const VARS = [
  'B19013_001E', 'B01002_001E', 'B25077_001E', // median income, age, home value
  'B25003_001E', 'B25003_002E', // households, owner households
  'B11005_001E', 'B11005_002E', // households, with anyone under 18
  'B15003_001E', 'B15003_022E', 'B15003_023E', 'B15003_024E', 'B15003_025E', // adults 25+, bachelor's and up
];
const DAY = 86400000;

// ─── pure geometry and math ─────────────────────────────────────────────────
const polygons = (g) => (g.type === 'Polygon' ? [g.coordinates] : g.coordinates);
function bbox(g) {
  const b = [Infinity, Infinity, -Infinity, -Infinity];
  for (const poly of polygons(g)) for (const [x, y] of poly[0]) {
    if (x < b[0]) b[0] = x; if (y < b[1]) b[1] = y; if (x > b[2]) b[2] = x; if (y > b[3]) b[3] = y;
  }
  return b;
}
function inside(g, x, y) {
  for (const poly of polygons(g)) {
    let hit = false;
    for (const ring of poly) for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i], [xj, yj] = ring[j];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
    }
    if (hit) return true;
  }
  return false;
}
const ringArea = (r) => { let a = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += (r[j][0] + r[i][0]) * (r[j][1] - r[i][1]); return Math.abs(a / 2); };
const area = (g) => polygons(g).reduce((s, p) => s + ringArea(p[0]) - p.slice(1).reduce((h, r) => h + ringArea(r), 0), 0);

// Evenly spaced points inside a shape. Thin shapes get a finer grid.
export function samplePoints(g) {
  const [x0, y0, x1, y1] = bbox(g);
  for (const n of [14, 45]) {
    const pts = [];
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      const x = x0 + ((i + 0.5) / n) * (x1 - x0), y = y0 + ((j + 0.5) / n) * (y1 - y0);
      if (inside(g, x, y)) pts.push([x, y]);
    }
    if (pts.length >= 12) return pts;
  }
  return polygons(g)[0][0].slice(0, 40);
}

// groups: [{ geometry, box, area, data }] where data comes from parseRow.
export function estimateRoute(geometry, groups) {
  const [x0, y0, x1, y1] = bbox(geometry);
  const near = groups.filter((b) => b.data && b.box[0] <= x1 && b.box[2] >= x0 && b.box[1] <= y1 && b.box[3] >= y0);
  const hits = new Map();
  for (const [x, y] of samplePoints(geometry)) {
    const b = near.find((n) => x >= n.box[0] && x <= n.box[2] && y >= n.box[1] && y <= n.box[3] && inside(n.geometry, x, y));
    if (b) hits.set(b, (hits.get(b) ?? 0) + 1);
  }
  const avg = (key) => {
    let sum = 0, weight = 0;
    for (const [b, n] of hits) {
      const v = b.data[key];
      const w = (n * b.data.households) / b.area;
      if (v != null && w > 0) { sum += v * w; weight += w; }
    }
    return weight ? sum / weight : null;
  };
  const out = Object.fromEntries(['income', 'age', 'value', 'owner', 'kids', 'college'].map((k) => [k, avg(k)]));
  return Object.values(out).some((v) => v != null) ? out : null;
}

// Census marks missing figures with large negative numbers.
const val = (v) => { const n = v == null || v === '' ? NaN : Number(v); return Number.isFinite(n) && n >= 0 ? n : null; };
const pct = (a, b) => (b ? (100 * a) / b : null);
export function parseRow(r) {
  const v = r.slice(0, VARS.length).map(val);
  return {
    income: v[0], age: v[1], value: v[2], households: v[3] ?? 0,
    owner: pct(v[4], v[3]), kids: pct(v[6], v[5]), college: pct(v[8] + v[9] + v[10] + v[11], v[7]),
  };
}

// ─── lookups ────────────────────────────────────────────────────────────────
const countyCache = new Map();
const routeCache = new Map();

async function county(fips) {
  const hit = countyCache.get(fips);
  if (hit && Date.now() - hit.at < DAY) return hit.v;
  const url = `https://api.census.gov/data/${YEAR}/acs/acs5?get=${VARS.join(',')}&for=block%20group:*&in=state:${fips.slice(0, 2)}%20county:${fips.slice(2)}%20tract:*&key=${encodeURIComponent(process.env.CENSUS_API_KEY)}`;
  const res = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(25000) });
  const rows = res.ok ? await res.json().catch(() => null) : null; // a bad key returns a web page
  if (!Array.isArray(rows)) throw new Error(`census figures failed (${res.status})`);
  const v = new Map(rows.slice(1).map((r) => [r.slice(VARS.length).join(''), parseRow(r)]));
  if (countyCache.size > 200) countyCache.clear();
  countyCache.set(fips, { at: Date.now(), v });
  return v;
}

async function shapes([x0, y0, x1, y1]) {
  const res = await fetch(SHAPES, {
    method: 'POST', cache: 'no-store', signal: AbortSignal.timeout(25000),
    body: new URLSearchParams({
      geometry: [x0, y0, x1, y1].join(','), geometryType: 'esriGeometryEnvelope', inSR: '4326', outSR: '4326',
      spatialRel: 'esriSpatialRelIntersects', outFields: 'GEOID', returnGeometry: 'true',
      maxAllowableOffset: '0.0001', geometryPrecision: '5', f: 'geojson',
    }),
  });
  const body = res.ok ? await res.json().catch(() => null) : null;
  if (!Array.isArray(body?.features)) throw new Error(`census shapes failed (${res.status})`);
  return body.features.filter((f) => f.geometry);
}

// routes: [{ id, zip, geometry }] -> { routeId: figures | null }
export async function censusFor(routes) {
  if (!process.env.CENSUS_API_KEY) throw new Error('CENSUS_API_KEY is not set');
  const need = routes.filter((r) => !routeCache.has(r.id));
  // Look up by ZIP, so scattered ZIPs don't pull in everything between them.
  const byZip = Map.groupBy(need, (r) => r.zip);
  const list = [...byZip.values()];
  const work = async () => {
    for (let part = list.pop(); part; part = list.pop()) {
      const boxes = part.map((r) => bbox(r.geometry));
      const found = await shapes([0, 1, 2, 3].map((i) => Math[i < 2 ? 'min' : 'max'](...boxes.map((b) => b[i]))));
      const counties = new Map();
      for (const c of new Set(found.map((f) => f.properties.GEOID.slice(0, 5)))) counties.set(c, await county(c));
      const groups = found.map((f) => ({ geometry: f.geometry, box: bbox(f.geometry), area: area(f.geometry), data: counties.get(f.properties.GEOID.slice(0, 5)).get(f.properties.GEOID) }));
      if (routeCache.size > 20000) routeCache.clear();
      for (const r of part) routeCache.set(r.id, estimateRoute(r.geometry, groups));
    }
  };
  await Promise.all([work(), work(), work(), work()]);
  return Object.fromEntries(routes.map((r) => [r.id, routeCache.get(r.id) ?? null]));
}
