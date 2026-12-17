// Order builder logic. Everything here runs on the server.
import { createHash, randomBytes } from 'node:crypto';
import * as adc from './adc.js';
import { adminLevel, isLocal, store } from './store.js';
import { LDP_MIN, PRODUCT_NAMES } from './rules.js';
import { censusFor, CENSUS_LABEL } from './census.js';
import { priceOrder, floorViolations } from './pricing.js';
import { ROUTE_RE, ZIP_RE, LDP_SIZE, PRODUCTS, sizeSupports, minimumFor, lockProducts } from './rules.js';
import { addBusinessDays, addDays, mailDateFor, sellingWindow, splitSelection, todayET, upcomingWeeks, planZones } from './ldp.js';

const { AppError } = adc;
const MAX_ROUTES = 1500;
const WEEKS = 20;
const bad = (msg) => { throw new AppError(400, msg); };

async function getPlatform() {
  const p = await store().platform();
  p.config.minimums.LDP = Math.max(LDP_MIN, p.config.minimums.LDP ?? 0);
  return p;
}

export async function loadPartner(id) {
  const [platform, partners] = await Promise.all([getPlatform(), store().partners()]);
  const partner = partners.find((p) => p.id === id);
  if (!partner) throw new AppError(404, "This order builder doesn't exist.");
  if (partner.status !== 'active') throw new AppError(403, "This order builder isn't taking new orders right now.");
  return { platform: platform.config, platformVersion: platform.version, partner, config: { ...partner.config, products: lockProducts(partner.config.products) } };
}

const offered = (cfg, product) => cfg.products[product].enabled;
const activeSizes = (c) => c.platform.sizes.filter((s) => s.active && c.config.sizes.includes(s.id));
const supports = (c, size, product) => offered(c.config, product) && sizeSupports(size, product) && !!c.config.sell[product]?.rates?.[size.id];

// What the browser gets. No cost, floor or wholesale values.
export async function publicConfig(id) {
  const c = await loadPartner(id);
  return {
    id, name: c.partner.name, theme: c.config.theme, button: c.config.button,
    mapKey: c.platform.google_maps_key || null,
    sizes: activeSizes(c).map((s) => ({ ...s, products: PRODUCTS.filter((p) => supports(c, s, p)) })).filter((s) => s.products.length),
    ldp: offered(c.config, 'LDP') && c.config.sizes.includes(LDP_SIZE), ldpSize: LDP_SIZE, ldpMin: minimumFor('LDP', c.platform, c.config), quoteDays: c.platform.quote_days,
  };
}

const codesOk = (v, max) => Array.isArray(v) && v.length <= max && v.every((c) => typeof c === 'string' && /^[A-Z0-9]{5,12}$/.test(c));

export async function searchArea(body) {
  let routes, center = null;
  if (body.atzs) {
    if (!codesOk(body.atzs, 60) || !body.atzs.length) bad('Unknown zone.');
    routes = await adc.routesByAtz(body.atzs);
  } else if (body.zips) {
    const zips = [...new Set(body.zips)];
    if (!zips.length || zips.length > 200 || !zips.every((z) => typeof z === 'string' && ZIP_RE.test(z))) bad('Enter up to 200 five-digit ZIP codes.');
    routes = await adc.routesByZips(zips);
  } else {
    const miles = Number(body.miles);
    if (!(miles > 0 && miles <= 20)) bad('Choose a distance up to 20 miles.');
    if (body.point) {
      // A suggestion the customer picked already has its location. These bounds cover the US and Puerto Rico.
      const { lat, lon } = body.point;
      if (!(lat > 17 && lat < 72 && lon > -180 && lon < -65)) bad('Choose a place in the United States.');
      center = { lat, lon };
    } else {
      const address = String(body.address ?? '').trim().slice(0, 200);
      if (address.length < 3) bad('Enter an address, ZIP code or city.');
      center = await adc.geocode(address);
    }
    routes = await adc.routesByWkt(adc.circleWkt(center, miles));
  }
  if (!routes.length) throw new AppError(404, 'No carrier routes were found there. Try another ZIP code or a wider distance.');
  if (routes.length > 4000) throw new AppError(413, 'That area has more than 4,000 routes. Try a smaller distance or fewer ZIP codes.');
  const codes = [...new Set(routes.filter((r) => r.ldp).map((r) => r.atz))];
  const atzs = codes.length && codes.length <= 300 ? await adc.atzShapes(codes).catch(() => []) : [];
  return { routes, atzs, center };
}

export async function demographics({ routes }) {
  if (!Array.isArray(routes) || !routes.length || routes.length > 500 || !routes.every((r) => typeof r === 'string' && ROUTE_RE.test(r))) bad('Those routes are not valid.');
  const found = await adc.routesByIds([...new Set(routes)]);
  try {
    return { source: CENSUS_LABEL, routes: await censusFor(found) };
  } catch (e) {
    console.error('amp census:', e.message);
    throw new AppError(503, "Census demographics aren't available right now.");
  }
}

