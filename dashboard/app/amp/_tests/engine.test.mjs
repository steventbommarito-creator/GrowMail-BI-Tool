// Run: node --test app/amp/_tests/*.mjs   (from dashboard/)
import test from 'node:test';
import assert from 'node:assert/strict';
import { amountCents, rateFor, priceOrder, pricePortion, floorViolations } from '../_lib/pricing.js';
import { eddmSizeOk, minimumFor, lockProducts } from '../_lib/rules.js';
import { sellingWindow, splitSelection, todayET, mailDateFor, addBusinessDays, planZones } from '../_lib/ldp.js';
import { LDP_CALENDAR } from '../_lib/calendar.js';
import { DEFAULT_PLATFORM, DEFAULT_PARTNERS } from '../_lib/defaults.js';
import { parseAvailability } from '../_lib/adc.js';
import { estimateRoute, parseRow } from '../_lib/census.js';

const S = '8.375x5.5';
const flat = (d) => ({ breaks: [1], rates: { [S]: [Math.round(d * 1e6)] } });
const platform = {
  floor: { LDP: flat(0.26), SATURATION: flat(0.1) }, cost: { LDP: flat(0.2), SATURATION: flat(0.08) },
  postage: { SATURATION: 250000 }, list_fee: { cost: 10000, floor: 20000 }, express: { cost: 0, floor: 30000 },
};
const partner = (fulfillment) => ({
  products: {
    EDDM: { enabled: false, fulfillment: 'partner' },
    SATURATION: { enabled: true, fulfillment, enforce_floor: fulfillment === 'platform', list_mode: 'platform' },
    LDP: { enabled: true, fulfillment: 'platform', enforce_floor: true },
  },
  sizes: [S], sell: { LDP: flat(0.3), SATURATION: flat(0.12) },
  postage: { SATURATION: 250000 }, list_fee: 20000, express: 40000,
});
const portions = [{ product: 'LDP', sizeId: S, qty: 10729 }, { product: 'SATURATION', sizeId: S, qty: 1500 }];

