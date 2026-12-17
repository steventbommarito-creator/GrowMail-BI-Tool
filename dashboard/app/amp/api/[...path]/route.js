import { NextResponse } from 'next/server';
import * as s from '../../_lib/service.js';
import { currentUser } from '../../_lib/store.js';

export const maxDuration = 60;

const GET_ROUTES = {
  'builder/config': (q) => s.publicConfig(q.get('partner')),
  'checkout': (q) => s.checkoutView(q.get('handoff')),
  'admin/state': () => s.adminState(),
};
const POST_ROUTES = {
  'builder/search': (b) => s.searchArea(b),
  'builder/demographics': (b) => s.demographics(b),
  'builder/calendar': (b) => s.calendarFor(b),
  'builder/unlock': (b) => s.unlock(b),
  'builder/quote': (b, u) => s.createQuote(b, u),
  'builder/handoff': (b) => s.handoff(b),
  'checkout/pay': (b, u) => s.mockPay(b.handoff, u),
  'admin/partner': (b, u) => s.savePartner(b, u),
  'admin/platform': (b, u) => s.savePlatform(b, u),
  'admin/recheck': (b) => s.recheckOrder(b),
  'admin/book': (b, u) => s.recordBooking(b, u),
  'admin/test-quote': (b) => s.testQuote(b),
};

async function run(table, ctx, arg) {
  const headers = { 'Cache-Control': 'no-store' };
  try {
    const { path } = await ctx.params;
    const name = path.join('/');
    const handler = Object.hasOwn(table, name) ? table[name] : null;
    if (!handler) return NextResponse.json({ error: 'Not found.' }, { status: 404, headers });
    const user = await currentUser();
    if (!user) return NextResponse.json({ error: 'Sign in again to continue.' }, { status: 401, headers });
    return NextResponse.json(await handler(await arg(), user), { headers });
  } catch (e) {
    if (e.status) return NextResponse.json({ error: e.message, ...e.extra }, { status: e.status, headers });
    console.error('amp api:', e);
    return NextResponse.json({ error: 'Something went wrong. Try again.' }, { status: 500, headers });
  }
}

export const GET = (req, ctx) => run(GET_ROUTES, ctx, async () => req.nextUrl.searchParams);
export const POST = (req, ctx) => run(POST_ROUTES, ctx, async () => {
  const text = await req.text();
  const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
  if (text.length > 200000) fail(413, 'That request is too large.');
  let body;
  try { body = JSON.parse(text); } catch { fail(400, 'That request could not be read.'); }
  return body && typeof body === 'object' ? body : fail(400, 'That request could not be read.');
});