// Load what one selection needs: route facts, ATZ membership, LDP weeks.
async function context(id, routeIds, { skipCache = false } = {}) {
  const c = await loadPartner(id);
  if (!Array.isArray(routeIds) || !routeIds.length) bad('Choose at least one route.');
  if (routeIds.length > MAX_ROUTES) bad(`Choose up to ${MAX_ROUTES.toLocaleString()} routes per order.`);
  if (!routeIds.every((r) => typeof r === 'string' && ROUTE_RE.test(r))) bad('One of those routes is not valid.');
  const ids = [...new Set(routeIds)];
  const selected = await adc.routeProps(ids);
  if (selected.length !== ids.length) bad("Some of those routes don't exist any more. Search the area again.");

  const today = todayET();
  const weeks = upcomingWeeks(today, WEEKS);
  let atzs = {}, open = new Map(), ldpDown = false;
  if (offered(c.config, 'LDP')) {
    const codes = [...new Set(selected.filter((r) => r.ldp).map((r) => r.atz))];
    if (codes.length) {
      try {
        [atzs, open] = await Promise.all([adc.atzInfo(codes), adc.availability(codes, weeks[0], weeks.at(-1), { skipCache })]);
      } catch (e) {
        console.error('amp availability:', e.message);
        ldpDown = true; atzs = {}; open = new Map(); // never assume available
      }
    }
  }
  return { ...c, selected, atzs, open, ldpDown, today, weeks };
}

function weekInfo(ctx, week, selected = ctx.selected) {
  const window = sellingWindow(week, ctx.today, ctx.platform.calendar);
  const split = splitSelection(selected, ctx.atzs, window ? ctx.open.get(week) ?? new Set() : new Set());
  const mail = mailDateFor(week);
  const mailable = (p) => offered(ctx.config, p) && mail >= addBusinessDays(ctx.today, ctx.platform.lead_days[p]);
  return { week, window, split, mail, mailable };
}

const num = (v) => v.toLocaleString('en-US');

// Build one product's card for a selection, size and week.
function makeCard(ctx, key, size, info) {
  const { split, window } = info;
  const ldpOn = offered(ctx.config, 'LDP');
  const no = (reason, fixes = []) => ({ key, eligible: false, reason, fixes });
  const sizeFix = (product) => {
    const s = activeSizes(ctx).find((x) => supports(ctx, x, product));
    return s ? [{ label: `Switch to ${s.label}`, size: s.id }] : [];
  };
  const firstMail = () => ctx.weeks.find((w) => weekInfo(ctx, w).mailable(key === 'BLEND' ? 'SATURATION' : key));
  const meets = (product, qty) => {
    const min = minimumFor(product, ctx.platform, ctx.config);
    return qty >= min ? null : `needs at least ${num(min)} homes. You have ${num(qty)}, so add ${num(min - qty)} more.`;
  };
  const ids = (list) => list.map((r) => r.id);
  const atzRoutes = (codes) => codes.flatMap((c) => ids(ctx.atzs[c].routes));
  const satPortion = (routes, qty) => ({ product: 'SATURATION', sizeId: size.id, qty, routes: ids(routes), mail_date: info.mail });
  const ldpPortion = () => ({
    product: 'LDP', sizeId: size.id, qty: split.ldpQty, express: window.type === 'express',
    routes: atzRoutes(split.ldp), atzs: split.ldp.map((code) => ({ code, homes: ctx.atzs[code].homes })),
    in_home_week: info.week, proof_deadline: window.deadline,
  });
  let portions;

  if (key === 'EDDM' || key === 'SATURATION') {
    const name = key === 'EDDM' ? 'EDDM' : 'Saturation';
    if (!offered(ctx.config, key)) return null;
    if (!supports(ctx, size, key)) return no(key === 'EDDM' && !sizeSupports(size, 'EDDM') ? `USPS doesn't accept ${size.label} for EDDM.` : `${name} isn't offered at ${size.label}.`, sizeFix(key));
    if (!info.mailable(key)) { const w = firstMail(); return no("There isn't enough time to print and mail for that week.", w ? [{ label: 'Use the earliest week', week: w }] : []); }
    const short = meets(key, split.selectedHomes);
    if (short) return no(`${name} ${short}`);
    portions = [key === 'EDDM' ? { ...satPortion(ctx.selected, split.selectedHomes), product: 'EDDM' } : satPortion(ctx.selected, split.selectedHomes)];
  } else {
    if (!ldpOn) return null;
    const blend = key === 'BLEND';
    const p = ctx.config.products;
    if (blend && !(p.LDP.allow_blend && p.SATURATION.allow_blend && supports(ctx, { id: LDP_SIZE }, 'SATURATION') && ctx.config.sizes.includes(LDP_SIZE))) return null;
    if (ctx.ldpDown) return blend ? null : no("Discount Zones can't be checked right now. EDDM and Saturation still work.");
    if (!Object.values(ctx.atzs).some((a) => a.ldp)) return blend ? null : no("There's no Discount Zone in this area.");
    if (size.id !== LDP_SIZE) return blend ? null : no('Discount Zone mail is only printed at 8.375 × 5.5.', sizeFix('LDP'));
    const anyOpen = split.ldp.length || split.partial.length;
    if (!window || !anyOpen) return blend ? null : no("No Discount Zone here is open that week.");
    if (!split.ldp.length) return blend ? null : no('A Discount Zone needs every route in the zone, and none of yours is complete.');
    const short = meets('LDP', split.ldpQty);
    if (short) return blend ? null : no(`A Discount Zone ${short}`);
    if (blend) {
      if (!split.rest.length) return null;
      if (!info.mailable('SATURATION')) return no("There isn't enough time to mail the Saturation part for that week.");
      const restShort = meets('SATURATION', split.restQty);
      if (restShort) return no(`The Saturation part ${restShort}`, [{ label: `Drop those ${split.rest.length} routes`, remove: ids(split.rest) }]);
      portions = [ldpPortion(), satPortion(split.rest, split.restQty)];
    } else {
      if (split.rest.length) return no(`Discount Zones cover ${num(split.coveredHomes)} of your ${num(split.selectedHomes)} homes that week.`, [{ label: 'Keep only the Discount Zone homes', remove: ids(split.rest) }]);
      portions = [ldpPortion()];
    }
  }
  const price = priceOrder(portions, ctx.platform, ctx.config);
  if (!price.ok) return no(price.reason);
  const homes = portions.reduce((a, x) => a + x.qty, 0);
  return { key, eligible: true, homes, total_cents: price.total_cents, price };
}

