import { NextResponse } from 'next/server';
import * as s from '../../_lib/service.js';
import { readBody } from '../../_lib/http.js';
import { adminLevel, currentUser } from '../../_lib/store.js';

export const maxDuration = 60;

const GET_ROUTES = {
  'builder/config': (q) => s.publicConfig(q.get('partner')),
  'checkout': (q) => s.checkoutView(q.get('handoff')),
  'admin/state': (_, u) => s.adminState(u),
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
  'admin/key-create': (b, u) => s.createApiKey(b, u),
  'admin/key-revoke': (b, u) => s.revokeApiKey(b, u),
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
    if (name.startsWith('admin/')) {
      const level = adminLevel(user);
      if (level === 'none') return NextResponse.json({ error: 'Ask an admin for access to this page.' }, { status: 403, headers });
      if (name.startsWith('admin/key-') && level !== 'admin') return NextResponse.json({ error: 'Only an admin can manage API keys. Add admins with the AMP_ADMIN_EMAILS setting in Vercel.' }, { status: 403, headers });
    }
    return NextResponse.json(await handler(await arg(), user), { headers });
  } catch (e) {
    if (e.status) return NextResponse.json({ error: e.message, ...e.extra }, { status: e.status, headers });
    console.error('amp api:', e);
    return NextResponse.json({ error: 'Something went wrong. Try again.' }, { status: 500, headers });
  }
}

export const GET = (req, ctx) => run(GET_ROUTES, ctx, async () => req.nextUrl.searchParams);
export const POST = (req, ctx) => run(POST_ROUTES, ctx, () => readBody(req));
