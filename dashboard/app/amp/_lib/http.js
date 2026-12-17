// Shared by the three /amp APIs: staff, public embed and reseller servers.
import { createHash } from 'node:crypto';
import { NextResponse } from 'next/server';
import { store } from './store.js';

const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };

export async function readBody(req) {
  const text = await req.text();
  if (text.length > 200000) fail(413, 'That request is too large.');
  let body;
  try { body = JSON.parse(text); } catch { fail(400, 'That request could not be read.'); }
  return body && typeof body === 'object' && !Array.isArray(body) ? body : fail(400, 'That request could not be read.');
}

// Vercel sets these itself, so a visitor can't fake them. Stored only as a hash.
export function visitor(req) {
  const ip = req.headers.get('x-vercel-forwarded-for') ?? req.headers.get('x-real-ip') ?? 'local';
  return createHash('sha256').update(`amp:${ip}`).digest('hex').slice(0, 24);
}
export async function limit(key, seconds, max) {
  if (!(await store().rateOk(key, seconds, max))) fail(429, 'Too many requests. Wait a minute and try again.');
}

export async function reply(fn) {
  const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
  try { return NextResponse.json(await fn(), { headers }); } catch (e) {
    if (e.status) return NextResponse.json({ error: e.message, ...(e.extra?.soldOut && { soldOut: true }) }, { status: e.status, headers });
    console.error('amp public api:', e);
    return NextResponse.json({ error: 'Something went wrong. Try again.' }, { status: 500, headers });
  }
}
export { fail };