const publicPortion = (p) => ({
  product: p.product, sizeId: p.sizeId, qty: p.qty, routes: p.routes.length, atzs: p.atzs?.map((a) => a.code),
  mail_date: p.mail_date, in_home_week: p.in_home_week, proof_deadline: p.proof_deadline, express: p.express || undefined,
  arrives: p.mail_date ? [addDays(p.mail_date, 2), addDays(p.mail_date, 9)] : [p.in_home_week, addDays(p.in_home_week, 6)],
  sell_cents: p.price.sell_cents,
  lines: p.price.lines.map((l) => ({ type: l.type, qty: l.qty, rate: l.sell, amount_cents: l.sell_cents })),
});
function publicCard(c) {
  if (!c?.eligible) return c;
  return { key: c.key, eligible: true, homes: c.homes, total_cents: c.total_cents, portions: c.price.portions.map(publicPortion) };
}

const CARD_KEYS = ['LDP', 'BLEND', 'EDDM', 'SATURATION'];

function sizeOf(ctx, sizeId) {
  return activeSizes(ctx).find((s) => s.id === sizeId) ?? bad("That size isn't offered.");
}

// Every option for every week, so the calendar can show prices side by side.
export async function calendarFor({ partner, routes, sizeId }) {
  const ctx = await context(partner, routes);
  const size = sizeOf(ctx, sizeId);
  // A product that can't use the chosen size is priced at the first one it can,
  // so every product can be compared. The card says which size it is.
  const zoneSize = activeSizes(ctx).find((s) => s.id === LDP_SIZE);
  const sizeFor = (k) => (k === 'BLEND' || k === 'LDP' ? zoneSize : supports(ctx, size, k) ? size : activeSizes(ctx).find((s) => supports(ctx, s, k))) ?? size;
  const weeks = ctx.weeks.map((week) => {
    const info = weekInfo(ctx, week);
    const cards = CARD_KEYS.map((k) => { const s = sizeFor(k); const card = publicCard(makeCard(ctx, k, s, info)); return card && { ...card, sizeId: s.id }; }).filter(Boolean);
    // What would finishing each partly selected zone do to the price?
    const complete = !zoneSize ? [] : info.split.partial.sort((x, y) => x.extraHomes - y.extraHomes).slice(0, 4).map((p) => {
      const add = new Set(p.missing);
      const grown = { ...ctx, selected: [...ctx.selected, ...ctx.atzs[p.code].routes.filter((r) => add.has(r.id)).map((r) => ({ ...r, atz: p.code }))] };
      const after = weekInfo(grown, week);
      const best = ['LDP', 'BLEND'].map((k) => makeCard(grown, k, zoneSize, after)).find((x) => x?.eligible);
      return best && { code: p.code, missing: p.missing, extraHomes: p.extraHomes, total_cents: best.total_cents, homes: best.homes, key: best.key };
    }).filter(Boolean);
    return { week, express: info.window?.type === 'express', cards, complete };
  });
  return { weeks, ldpDown: ctx.ldpDown, today: ctx.today };
}