test('worked example, platform makes everything', () => {
  const q = priceOrder(portions, platform, partner('platform'));
  assert.equal(q.total_cents, 380370);
  assert.equal(q.wholesale_cents, 334454);
  assert.equal(q.total_cents - q.wholesale_cents, 45916);
});
test('worked example, partner makes the Saturation', () => {
  const q = priceOrder(portions, platform, partner('partner'));
  assert.equal(q.total_cents, 380370);
  assert.equal(q.wholesale_cents, 281954);
});
test('rounds half up', () => {
  assert.equal(amountCents(1, 5000), 1);
  assert.equal(amountCents(1, 4999), 0);
});
test('tier boundaries and missing tiers', () => {
  const t = { breaks: [100, 500], rates: { a: [10, 8], b: [10, null] } };
  assert.equal(rateFor(t, 'a', 99), null);
  assert.equal(rateFor(t, 'a', 100), 10);
  assert.equal(rateFor(t, 'a', 499), 10);
  assert.equal(rateFor(t, 'a', 500), 8);
  assert.equal(rateFor(t, 'b', 500), null);
  assert.equal(rateFor(t, 'nope', 500), null);
  const p = partner('platform'); p.sell.LDP = { breaks: [99999], rates: { [S]: [1] } };
  assert.equal(pricePortion(portions[0], platform, p).ok, false);
});
test('floors are checked at breakpoints from either list', () => {
  const p = partner('platform');
  p.sell.LDP = { breaks: [1, 5000], rates: { [S]: [300000, 255000] } };
  const pf = { ...platform, floor: { ...platform.floor, LDP: { breaks: [1, 10000], rates: { [S]: [260000, 250000] } } } };
  assert.deepEqual(floorViolations(pf, p).map((v) => v.qty), [5000]);
});
test('a high LDP price does not hide a low Saturation price', () => {
  const p = partner('platform'); p.sell.SATURATION = flat(0.05);
  assert.equal(floorViolations(platform, p).length, 1);
  assert.equal(pricePortion(portions[1], platform, p).lifted, true);
  const own = partner('partner'); own.sell.SATURATION = flat(0.05);
  assert.equal(floorViolations(platform, own).length, 0);
});
test('seed partners respect every floor', () => {
  for (const p of DEFAULT_PARTNERS) assert.deepEqual(floorViolations(DEFAULT_PLATFORM, p.config), []);
});
test('EDDM size rule', () => {
  const ok = (w, h) => eddmSizeOk({ w, h });
  assert.equal(ok(8.375, 5.5), false);
  assert.equal(ok(6, 10.5), false);
  assert.equal(ok(6.25, 9), true);
  assert.equal(ok(4, 12), true);
  assert.equal(ok(6, 11), true);
  assert.equal(ok(16, 8), false);
});
test('locked switches and minimums', () => {
  const l = lockProducts({ EDDM: { fulfillment: 'partner', enforce_floor: false }, SATURATION: { fulfillment: 'platform', enforce_floor: false }, LDP: { fulfillment: 'partner', enforce_floor: false } });
  assert.deepEqual([l.LDP.fulfillment, l.LDP.enforce_floor, l.SATURATION.enforce_floor, l.EDDM.enforce_floor], ['platform', true, true, false]);
  const pl = { minimums: { EDDM: 200 } };
  const m = (f, n) => minimumFor('EDDM', pl, { products: { EDDM: { fulfillment: f } }, minimums: { EDDM: n } });
  assert.deepEqual([m('platform', 100), m('platform', 300), m('partner', 100), m('partner', undefined)], [200, 300, 100, 200]);
});
test('LDP selling windows', () => {
  const w = (week, today) => sellingWindow(week, today, LDP_CALENDAR)?.type ?? null;
  // On 2026-12-16 the 2027-01-03 week is in the window, but its deadline has passed.
  assert.equal(w('2027-01-03', '2026-12-16'), null);
  assert.equal(w('2027-01-10', '2026-12-17'), 'express');
  assert.equal(w('2027-01-17', '2026-12-17'), 'express');
  assert.equal(w('2027-01-24', '2026-12-17'), 'standard');
  assert.equal(w('2026-12-27', '2026-12-17'), null);
  // Three weeks out: Sunday to Wednesday only.
  const days = ['2027-02-28', '2027-03-01', '2027-03-02', '2027-03-03', '2027-03-04', '2027-03-05', '2027-03-06'];
  assert.deepEqual(days.map((d) => w('2027-03-21', d)), ['express', 'express', 'express', 'express', null, null, null]);
  assert.equal(w('2028-01-02', '2027-11-15'), null); // calendar ran out
});
test('date helpers', () => {
  assert.equal(todayET(new Date('2027-01-01T03:00:00Z')), '2026-12-31');
  assert.equal(mailDateFor('2027-02-21'), '2027-02-18');
  assert.equal(addBusinessDays('2026-12-18', 1), '2026-12-21');
});
test('ATZ split: complete, partial, closed, no ATZ', () => {
  const r = (id, atz, homes) => ({ id, atz, homes });
  const a = [r('A1', 'A', 100), r('A2', 'A', 100)], b = [r('B1', 'B', 50), r('B2', 'B', 70)], c = [r('C1', 'C', 10)];
  const atzs = { A: { homes: 230, ldp: true, routes: a }, B: { homes: 120, ldp: true, routes: b }, C: { homes: 10, ldp: true, routes: c } };
  const out = splitSelection([...a, b[0], ...c, r('N1', null, 5)], atzs, new Set(['A', 'B']));
  assert.deepEqual(out.ldp, ['A']);
  assert.equal(out.ldpQty, 230);
  assert.deepEqual(out.partial[0].missing, ['B2']);
  assert.equal(out.partial[0].extraHomes, 70);
  assert.deepEqual(out.closed, ['C']);
  assert.deepEqual(out.rest.map((x) => x.id), ['B1', 'C1', 'N1']);
});
test('availability: the "nothing offered" 500 is empty, other errors are failures', () => {
  const none = '{"error":"upstream error: Geocodes are not available in the data range."}';
  assert.deepEqual(parseAvailability(500, none), []);
  assert.throws(() => parseAvailability(500, '{"error":"upstream error: timeout"}'));
  assert.throws(() => parseAvailability(502, 'bad gateway'));
  assert.equal(parseAvailability(200, '[{"code":"A","weekOf":"2027-01-24","available":true}]').length, 1);
});
test('census: routes blend the block groups they overlap, by households', () => {
  const box = (x0, x1) => ({ type: 'Polygon', coordinates: [[[x0, 0], [x1, 0], [x1, 1], [x0, 1], [x0, 0]]] });
  const g = (x0, x1, data) => ({ geometry: box(x0, x1), box: [x0, 0, x1, 1], area: x1 - x0, data });
  const groups = [g(0, 1, { households: 300, income: 40000, owner: 50 }), g(1, 2, { households: 100, income: 80000, owner: null })];
  const r = estimateRoute(box(0, 2), groups);
  assert.equal(Math.round(r.income), 50000);
  assert.equal(r.owner, 50); // a missing figure is left out, not counted as zero
  assert.equal(estimateRoute(box(1, 2), groups).income, 80000);
  assert.equal(estimateRoute(box(5, 6), groups), null);
  const p = parseRow(['-666666666', '40', null, '200', '150', '200', '50', '100', '10', '10', '5', '5']);
  assert.deepEqual([p.income, p.age, p.value, p.owner, p.kids, p.college], [null, 40, null, 75, 25, 30]);
});
test('Discount Zone minimum never drops below 10,000', () => {
  const partner = (n) => ({ products: { LDP: { fulfillment: 'platform' } }, minimums: { LDP: n } });
  const m = (pl, n) => minimumFor('LDP', { minimums: { LDP: pl } }, partner(n));
  assert.deepEqual([m(5000), m(5000, 3000), m(12000), m(10000, 15000)], [10000, 10000, 12000, 15000]);
});
test('do it for me: picks whole open zones that reach the minimum', () => {
  const z = (code, homes, dist, have = 0, total = 4) => ({ code, homes, dist, have, total, haveHomes: (homes * have) / total });
  const wk = (week, type, ...codes) => ({ week, type, open: new Set(codes) });
  // Nearest first, and only as many as needed.
  let p = planZones([z('A', 6000, 1), z('B', 5000, 2), z('C', 9000, 3)], [wk('2027-02-21', 'standard', 'A', 'B', 'C')], 10000)[0];
  assert.deepEqual([p.codes, p.homes], [['A', 'B'], 11000]);
  // A small near zone that isn't needed once a bigger one is in gets dropped.
  p = planZones([z('A', 500, 1), z('B', 12000, 2)], [wk('2027-02-21', 'standard', 'A', 'B')], 10000)[0];
  assert.deepEqual(p.codes, ['B']);
  // Finished zones stay, started zones beat closer untouched ones.
  p = planZones([z('A', 6000, 5, 4), z('B', 5000, 6, 2), z('C', 5000, 1)], [wk('2027-02-21', 'standard', 'A', 'B', 'C')], 10000)[0];
  assert.deepEqual(p.codes, ['A', 'B']);
  // Closed zones don't count, and 9,999 isn't enough.
  assert.deepEqual(planZones([z('A', 9999, 1), z('B', 5000, 2)], [wk('2027-02-21', 'standard', 'A')], 10000), []);
  // Soonest normal week wins over an earlier express week.
  p = planZones([z('A', 12000, 1)], [wk('2027-01-10', 'express', 'A'), wk('2027-01-24', 'standard', 'A'), wk('2027-02-21', 'standard', 'A')], 10000)[0];
  assert.equal(p.week, '2027-01-24');
});
