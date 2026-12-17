'use client';

import { usePathname } from 'next/navigation';

// The order builder at /amp is its own product, so the BI nav, chat and
// cursor extras don't load there.
export default function BiChrome({ children }) {
  const pathname = usePathname();
  return pathname === '/amp' || pathname.startsWith('/amp/') ? null : children;
}