// Work out the easiest way into a Discount Zone from where the customer is now.
// Only suggests: nothing changes until they press the button.
export async function unlock({ partner, routes = [], zones = [], center }) {
  const c = await loadPartner(partner);
  if (!offered(c.config, 'LDP') || !c.config.sizes.includes(LDP_SIZE)) return { status: 'none' };
  if (!Array.isArray(routes) || routes.length > MAX_ROUTES || !routes.every((r) => typeof r === 'string' && ROUTE_RE.test(r))) bad('Those routes are not valid.');
  if (!codesOk(zones, 300)) bad('Those zones are not valid.');
  if (!Array.isArray(center) || center.length !== 2 || !center.every(Number.isFinite) || Math.abs(center[1]) > 75) bad('That area is not valid.');

  const min = minimumFor('LDP', c.platform, c.config);
  const picked = routes.length ? await adc.routeProps([...new Set(routes)]) : [];
  const mine = Map.groupBy(picked.filter((r) => r.ldp), (r) => r.atz);
  const codes = new Set([...mine.keys(), ...zones]);
  if (!codes.size) return { status: 'none' };

  const today = todayET();
  const all = upcomingWeeks(today, WEEKS);
  const onSale = all.map((week) => ({ week, window: sellingWindow(week, today, c.platform.calendar) })).filter((w) => w.window);
  const look = async () => {
    const info = Object.values(await adc.atzInfo([...codes])).filter((z) => z.ldp && z.at && z.routes.length);
    const list = info.map((z) => {
      const own = mine.get(z.code) ?? [];
      const dist = Math.hypot((z.at[0] - center[0]) * Math.cos((center[1] * Math.PI) / 180), z.at[1] - center[1]) * 69;
      return { code: z.code, homes: z.homes, dist, total: z.routes.length, have: own.length, haveHomes: own.reduce((a, r) => a + r.homes, 0), ids: z.routes.map((r) => r.id) };
    }).sort((a, b) => !!b.have - !!a.have || a.dist - b.dist).slice(0, 80);
    const open = await adc.availability(list.map((z) => z.code), all[0], all.at(-1));
    return { list, plans: planZones(list, onSale.map((w) => ({ week: w.week, type: w.window.type, open: open.get(w.week) ?? new Set() })), min) };
  };

  let found;
  try {
    found = await look();
    for (const miles of [6, 12]) {
      if (found.plans.length) break;
      (await adc.zonesNear(center, miles)).forEach((z) => codes.add(z));
      found = await look();
    }
  } catch (e) {
    console.error('amp unlock:', e.message);
    return { status: 'down', min };
  }
  const current = found.list.filter((z) => z.have === z.total).reduce((a, z) => a + z.homes, 0);

  const size = c.platform.sizes.find((s) => s.id === LDP_SIZE);
  for (const plan of found.plans.slice(0, 3)) {
    const chosen = new Set(plan.codes);
    const zoneRoutes = found.list.filter((z) => chosen.has(z.code)).flatMap((z) => z.ids);
    const inZones = new Set(zoneRoutes);
    const rest = picked.filter((r) => !inZones.has(r.id)).map((r) => r.id);
    // Keep the customer's other routes as Saturation if that works, otherwise leave them out.
    for (const key of rest.length ? ['BLEND', 'LDP'] : ['LDP']) {
      const ids = key === 'BLEND' ? [...zoneRoutes, ...rest] : zoneRoutes;
      const ctx = await context(partner, ids);
      const info = weekInfo(ctx, plan.week);
      const card = makeCard(ctx, key, size, info);
      if (!card?.eligible) continue;
      const other = makeCard(ctx, 'SATURATION', size, info);
      const had = new Set(routes);
      const added = ids.filter((r) => !had.has(r)).length;
      const dropped = key === 'BLEND' ? 0 : rest.length;
      return {
        status: !added && !dropped ? 'ready' : 'possible', min, current, key, week: plan.week, express: plan.type === 'express',
        zones: found.list.filter((z) => chosen.has(z.code)).map((z) => ({ code: z.code, homes: z.homes, isNew: z.have < z.total, routes: z.ids })),
        routes: ids, added, dropped, zoneHomes: plan.homes, homes: card.homes, total_cents: card.total_cents,
        saves_cents: other?.eligible ? Math.max(0, other.total_cents - card.total_cents) : 0,
      };
    }
  }
  return { status: 'short', min, current };
}

export async function createQuote({ partner, routes, sizeId, week, key }, user) {
  const ctx = await context(partner, routes, { skipCache: true });
  if (!CARD_KEYS.includes(key) || !ctx.weeks.includes(week)) bad('Choose an option first.');
  const card = makeCard(ctx, key, sizeOf(ctx, sizeId), weekInfo(ctx, week));
  if (!card?.eligible) throw new AppError(409, card?.reason ?? "That option isn't available any more.");
  const portions = card.price.portions.map(({ price, ...p }, i) => ({ id: `por_${i + 1}`, ...p, price, fulfilled_by: ctx.config.products[p.product].fulfillment }));
  const all = portions.flatMap((p) => p.routes);
  if (new Set(all).size !== all.length) throw new AppError(500, "A route ended up in two parts of this order, so it wasn't saved.");
  const row = await store().addQuote({
    partner_id: partner, total_cents: card.total_cents, created_by: user,
    expires_at: new Date(Date.now() + ctx.platform.quote_days * 86400000).toISOString(),
    snapshot: {
      key, sizeId, week, portions, total_cents: card.total_cents, wholesale_cents: card.price.wholesale_cents, cost_cents: card.price.cost_cents,
      counts_source: 'ADC map data', counted_at: new Date().toISOString(), versions: { platform: ctx.platformVersion, partner: ctx.partner.version },
    },
  });
  return { id: row.id, expires_at: row.expires_at, total_cents: row.total_cents, key, portions: portions.map(publicPortion) };
}

const hash = (t) => createHash('sha256').update(t).digest('hex');
const UUID = /^[0-9a-f-]{36}$/i;

