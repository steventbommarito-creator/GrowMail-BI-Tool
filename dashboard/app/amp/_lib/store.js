// Storage. Uses the "amp" schema in the dashboard's Supabase project. With
// AMP_SUPABASE_SECRET_KEY set, the server reads and writes it directly, which
// the public embed needs. Without it, only signed-in staff can use /amp. With no
// Supabase settings at all (local tests only), it keeps everything in memory.
import { createServerClient } from '@supabase/ssr';
import { createClient } from '@supabase/supabase-js';
import { cookies } from 'next/headers';
import { randomUUID } from 'node:crypto';
import { DEFAULT_PLATFORM, DEFAULT_PARTNERS } from './defaults.js';
import { AppError } from './adc.js';

export const isLocal = () => !process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NODE_ENV !== 'production';

let direct;
async function client() {
  const secret = process.env.AMP_SUPABASE_SECRET_KEY;
  if (!secret) return session();
  direct ??= createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, secret, { db: { schema: 'amp' }, auth: { persistSession: false, autoRefreshToken: false } });
  return direct;
}
export const publicReady = () => isLocal() || !!process.env.AMP_SUPABASE_SECRET_KEY;

async function session() {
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
  const { data: { user } } = await (await session()).auth.getUser();
  return user?.email?.endsWith('@growmail.com') ? user.email : null;
}

// Admins are listed in AMP_ADMIN_EMAILS, separated by commas.
export function adminLevel(user) {
  if (isLocal()) return 'admin';
  const list = (process.env.AMP_ADMIN_EMAILS ?? '').toLowerCase().split(',').map((x) => x.trim()).filter(Boolean);
  if (!list.length) return 'staff'; // nobody listed yet: staff can edit prices, nobody can manage keys
  return list.includes(user.toLowerCase()) ? 'admin' : 'none';
}

function unwrap({ data, error }) {
  if (!error) return data;
  if (['PGRST106', 'PGRST202', 'PGRST204', 'PGRST205', '42P01', '42703', '3F000'].includes(error.code)) {
    throw new AppError(503, "The AMP database isn't set up yet. Run the amp migrations and add \"amp\" to Supabase's exposed schemas.", { setup: true });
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
      p_holds: a.holds, p_routes: a.routes, p_minutes: a.minutes, p_campaign: a.campaign,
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
  async partnerByKey(key) { return unwrap(await (await client()).from('partners').select('*').eq('embed_key', key).maybeSingle()); },
  async apiKeys() { return unwrap(await (await client()).from('api_keys').select('id,partner_id,label,prefix,created_by,created_at,last_used_at,revoked_at').order('created_at')); },
  async addApiKey(row) { return unwrap(await (await client()).from('api_keys').insert(row).select('id,partner_id,label,prefix,created_at').single()); },
  async revokeApiKey(id) { return unwrap(await (await client()).from('api_keys').update({ revoked_at: new Date().toISOString() }).eq('id', id).is('revoked_at', null).select('id,partner_id,prefix').maybeSingle()); },
  async apiKeyByHash(h) { return unwrap(await (await client()).from('api_keys').select('*').eq('key_hash', h).is('revoked_at', null).maybeSingle()); },
  async touchApiKey(id) { unwrap(await (await client()).from('api_keys').update({ last_used_at: new Date().toISOString() }).eq('id', id)); },
  async rateOk(key, seconds, max) { return unwrap(await (await client()).rpc('rate_ok', { p_key: key, p_seconds: seconds, p_max: max })); },
  async audit(row) { unwrap(await (await client()).from('audit_log').insert(row)); },
  async auditLog() { return unwrap(await (await client()).from('audit_log').select('id,actor,action,target,created_at').order('id', { ascending: false }).limit(60)); },
};

const m = (globalThis.__ampMemory ??= {
  platform: { version: 1, config: structuredClone(DEFAULT_PLATFORM) },
  partners: structuredClone(DEFAULT_PARTNERS).map((p) => ({ ...p, version: 1, embed_key: `pk_live_local_${p.id}` })),
  quotes: [], orders: [], holds: [], audit: [], keys: [], hits: new Map(),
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
  async placeOrder({ quote, hash, portions, wholesale, holds, minutes, campaign }) {
    let o = m.orders.find((x) => x.quote_id === quote.id);
    if (o && o.status !== 'handed_off') throw new AppError(409, 'This quote has already been ordered.');
    const busy = (h) => m.holds.some((x) => x.geocode === h.geocode && x.week_of === h.week_of && x.order_id !== o?.id
      && (x.status === 'booked' || (x.status === 'held' && (!x.expires_at || x.expires_at > now()))));
    if (holds.some(busy)) throw new AppError(409, 'held');
    const until = new Date(Date.now() + minutes * 60000).toISOString();
    if (!o) {
      o = { id: randomUUID(), order_number: 10001 + m.orders.length, payment: null, partner_id: quote.partner_id, quote_id: quote.id, status: 'handed_off', portions, total_cents: quote.total_cents, wholesale_cents: wholesale, history: [{ at: now(), to: 'handed_off' }], created_at: now() };
      m.orders.unshift(o);
    }
    Object.assign(o, { handoff_hash: hash, handoff_expires_at: until, campaign_name: campaign });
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
  partnerByKey: async (key) => structuredClone(m.partners.find((p) => p.embed_key === key)),
  apiKeys: async () => m.keys.map(({ key_hash, ...k }) => k),
  async addApiKey(row) { const k = { id: randomUUID(), created_at: now(), last_used_at: null, revoked_at: null, ...row }; m.keys.push(k); const { key_hash, ...safe } = k; return safe; },
  async revokeApiKey(id) { const k = m.keys.find((x) => x.id === id && !x.revoked_at); return k ? Object.assign(k, { revoked_at: now() }) : null; },
  apiKeyByHash: async (h) => structuredClone(m.keys.find((k) => k.key_hash === h && !k.revoked_at)),
  async touchApiKey(id) { m.keys.find((k) => k.id === id).last_used_at = now(); },
  async rateOk(key, seconds, max) {
    const h = m.hits.get(key);
    if (!h || h.at < Date.now() - seconds * 1000) { m.hits.set(key, { at: Date.now(), n: 1 }); return max >= 1; }
    return ++h.n <= max;
  },
  async audit(row) { m.audit.unshift({ id: m.audit.length + 1, created_at: now(), ...row }); },
  auditLog: async () => m.audit.slice(0, 60).map(({ before, after, ...r }) => r),
};

export const store = () => (isLocal() ? memory : supa);
