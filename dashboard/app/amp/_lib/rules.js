// Pure product rules. No I/O.
export const ROUTE_RE = /^\d{5}[A-Z]\d{3}$/;
export const ZIP_RE = /^\d{5}$/;
export const LDP_SIZE = '8.375x5.5';
export const PRODUCTS = ['EDDM', 'SATURATION', 'LDP'];
export const PRODUCT_NAMES = { EDDM: 'EDDM', SATURATION: 'Saturation', LDP: 'Discount Zone', BLEND: 'Discount Zone + Saturation' };
// Customers see LDP as "Discount Zone". The code and database keep the name LDP.
// No setting can take its minimum below this.
export const LDP_MIN = 10000;

// EDDM: length > 10.5" OR height > 6.125" OR thickness > 0.25", within 15 x 12 x 0.75.
export function eddmSizeOk({ w, h, t = 0.01 }) {
  const length = Math.max(w, h);
  const height = Math.min(w, h);
  if (length > 15 || height > 12 || t > 0.75) return false;
  return length > 10.5 || height > 6.125 || t > 0.25;
}

export function sizeSupports(size, product) {
  if (product === 'EDDM') return eddmSizeOk(size);
  if (product === 'LDP') return size.id === LDP_SIZE;
  return true;
}

// Partners may raise a minimum on platform-made work, never lower it.
export function minimumFor(product, platform, partner) {
  const base = Math.max(platform.minimums[product] ?? 0, product === 'LDP' ? LDP_MIN : 0);
  const own = partner.minimums?.[product];
  if (own == null) return base;
  return partner.products[product].fulfillment === 'platform' ? Math.max(base, own) : own;
}

// Switches that aren't the partner's to change. Also enforced by a database check.
export function lockProducts(products) {
  const out = structuredClone(products);
  out.LDP.fulfillment = 'platform';
  for (const p of PRODUCTS) if (out[p].fulfillment === 'platform') out[p].enforce_floor = true;
  return out;
}