// Text a customer typed: one line, no control characters.
const line = (v, max) => String(v ?? '').replace(/[\p{Cc}\p{Cf}]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

export async function handoff({ quoteId, campaign }, only = null) {
  if (!UUID.test(quoteId ?? '')) bad('That quote was not found.');
  const quote = await store().quote(quoteId);
  if (!quote || (only && quote.partner_id !== only)) throw new AppError(404, 'That quote was not found.');
  const name = line(campaign, 80);
  if (!name) bad('Give your campaign a name.');
  if (quote.expires_at < new Date().toISOString()) throw new AppError(410, 'This quote has expired. Build a new one to see current prices.');
  const c = await loadPartner(quote.partner_id);
  const s = quote.snapshot;
  const ldp = s.portions.find((p) => p.product === 'LDP');
  if (ldp) {
    const codes = ldp.atzs.map((a) => a.code);
    let open;
    try { open = await adc.availability(codes, ldp.in_home_week, ldp.in_home_week, { skipCache: true }); } catch { throw new AppError(503, "Discount Zones can't be checked right now. Try again in a few minutes."); }
    const set = open.get(ldp.in_home_week) ?? new Set();
    if (!sellingWindow(ldp.in_home_week, todayET(), c.platform.calendar) || codes.some((x) => !set.has(x))) throw new AppError(409, 'That Discount Zone week just sold out for part of your area. Go back and choose another price.', { soldOut: true });
  }
  const token = `ho_${randomBytes(24).toString('base64url')}`;
  try {
    await store().placeOrder({
      quote, hash: hash(token), wholesale: s.wholesale_cents, minutes: c.platform.hold_minutes, campaign: name,
      portions: s.portions.map((p) => ({ ...p, status: 'pending' })),
      holds: ldp ? ldp.atzs.map((a) => ({ geocode: a.code, week_of: ldp.in_home_week })) : [],
      routes: s.portions.flatMap((p) => p.routes.map((zipcrid) => ({ portion: p.id, zipcrid }))),
    });
  } catch (e) {
    if (e.message === 'held') throw new AppError(409, 'Someone else is checking out with that Discount Zone and week. Choose another week, or try again in an hour.', { soldOut: true });
    throw e;
  }
  // Only ever the address saved in admin, never one the page supplies.
  const saved = c.config.embed?.checkout_url;
  if (!saved) return { redirect: `/amp/checkout?handoff=${token}`, mock: true };
  const url = new URL(saved);
  url.searchParams.set('handoff', token);
  return { redirect: url.href };
}

async function claimed(token) {
  const o = /^ho_[\w-]{32}$/.test(token ?? '') ? await store().orderByHash(hash(token)) : null;
  if (!o) throw new AppError(404, "This checkout link isn't valid.");
  return o;
}

export async function checkoutView(token) {
  const o = await claimed(token);
  const partner = (await store().partners()).find((p) => p.id === o.partner_id);
  return {
    id: o.id, order_number: orderNumber(o), campaign_name: o.campaign_name, status: o.status, total_cents: o.total_cents, expired: o.status === 'handed_off' && o.handoff_expires_at < new Date().toISOString(),
    partner: { id: partner.id, name: partner.name, theme: partner.config.theme }, portions: o.portions.map(publicPortion),
  };
}

const step = (o, to, who) => [...(o.history ?? []), { at: new Date().toISOString(), from: o.status, to, who }];

export const orderNumber = (o) => `GM-${o.order_number}`;

// Mark an order paid and make its zone hold permanent. If money arrived but
// something is off, flag it for a person and don't release production.
async function settle(o, payment, problem, who) {
  const need = o.portions.filter((p) => p.product === 'LDP').flatMap((p) => p.atzs).length;
  const held = need && !problem ? await store().setHolds(o.id, { expires_at: null }) : [];
  const why = problem ?? (held.length === need ? null : 'zone_taken');
  const portions = o.portions.map((p) => ({ ...p, status: why ? 'action_required' : p.product === 'LDP' ? 'held' : 'pending' }));
  const status = why ? 'action_required' : 'customer_paid';
  const saved = await store().updateOrder(o.id, 'handed_off', { status, portions, payment: { ...payment, ...(why && { problem: why }) }, history: step(o, status, who) });
  if (saved) await store().audit({ actor: who, action: 'order.paid', target: orderNumber(o), after: { status, problem: why, partner_order_id: payment.partner_order_id } });
  return saved ?? store().order(o.id);
}

const lapsed = (o) => o.status === 'handed_off' && o.handoff_expires_at < new Date().toISOString();

// The mock checkout stands in for a reseller's page. Nothing is charged.
export async function mockPay(token, user) {
  const o = await claimed(token);
  if (lapsed(o)) throw new AppError(410, 'This checkout link has expired. Go back and start checkout again.');
  if (o.status === 'handed_off') await settle(o, { partner_order_id: 'MOCK', amount_cents: o.total_cents, currency: 'USD', paid_at: new Date().toISOString() }, null, user);
  return checkoutView(token);
}

// ─── public embed ───────────────────────────────────────────────────────────
export const EMBED_KEY_RE = /^pk_live_[a-z0-9_]{8,64}$/;
export async function embedPartner(key) {
  const p = EMBED_KEY_RE.test(key ?? '') ? await store().partnerByKey(key) : null;
  if (!p) throw new AppError(404, "This order builder doesn't exist.");
  return p;
}

// ─── reseller API ───────────────────────────────────────────────────────────
export async function apiKey(header) {
  const key = /^Bearer (sk_live_[\w-]{43})$/.exec(header ?? '')?.[1];
  const row = key ? await store().apiKeyByHash(hash(key)) : null;
  if (row && !(Date.parse(row.last_used_at) > Date.now() - 60000)) await store().touchApiKey(row.id);
  return row;
}

// What a reseller's server gets. It includes what they owe us, never our cost.
function apiOrder(o) {
  return {
    id: o.id, order_number: orderNumber(o), campaign_name: o.campaign_name, status: o.status, created_at: o.created_at,
    currency: 'USD', customer_total_cents: o.total_cents, wholesale_due_cents: o.wholesale_cents,
    payment: o.payment ?? null,
    portions: o.portions.map((p) => ({
      id: p.id, product: p.product, product_name: PRODUCT_NAMES[p.product], status: p.status, fulfilled_by: p.fulfilled_by,
      size: p.sizeId, quantity: p.qty, in_home_week: p.in_home_week, proof_deadline: p.proof_deadline, mail_date: p.mail_date,
      zones: p.atzs?.map((a) => a.code), routes: p.routes, total_cents: p.price.sell_cents,
      lines: p.price.lines.map((l) => ({ type: l.type, quantity: l.qty, amount_cents: l.sell_cents })),
    })),
  };
}
async function apiOwned(key, id) {
  const o = UUID.test(id ?? '') ? await store().order(id) : null;
  if (!o || o.partner_id !== key.partner_id) throw new AppError(404, 'Order not found.');
  return o;
}
export async function apiClaim(key, token) {
  const o = /^ho_[\w-]{32}$/.test(token ?? '') ? await store().orderByHash(hash(token)) : null;
  if (!o || o.partner_id !== key.partner_id) throw new AppError(404, 'Handoff not found.');
  if (lapsed(o)) throw new AppError(410, 'This handoff has expired. Send the customer back to the builder.');
  return apiOrder(o);
}
export const apiGetOrder = async (key, id) => apiOrder(await apiOwned(key, id));

// Safe to repeat: the same partner_order_id always returns the same order.
export async function apiPayment(key, id, b) {
  const o = await apiOwned(key, id);
  if (!['paid', 'failed'].includes(b.status)) bad('status must be "paid" or "failed".');
  const ref = line(b.partner_order_id, 80);
  if (!ref) bad('partner_order_id is required.');
  if (!Number.isInteger(b.amount_cents) || b.amount_cents < 0) bad('amount_cents must be a whole number of cents.');
  if (typeof b.currency !== 'string') bad('currency is required, such as "USD".');
  const paidAt = b.paid_at == null ? new Date() : new Date(b.paid_at);
  if (Number.isNaN(+paidAt)) bad('paid_at must be a date and time.');
  const who = `api:${key.prefix}`;
  const repeat = (x) => { if (x.payment?.partner_order_id === ref) return apiOrder(x); throw new AppError(409, `This order is already ${x.status}, so the payment wasn't recorded.`); };
  if (o.status !== 'handed_off') return repeat(o);
  if (b.status === 'failed') {
    await store().audit({ actor: who, action: 'order.payment_failed', target: orderNumber(o), after: { partner_order_id: ref } });
    return apiOrder(o);
  }
  const quote = await store().quote(o.quote_id);
  const problem = b.amount_cents !== o.total_cents || b.currency.toUpperCase() !== 'USD' ? 'amount_mismatch'
    : quote.expires_at < new Date().toISOString() ? 'quote_expired' : null;
  const payment = { partner_order_id: ref, partner_customer_id: line(b.partner_customer_id, 80) || undefined, amount_cents: b.amount_cents, currency: b.currency.toUpperCase().slice(0, 8), paid_at: paidAt.toISOString() };
  return repeat(await settle(o, payment, problem, who));
}

// ─── admin ──────────────────────────────────────────────────────────────────
export async function adminState(user) {
  const [platform, partners, orders, audit, keys] = await Promise.all([getPlatform(), store().partners(), store().orders(), store().auditLog(),
    adminLevel(user) === 'admin' ? store().apiKeys() : null]);
  return {
    platform, partners: partners.map((p) => ({ ...p, config: { ...p.config, embed: embedOf(p.config) } })), audit, keys,
    orders: orders.map((o) => ({
      id: o.id, order_number: orderNumber(o), campaign_name: o.campaign_name, payment: o.payment, partner_id: o.partner_id, status: o.status, total_cents: o.total_cents, wholesale_cents: o.wholesale_cents, created_at: o.created_at,
      portions: o.portions.map((p) => ({ id: p.id, product: p.product, qty: p.qty, sizeId: p.sizeId, status: p.status, atzs: p.atzs?.map((a) => a.code), in_home_week: p.in_home_week, proof_deadline: p.proof_deadline, mail_date: p.mail_date, confirmation: p.confirmation, fulfilled_by: p.fulfilled_by })),
    })),
  };
}

const isRate = (v) => Number.isInteger(v) && v >= 0 && v <= 100e6;
const isCount = (v) => Number.isInteger(v) && v >= 0 && v <= 1e7;
function cleanTable(t, sizeIds) {
  const breaks = t?.breaks;
  if (!Array.isArray(breaks) || !breaks.length || breaks.length > 12 || !breaks.every((b, i) => isCount(b) && b >= 1 && (!i || b > breaks[i - 1]))) bad('Quantity breaks must be whole numbers that go up from left to right.');
  const rates = {};
  for (const id of sizeIds) {
    const row = t.rates?.[id];
    if (!row || row.every((v) => v == null)) continue;
    if (row.length !== breaks.length || !row.every((v) => v === null || (isRate(v) && v > 0))) bad('Every price must be more than $0, or blank if not offered.');
    rates[id] = row;
  }
  return { breaks, rates };
}
const cleanTables = (t, ids) => Object.fromEntries(PRODUCTS.map((p) => [p, cleanTable(t?.[p], ids)]));
const rate = (v, name) => (isRate(v) ? v : bad(`${name} must be a dollar amount.`));
const count = (v, name) => (isCount(v) ? v : bad(`${name} must be a whole number.`));
const conflict = () => { throw new AppError(409, 'Someone else saved changes first. Reload the page and try again.'); };

const embedOf = (c) => ({ domains: c.embed?.domains ?? [], checkout_url: c.embed?.checkout_url ?? '' });
const localHost = (u) => isLocal() && u.protocol === 'http:' && u.hostname === 'localhost';
function webAddress(v, name) {
  let u;
  try { u = new URL(String(v).trim()); } catch { bad(`${name} must be a full web address, starting with https://.`); }
  if ((u.protocol !== 'https:' && !localHost(u)) || u.username || u.password || !(u.hostname.includes('.') || localHost(u))) bad(`${name} must be a full web address, starting with https://.`);
  return u;
}
function cleanEmbed(x) {
  const domains = [...new Set((x?.domains ?? []).map((d) => String(d).trim()).filter(Boolean).map((d) => webAddress(d, 'Each approved website').origin))];
  if (domains.length > 20) bad('Approve up to 20 websites.');
  const checkout = String(x?.checkout_url ?? '').trim();
  if (domains.length && !checkout) bad('Add the checkout address before approving websites.');
  return { domains, checkout_url: checkout ? webAddress(checkout, 'The checkout address').href : '' };
}

export async function createApiKey({ partner, label }, user) {
  const p = (await store().partners()).find((x) => x.id === partner);
  if (!p) throw new AppError(404, 'Partner not found.');
  const name = line(label, 60);
  if (!name) bad('Give the key a name, such as "Website".');
  if ((await store().apiKeys()).filter((k) => k.partner_id === p.id && !k.revoked_at).length >= 5) bad('Revoke a key first. Each partner can have five.');
  const key = `sk_live_${randomBytes(32).toString('base64url')}`;
  const row = await store().addApiKey({ partner_id: p.id, label: name, prefix: `${key.slice(0, 12)}…${key.slice(-4)}`, key_hash: hash(key), created_by: user });
  await store().audit({ actor: user, action: 'api_key.created', target: p.id, after: { label: name, prefix: row.prefix } });
  return { ...row, key }; // the only time the key leaves the server
}
export async function revokeApiKey({ id }, user) {
  const row = UUID.test(id ?? '') ? await store().revokeApiKey(id) : null;
  if (!row) throw new AppError(404, 'That key is already revoked.');
  await store().audit({ actor: user, action: 'api_key.revoked', target: row.partner_id, after: { prefix: row.prefix } });
  return { ok: true };
}

export async function savePartner({ id, version, name, status, config: x }, user) {
  const [platform, partners] = await Promise.all([getPlatform(), store().partners()]);
  const before = partners.find((p) => p.id === id);
  if (!before) throw new AppError(404, 'Partner not found.');
  const known = platform.config.sizes.map((s) => s.id);
  const pick = (v, list) => (list.includes(v) ? v : bad('That setting is not valid.'));
  const base = (p) => ({ enabled: !!x.products[p].enabled, fulfillment: pick(x.products[p].fulfillment, ['platform', 'partner']), enforce_floor: !!x.products[p].enforce_floor });
  const sat = x.products.SATURATION;
  const color = (v) => (/^#[0-9a-f]{6}$/i.test(v) ? v : bad('Colors must look like #1A2B3C.'));
  const config = {
    products: lockProducts({
      EDDM: base('EDDM'),
      SATURATION: { ...base('SATURATION'), list_download: !!sat.list_download, list_mode: pick(sat.list_mode, ['platform', 'own']), allow_blend: !!sat.allow_blend },
      LDP: { ...base('LDP'), allow_blend: !!x.products.LDP.allow_blend },
    }),
    sizes: known.filter((s) => x.sizes.includes(s)),
    sell: cleanTables(x.sell, known),
    postage: { EDDM: rate(x.postage.EDDM, 'EDDM postage'), SATURATION: rate(x.postage.SATURATION, 'Saturation postage') },
    list_fee: rate(x.list_fee, 'List fee'), express: rate(x.express, 'Express surcharge'),
    minimums: Object.fromEntries(PRODUCTS.filter((p) => x.minimums?.[p] != null).map((p) => [p, count(x.minimums[p], 'Minimums')])),
    button: String(x.button ?? '').trim().slice(0, 40) || 'Continue to checkout',
    theme: { ...Object.fromEntries(['primary', 'accent', 'route', 'selected', 'atz', 'ldp'].map((k) => [k, color(x.theme[k])])), radius: Math.min(24, count(x.theme.radius, 'Corner radius')) },
  };
  config.embed = cleanEmbed(x.embed);
  // These decide where customers and their orders go, so staff can't change them.
  if (adminLevel(user) !== 'admin' && JSON.stringify(config.embed) !== JSON.stringify(embedOf(before.config))) throw new AppError(403, 'Only an admin can change the website embed settings.');
  if (!config.sizes.length) bad('Offer at least one size.');
  const violations = floorViolations(platform.config, config);
  if (violations.length) throw new AppError(422, `${violations.length} price${violations.length > 1 ? 's are' : ' is'} below wholesale.`, { violations });
  const fields = { name: String(name ?? '').trim().slice(0, 80) || before.name, status: pick(status, ['active', 'suspended']), config };
  const saved = (await store().savePartner(id, fields, version, user)) ?? conflict();
  await store().audit({ actor: user, action: 'partner.saved', target: id, before: { name: before.name, status: before.status, config: before.config }, after: fields });
  return saved;
}

export async function savePlatform({ version, config: x }, user) {
  const { config: old } = await getPlatform();
  const ids = old.sizes.map((s) => s.id);
  const key = String(x.google_maps_key ?? '').trim();
  if (key && !/^[\w-]{20,80}$/.test(key)) bad("That doesn't look like a Google Maps key.");
  const per = (o, list, fn, name) => Object.fromEntries(list.map((p) => [p, fn(o?.[p], name)]));
  const config = {
    ...old,
    google_maps_key: key,
    sizes: old.sizes.map((s) => ({ ...s, active: !!x.sizes.find((y) => y.id === s.id)?.active })),
    minimums: per(x.minimums, PRODUCTS, count, 'Minimums'),
    lead_days: per(x.lead_days, ['EDDM', 'SATURATION'], count, 'Lead times'),
    cost: cleanTables(x.cost, ids), floor: cleanTables(x.floor, ids),
    postage: per(x.postage, ['EDDM', 'SATURATION'], rate, 'Postage'),
    list_fee: per(x.list_fee, ['cost', 'floor'], rate, 'List fee'), express: per(x.express, ['cost', 'floor'], rate, 'Express surcharge'),
    hold_minutes: Math.min(1440, Math.max(5, count(x.hold_minutes, 'Hold time'))), quote_days: Math.min(60, Math.max(1, count(x.quote_days, 'Quote length'))),
  };
  if (config.minimums.LDP < LDP_MIN) bad(`The Discount Zone minimum can't go below ${LDP_MIN.toLocaleString('en-US')} homes.`);
  const saved = (await store().savePlatform(config, version, user)) ?? conflict();
  const redact = ({ google_maps_key, ...c }) => ({ ...c, google_maps_key: google_maps_key ? 'set' : '' });
  await store().audit({ actor: user, action: 'platform.saved', target: 'platform', before: redact(old), after: redact(config) });
  // Prices now under the new floor are charged at the floor until the partner edits them.
  const affected = (await store().partners()).map((p) => ({ id: p.id, name: p.name, count: floorViolations(config, p.config).length })).filter((p) => p.count);
  return { ...saved, affected };
}

async function orderFor(id) {
  const o = UUID.test(id ?? '') ? await store().order(id) : null;
  return o ?? (() => { throw new AppError(404, 'Order not found.'); })();
}

// Look at Valassis availability again before staff book in the current system.
export async function recheckOrder({ id }) {
  const o = await orderFor(id);
  const ldp = o.portions.find((p) => p.product === 'LDP') ?? bad('This order has no Discount Zone mail.');
  const open = await adc.availability(ldp.atzs.map((a) => a.code), ldp.in_home_week, ldp.in_home_week, { skipCache: true });
  const set = open.get(ldp.in_home_week) ?? new Set();
  return { missing: ldp.atzs.map((a) => a.code).filter((c) => !set.has(c)) };
}

// Records a booking staff already made elsewhere. It books nothing itself.
export async function recordBooking({ id, confirmation }, user) {
  const o = await orderFor(id);
  const ref = String(confirmation ?? '').trim().slice(0, 60);
  if (!ref) bad('Enter the confirmation number.');
  if (o.status !== 'customer_paid' || !o.portions.some((p) => p.product === 'LDP' && p.status === 'held')) throw new AppError(409, "This order isn't waiting to be booked.");
  const portions = o.portions.map((p) => (p.product === 'LDP' ? { ...p, status: 'booked', confirmation: ref } : p));
  const saved = (await store().updateOrder(o.id, 'customer_paid', { status: 'in_fulfillment', portions, history: step(o, 'in_fulfillment', user) })) ?? conflict();
  await store().setHolds(o.id, { status: 'booked', expires_at: null });
  await store().audit({ actor: user, action: 'ldp.booked', target: o.id, after: { confirmation: ref } });
  return { status: saved.status };
}

// Runs the real pricing engine on typed-in quantities.
export async function testQuote({ partner, product, sizeId, qty, express }) {
  const c = await loadPartner(partner);
  if (!PRODUCTS.includes(product)) bad('Choose a product.');
  const size = c.platform.sizes.find((s) => s.id === sizeId) ?? bad('Choose a size.');
  if (!sizeSupports(size, product)) return { ok: false, reason: `${size.label} can't be used for ${product}.` };
  count(qty, 'Quantity');
  const min = minimumFor(product, c.platform, c.config);
  return { ...priceOrder([{ product, sizeId, qty, express: !!express }], c.platform, c.config), belowMinimum: qty < min ? min : null };
}
