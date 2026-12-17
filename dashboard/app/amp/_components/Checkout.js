'use client';

import { useEffect, useState } from 'react';
import { api, day, money, num, themeVars } from '../_lib/ui.js';
import { PRODUCT_NAMES } from '../_lib/rules.js';

export default function Checkout({ token }) {
  const [order, setOrder] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { api(`checkout?handoff=${encodeURIComponent(token)}`).then(setOrder, (e) => setError(e.message)); }, [token]);

  async function pay() {
    setBusy(true); setError('');
    try { setOrder(await api('checkout/pay', { handoff: token })); } catch (e) { setError(e.message); }
    setBusy(false);
  }
  if (!order) return <div className="center">{error ? <><h1>Checkout unavailable</h1><p role="alert">{error}</p></> : <p>Loading your order…</p>}</div>;
  const back = `/amp/b/${order.partner.id}`;
  const problem = order.status === 'action_required';
  return (
    <div className="root checkout" data-mode="light" style={themeVars(order.partner.theme)}>
      <header className="top"><div className="brand"><span className="mark">{order.partner.name[0]}</span><b>{order.partner.name}</b></div></header>
      <div className="narrow">
        <p className="sample">Mock checkout. A real partner would show its own page here. No card is charged.</p>
        <h1>{order.status === 'handed_off' ? 'Checkout' : problem ? 'Your order needs attention' : 'Order placed'}</h1>
        {problem && <p>The Discount Zone space was taken before payment finished. We’ll contact you with other weeks.</p>}
        {order.status !== 'handed_off' && !problem && <p>Thanks. Order {order.order_number} is in and the next step is your artwork.</p>}
        <div className="card">
          <h2>{order.campaign_name}</h2><p className="muted">Order {order.order_number}</p>
          {order.portions.map((p) => <div className="row between item" key={p.product}><span><b>{PRODUCT_NAMES[p.product]}</b><small>{num(p.qty)} homes, arrives about {day(p.arrives[0])} to {day(p.arrives[1])}</small></span><b>{money(p.sell_cents)}</b></div>)}
          <div className="total"><span>Total</span><b>{money(order.total_cents)}</b></div>
        </div>
        {error && <div className="notice error" role="alert">{error}</div>}
        {order.status === 'handed_off' && (order.expired
          ? <div className="notice warn">This checkout link has expired. Go back and start checkout again.</div>
          : <button type="button" className="btn wide big" disabled={busy} onClick={pay}>{busy ? 'Placing order…' : 'Simulate payment'}</button>)}
        <p><a className="link" href={back}>{order.status === 'handed_off' ? 'Back to the builder' : 'Start another order'}</a></p>
      </div>
    </div>
  );
}
