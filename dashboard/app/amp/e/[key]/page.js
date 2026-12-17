import { headers } from 'next/headers';
import Builder from '../../_components/Builder';
import { embedPartner } from '../../_lib/service.js';
import { publicReady } from '../../_lib/store.js';

// The page inside a reseller's frame. proxy.js limits which sites can show it.
export default async function EmbedPage({ params, searchParams }) {
  const { key } = await params;
  const { origin } = await searchParams;
  const h = await headers();
  let partner = null;
  if (publicReady()) { try { partner = await embedPartner(key); } catch { /* shown below */ } }
  if (!partner) return <div className="center"><h1>Order builder unavailable</h1><p>Please contact the website’s owner.</p></div>;
  // Messages go only to an approved site, never to whoever asked.
  const host = h.get('host');
  const mine = [`https://${host}`, ...(host?.startsWith('localhost') ? [`http://${host}`] : [])];
  const parent = [...mine, ...(partner.config.embed?.domains ?? [])].find((d) => d === origin) ?? null;
  return <Builder embed={{ key, parent }} />;
}
