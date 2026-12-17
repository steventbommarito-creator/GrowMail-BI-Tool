// For reseller servers only, with their private API key. See PARTNER_GUIDE.md.
import * as s from '../../../_lib/service.js';
import { publicReady } from '../../../_lib/store.js';
import { fail, limit, readBody, reply, visitor } from '../../../_lib/http.js';

export const maxDuration = 60;

const run = (req, ctx) => reply(async () => {
  if (!publicReady()) fail(503, 'The API is not available yet.');
  const { path } = await ctx.params;
  const key = await s.apiKey(req.headers.get('authorization'));
  if (!key) { await limit(`${visitor(req)}:bad-key`, 600, 20); fail(401, 'Missing or invalid API key.'); }
  await limit(`key:${key.id}`, 60, 120);
  const [kind, id, action, extra] = path;
  if (extra === undefined) {
    if (req.method === 'POST' && kind === 'handoffs' && action === 'claim') return s.apiClaim(key, id);
    if (req.method === 'GET' && kind === 'orders' && id && !action) return s.apiGetOrder(key, id);
    if (req.method === 'POST' && kind === 'orders' && action === 'payment') return s.apiPayment(key, id, await readBody(req));
  }
  return fail(404, 'Not found.');
});
export const GET = run;
export const POST = run;
