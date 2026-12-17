// Pure pricing engine. Rates are integer micro-dollars, amounts are integer cents.
import { PRODUCTS } from './rules.js';

// Round half up, once per line.
export const amountCents = (qty, micros) => Math.floor((qty * micros + 5000) / 10000);

// A price table is { breaks: [minQty...], rates: { sizeId: [micros|null...] } }.
// The tier holding the full quantity prices every piece; the last is open-ended.
// Returns null (never 0) when nothing matches.
export function rateFor(table, sizeId, qty) {
  const rates = table?.rates?.[sizeId];
  if (!rates) return null;
  let i = -1;
  table.breaks.forEach((b, n) => { if (qty >= b) i = n; });
  return i < 0 ? null : rates[i] ?? null;
}

const enforced = (product, pp) =>
  product === 'LDP' || pp.fulfillment === 'platform' || !!pp.enforce_floor;

export function pricePortion({ product, sizeId, qty, express = false }, platform, partner) {
  const pp = partner.products[product];
  const platformMakes = product === 'LDP' || pp.fulfillment === 'platform';
  const lines = [];
  const add = (type, sell, floor, cost, owed) => lines.push({
    type, qty, sell, floor, cost,
    sell_cents: amountCents(qty, sell),
    floor_cents: amountCents(qty, floor),
    cost_cents: amountCents(qty, cost),
    owed, // does the partner owe the platform for this line?
  });

  const own = rateFor(partner.sell[product], sizeId, qty);
  const floor = rateFor(platform.floor[product], sizeId, qty);
  const cost = rateFor(platform.cost[product], sizeId, qty);
  if (own == null) return { ok: false, reason: 'No price is set for this size and quantity.' };
  const enforce = enforced(product, pp);
  if (enforce && floor == null) return { ok: false, reason: 'No wholesale price is set for this size and quantity.' };
  const lifted = enforce && own < floor;
  add('production', lifted ? floor : own, floor ?? 0, cost ?? 0, platformMakes);

  if (product !== 'LDP') { // LDP is priced all-in
    const rate = (platformMakes ? platform.postage : partner.postage)?.[product];
    if (rate == null) return { ok: false, reason: 'No postage rate is set.' };
    add('postage', rate, platformMakes ? rate : 0, platformMakes ? rate : 0, platformMakes);
  }
  if (product === 'SATURATION' && pp.list_mode === 'platform') {
    add('list_fee', Math.max(partner.list_fee ?? 0, platform.list_fee.floor), platform.list_fee.floor, platform.list_fee.cost, true);
  }
  if (product === 'LDP' && express) {
    add('ldp_express', Math.max(partner.express ?? 0, platform.express.floor), platform.express.floor, platform.express.cost, true);
  }
  const sum = (k, f = () => true) => lines.filter(f).reduce((a, l) => a + l[k], 0);
  return {
    ok: true, lines, lifted,
    sell_cents: sum('sell_cents'),
    wholesale_cents: sum('floor_cents', (l) => l.owed),
    cost_cents: sum('cost_cents', (l) => l.owed),
  };
}

// Tiers are worked out per portion, so a blend never pools its quantities.
export function priceOrder(portions, platform, partner) {
  const priced = portions.map((p) => ({ ...p, price: pricePortion(p, platform, partner) }));
  const bad = priced.find((p) => !p.price.ok);
  if (bad) return { ok: false, reason: bad.price.reason };
  const sum = (k) => priced.reduce((a, p) => a + p.price[k], 0);
  return {
    ok: true, portions: priced,
    total_cents: sum('sell_cents'),
    wholesale_cents: sum('wholesale_cents'),
    cost_cents: sum('cost_cents'),
  };
}

// Compare at every breakpoint in either list, because the tiers may not line up.
export function floorViolations(platform, partner) {
  const out = [];
  for (const product of PRODUCTS) {
    const pp = partner.products[product];
    if (!pp.enabled || !enforced(product, pp)) continue;
    const sell = partner.sell[product];
    const floor = platform.floor[product];
    if (!sell || !floor) continue;
    const points = [...new Set([...sell.breaks, ...floor.breaks])].sort((a, b) => a - b);
    for (const sizeId of partner.sizes) {
      for (const qty of points) {
        const s = rateFor(sell, sizeId, qty);
        const f = rateFor(floor, sizeId, qty);
        if (s != null && f != null && s < f) out.push({ product, sizeId, qty, sell: s, floor: f });
      }
    }
  }
  if (partner.products.SATURATION.enabled && partner.products.SATURATION.list_mode === 'platform'
      && (partner.list_fee ?? 0) < platform.list_fee.floor) {
    out.push({ product: 'SATURATION', sizeId: 'list fee', qty: 1, sell: partner.list_fee ?? 0, floor: platform.list_fee.floor });
  }
  if (partner.products.LDP.enabled && (partner.express ?? 0) < platform.express.floor) {
    out.push({ product: 'LDP', sizeId: 'express surcharge', qty: 1, sell: partner.express ?? 0, floor: platform.express.floor });
  }
  return out;
}
