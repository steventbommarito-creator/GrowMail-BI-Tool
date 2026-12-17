// Pure LDP date and area logic. Dates are YYYY-MM-DD strings.
const DAY = 86400000;
const ms = (d) => Date.parse(`${d}T00:00:00Z`);
export const addDays = (d, n) => new Date(ms(d) + n * DAY).toISOString().slice(0, 10);
export const weekday = (d) => new Date(ms(d)).getUTCDay();
export const sundayOf = (d) => addDays(d, -weekday(d));

export function todayET(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(now);
}

export function addBusinessDays(d, n) {
  let out = d;
  while (n > 0) {
    out = addDays(out, 1);
    const w = weekday(out);
    if (w !== 0 && w !== 6) n -= 1;
  }
  return out;
}

// Is this in-home week on sale today, and by which deadline? null = not offered.
export function sellingWindow(week, today, calendar) {
  const n = Math.round((ms(week) - ms(sundayOf(today))) / (7 * DAY));
  if (n <= 2) return null;
  if (n === 3 && weekday(today) >= 4) return null; // Thursday to Saturday
  const row = calendar.find((r) => r[0] === week);
  if (!row) return null; // past the end of the calendar
  const type = n <= 5 ? 'express' : 'standard';
  const deadline = type === 'express' ? row[2] : row[1];
  return deadline >= today ? { type, deadline } : null;
}

export function upcomingWeeks(today, count) {
  const s = sundayOf(today);
  return Array.from({ length: count }, (_, i) => addDays(s, 7 * (i + 2)));
}

// EDDM and Saturation mail the Thursday before the in-home week.
export const mailDateFor = (week) => addDays(week, -3);

/**
 * Split a selection for one week.
 * selected: [{ id, atz, homes }]; atzs: { code: { homes, ldp, routes: [{ id, homes }] } };
 * open: Set of ATZ codes available that week. LDP is sold by whole ATZ only.
 */
export function splitSelection(selected, atzs, open) {
  const byAtz = new Map();
  for (const r of selected) {
    const k = r.atz || '';
    if (!byAtz.has(k)) byAtz.set(k, []);
    byAtz.get(k).push(r);
  }
  const out = { ldp: [], partial: [], closed: [], rest: [], ldpQty: 0, restQty: 0, coveredHomes: 0, selectedHomes: 0 };
  for (const [code, routes] of byAtz) {
    const homes = routes.reduce((a, r) => a + r.homes, 0);
    out.selectedHomes += homes;
    const atz = code && atzs[code];
    if (atz?.ldp && atz.routes.length && open.has(code)) {
      const have = new Set(routes.map((r) => r.id));
      const missing = atz.routes.filter((r) => !have.has(r.id));
      if (!missing.length) {
        out.ldp.push(code);
        out.ldpQty += atz.homes; // the ATZ's own count, not the sum of its routes
        out.coveredHomes += homes;
        continue;
      }
      out.partial.push({ code, have: routes.length, total: atz.routes.length, missing: missing.map((r) => r.id), extraHomes: missing.reduce((a, r) => a + r.homes, 0) });
    } else if (atz?.ldp) {
      out.closed.push(code);
    }
    out.rest.push(...routes);
    out.restQty += homes;
  }
  out.coverage = out.selectedHomes ? out.coveredHomes / out.selectedHomes : 0;
  return out;
}

/**
 * "Do it for me": choose whole zones that reach the minimum in one week.
 * zones: [{ code, homes, dist, total, have, haveHomes }] where have is how many
 * of its routes the customer already picked. weeks: [{ week, type, open:Set }].
 * Keeps zones already finished, then finishes started ones, then adds the nearest.
 */
export function planZones(zones, weeks, min) {
  const plans = [];
  for (const w of weeks) {
    const open = zones.filter((z) => w.open.has(z.code) && z.homes > 0);
    const full = open.filter((z) => z.have && z.have === z.total);
    const started = open.filter((z) => z.have && z.have < z.total).sort((a, b) => b.have / b.total - a.have / a.total || a.dist - b.dist);
    const fresh = open.filter((z) => !z.have).sort((a, b) => a.dist - b.dist);
    let homes = full.reduce((a, z) => a + z.homes, 0);
    let added = [];
    for (const z of [...started, ...fresh]) {
      if (homes >= min) break;
      added.push(z); homes += z.homes;
    }
    if (homes < min) continue;
    // Drop anything that turned out not to be needed, farthest choice first.
    for (const z of [...added].reverse()) if (homes - z.homes >= min) { added = added.filter((x) => x !== z); homes -= z.homes; }
    const picked = [...full, ...added];
    plans.push({ week: w.week, type: w.type, codes: picked.map((z) => z.code), homes, kept: picked.reduce((a, z) => a + z.haveHomes, 0) });
  }
  // Keep the most of what the customer chose, then avoid express weeks, then go soonest.
  return plans.sort((a, b) => b.kept - a.kept || (a.type === 'express') - (b.type === 'express') || a.week.localeCompare(b.week));
}
