// Storage. Uses the "amp" schema in the dashboard's Supabase project, through
// the signed-in user's own session. With no Supabase settings at all (local
// tests only), it keeps everything in memory.
import { createServerClient } from '@supabase/ssr';
import { cookies } from 'next/headers';
import { randomUUID } from 'node:crypto';
import { DEFAULT_PLATFORM, DEFAULT_PARTNERS } from './defaults.js';
import { AppError } from './adc.js';

export const isLocal = () => !process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NODE_ENV !== 'production';

async function client() {
  const jar = await cookies();
  return createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
    db: { schema: 'amp' },
    cookies: {
      getAll: () => jar.getAll(),
      setAll(list) { try { list.forEach(({ name, value, options }) => jar.set(name, value, options)); } catch { /* read-only context */ } },
    },
  });
}

// Every page and API call checks this, on top of the site-wide login gate.
export async function currentUser() {
  if (isLocal()) return 'local@growmail.com';
  const { data: { user } } = await (await client()).auth.getUser();
  return user?.email?.endsWith('@growmail.com') ? user.email : null;
}

function unwrap({ data, error }) {
  if (!error) return data;
  if (['PGRST106', 'PGRST205', '42P01', '3F000'].includes(error.code)) {
    throw new AppError(503, "The AMP database isn't set up yet. Run the amp migration and add \"amp\" to Supabase's exposed schemas.", { setup: true });
  }
  if (error.code === '23505' && /ldp_holds/.test(error.message)) throw new AppError(409, 'held');
  if (/quote_expired/.test(error.message)) throw new AppError(410, 'This quote has expired. Build a new one to see current prices.');
  if (/order_already_paid/.test(error.message)) throw new AppError(409, 'This quote has already been ordered.');
  console.error('amp store:', error.code, error.message);
  throw new AppError(500, "We couldn't save that. Try again.");
}

const supa = {
  async platform() {
    const db = await client();
    const row = unwrap(await db.from('platform_config').select('*').maybeSingle());
    if (row) return row;
    unwrap(await db.from('platform_config').upsert({ id: 1, config: DEFAULT_PLATFORM }, { ignoreDuplicates: true }));
    return { version: 1, config: DEFAULT_PLATFORM };
  },
  async partners() {
    const db = await client();
    const rows = unwrap(await db.from('partners').select('*').order('id'));
    if (rows.length) return rows;
    unwrap(await db.from('partners').upsert(DEFAULT_PARTNERS, { ignoreDuplicates: true }));
    return unwrap(await db.from('partners').select('*').order('id'));
  },
  async savePlatform(config, version, user) {
    return unwrap(await (await client()).from('platform_config')
      .update({ config, version: version + 1, updated_by: user, updated_at: new Date().toISOString() })
      .eq('id', 1).eq('version', version).select().maybeSingle());
  },
  async savePartner(id, fields, version, user) {
    return unwrap(await (await client()).from('partners')
      .update({ ...fields, version: version + 1, updated_by: user, updated_at: new Date().toISOString() })
      .eq('id', id).eq('version', version).select().maybeSingle());
  },
  async addQuote(q) { return unwrap(await (await client()).from('quotes').insert(q).select().single()); },
  async quote(id) { return unwrap(await (await client()).from('quotes').select('*').eq('id', id).maybeSingle()); },
  async placeOrder(a) {
    return unwrap(await (await client()).rpc('place_order', {
      p_quote: a.quote.id, p_hash: a.hash, p_portions: a.portions, p_wholesale: a.wholesale,
      p_holds: a.holds, p_routes: a.routes, p_minutes: a.minutes,
    }));
  },
  async orderByHash(h) { return unwrap(await (await client()).from('orders').select('*').eq('handoff_hash', h).maybeSingle()); },
  async order(id) { return unwrap(await (await client()).from('orders').select('*').eq('id', id).maybeSingle()); },
  async orders() { return unwrap(await (await client()).from('orders').select('*').order('created_at', { ascending: false }).limit(100)); },
  // Only applies if the order is still in the expected status.
  async updateOrder(id, from, fields) {
    return unwrap(await (await client()).from('orders').update({ ...fields, updated_at: new Date().toISOString() })
      .eq('id', id).eq('status', from).select().maybeSingle());
  },
  async setHolds(orderId, fields) {
    return unwrap(await (await client()).from('ldp_holds').update(fields).eq('order_id', orderId).eq('status', 'held').select());
  },
  async audit(row) { unwrap(await (await client()).from('audit_log').insert(row)); },
  async auditLog() { return unwrap(await (await client()).from('audit_log').select('id,actor,action,target,created_at').order('id', { ascending: false }).limit(60)); },
};

