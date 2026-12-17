'use client';

import { useEffect } from 'react';

export default function DemoSite({ name, embedKey, color }) {
  useEffect(() => {
    if (!embedKey) return undefined;
    const s = document.createElement('script');
    s.src = `${window.location.origin}/amp/embed.js`;
    s.async = true;
    s.dataset.partner = embedKey;
    s.dataset.target = '#mail-builder';
    document.body.append(s);
    return () => s.remove();
  }, [embedKey]);
  return (
    <div className="root demo" data-mode="light">
      <header style={{ borderColor: color }}><b style={{ color }}>{name}</b><nav aria-hidden="true"><span>Products</span><span>Templates</span><span>Help</span><span>Cart</span></nav></header>
      <div className="demo-col"><p className="sample">Example only. This is a pretend reseller website showing the real embed.</p>
        <h1>Reach every home in your neighborhood</h1><p>Design it, pick your streets, and we’ll print and mail it.</p>
        {embedKey ? <div id="mail-builder" /> : <div className="notice warn">The embed isn’t set up yet. Run the newest amp database change first.</div>}
        <p className="muted">Questions? Our print team is here to help.</p></div>
    </div>
  );
}
