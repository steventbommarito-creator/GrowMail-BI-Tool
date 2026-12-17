// Used by the embedded builder, with no login. The embed key decides the
// reseller: whatever partner the request names is ignored. No admin actions here.
import * as s from '../../../_lib/service.js';
import { publicReady } from '../../../_lib/store.js';
import { fail, limit, readBody, reply, visitor } from '../../../_lib/http.js';

export const maxDuration = 60;

// [handler, requests allowed per visitor, in this many seconds]
const ROUTES = {
  'GET config': [(p) => s.publicConfig(p), 60, 60],
  'POST search': [(p, b) => s.searchArea(b), 30, 60],
  'POST demographics': [(p, b) => s.demographics(b), 40, 60],
  'POST calendar': [(p, b) => s.calendarFor({ ...b, partner: p }), 30, 60],
  'POST unlock': [(p, b) => s.unlock({ ...b, partner: p }), 60, 60],
  'POST quote': [(p, b) => s.createQuote({ ...b, partner: p }, 'embed'), 20, 600],
  // Checkout holds real Discount Zone space, so this one is tight.
  'POST handoff': [(p, b) => s.handoff(b, p), 6, 600],
};

const run = (req, ctx) => reply(async () => {
  const { path } = await ctx.params;
  const name = `${req.method} ${path.join('/')}`;
  const route = Object.hasOwn(ROUTES, name) ? ROUTES[name] : fail(404, 'Not found.');
  if (!publicReady()) fail(503, "This order builder isn't available yet.");
  // Only our own embedded page calls this, not other websites' scripts.
  if (!['same-origin', null].includes(req.headers.get('sec-fetch-site'))) fail(403, 'Not allowed.');
  const [handler, max, seconds] = route;
  await limit(`${visitor(req)}:${name}`, seconds, max);
  const partner = await s.embedPartner(req.headers.get('x-amp-key'));
  return handler(partner.id, req.method === 'POST' ? await readBody(req) : null);
});
export const GET = run;
export const POST = run;