const m = (globalThis.__ampMemory ??= {
  platform: { version: 1, config: structuredClone(DEFAULT_PLATFORM) },
  partners: structuredClone(DEFAULT_PARTNERS).map((p) => ({ ...p, version: 1 })),
  quotes: [], orders: [], holds: [], audit: [],
});
const now = () => new Date().toISOString();
const memory = {
  platform: async () => structuredClone(m.platform),
  partners: async () => structuredClone(m.partners),
  async savePlatform(config, version) {
    if (m.platform.version !== version) return null;
    return structuredClone(m.platform = { version: version + 1, config });
  },
  async savePartner(id, fields, version) {
    const p = m.partners.find((x) => x.id === id && x.version === version);
    return p ? structuredClone(Object.assign(p, fields, { version: version + 1 })) : null;
  },
  async addQuote(q) { const row = { id: randomUUID(), created_at: now(), ...q }; m.quotes.push(row); return structuredClone(row); },
  quote: async (id) => structuredClone(m.quotes.find((q) => q.id === id)),
  async placeOrder({ quote, hash, portions, wholesale, holds, minutes }) {
    let o = m.orders.find((x) => x.quote_id === quote.id);
    if (o && o.status !== 'handed_off') throw new AppError(409, 'This quote has already been ordered.');
    const busy = (h) => m.holds.some((x) => x.geocode === h.geocode && x.week_of === h.week_of && x.order_id !== o?.id
      && (x.status === 'booked' || (x.status === 'held' && (!x.expires_at || x.expires_at > now()))));
    if (holds.some(busy)) throw new AppError(409, 'held');
    const until = new Date(Date.now() + minutes * 60000).toISOString();
    if (!o) {
      o = { id: randomUUID(), partner_id: quote.partner_id, quote_id: quote.id, status: 'handed_off', portions, total_cents: quote.total_cents, wholesale_cents: wholesale, history: [{ at: now(), to: 'handed_off' }], created_at: now() };
      m.orders.unshift(o);
    }
    Object.assign(o, { handoff_hash: hash, handoff_expires_at: until });
    m.holds = m.holds.filter((h) => !(h.order_id === o.id && h.status === 'held'));
    m.holds.push(...holds.map((h) => ({ ...h, order_id: o.id, status: 'held', expires_at: until })));
    return structuredClone(o);
  },
  orderByHash: async (h) => structuredClone(m.orders.find((o) => o.handoff_hash === h)),
  order: async (id) => structuredClone(m.orders.find((o) => o.id === id)),
  orders: async () => structuredClone(m.orders),
  async updateOrder(id, from, fields) {
    const o = m.orders.find((x) => x.id === id && x.status === from);
    return o ? structuredClone(Object.assign(o, fields)) : null;
  },
  async setHolds(orderId, fields) {
    const list = m.holds.filter((h) => h.order_id === orderId && h.status === 'held');
    list.forEach((h) => Object.assign(h, fields));
    return list;
  },
  async audit(row) { m.audit.unshift({ id: m.audit.length + 1, created_at: now(), ...row }); },
  auditLog: async () => m.audit.slice(0, 60).map(({ before, after, ...r }) => r),
};

export const store = () => (isLocal() ? memory : supa);
