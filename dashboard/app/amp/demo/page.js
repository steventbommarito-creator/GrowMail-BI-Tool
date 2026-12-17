import { notFound } from 'next/navigation';
import DemoSite from '../_components/DemoSite';
import { currentUser, store } from '../_lib/store.js';

// A pretend reseller website that uses the real embed snippet. Staff only.
export default async function DemoPage({ searchParams }) {
  if (!(await currentUser())) notFound();
  const { partner } = await searchParams;
  const list = await store().partners();
  const p = list.find((x) => x.id === partner) ?? list.find((x) => x.id === 'sunrise') ?? list[0];
  return <DemoSite name={p.name} embedKey={p.embed_key ?? ''} color={p.config.theme.primary} />;
}
