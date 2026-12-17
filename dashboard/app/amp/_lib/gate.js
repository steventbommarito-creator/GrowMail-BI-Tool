// The only /amp addresses that work without a GrowMail login. proxy.js calls this
// before its login check. Everything else under /amp stays behind it.
import { NextResponse } from 'next/server';
import { publicReady, store } from './store.js';

const PUBLIC = /^\/amp\/(?:embed\.js|e\/([a-z0-9_]{8,80})|api\/(?:public|v1)\/.+)$/;
const seen = new Map();

// Browsers refuse to show the builder on any site not listed here.
async function frameAncestors(key) {
  const hit = seen.get(key);
  if (hit && hit.until > Date.now()) return hit.value;
  let value = "'none'";
  try {
    const p = publicReady() ? await store().partnerByKey(key) : null;
    if (p?.status === 'active') value = ["'self'", ...(p.config.embed?.domains ?? [])].join(' ');
  } catch (e) { console.error('amp gate:', e.message); return value; }
  if (seen.size > 500) seen.clear();
  seen.set(key, { value, until: Date.now() + 30000 });
  return value;
}

export async function ampPublic(request) {
  const m = PUBLIC.exec(request.nextUrl.pathname);
  if (!m) return null;
  const res = NextResponse.next();
  if (m[1]) {
    res.headers.set('Content-Security-Policy', `frame-ancestors ${await frameAncestors(m[1])}`);
    res.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  }
  return res;
}
