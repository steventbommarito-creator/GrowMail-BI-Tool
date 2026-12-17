'use client';

import { useEffect, useState } from 'react';
import { day, money, num, plural } from '../_lib/ui.js';

const calm = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// Counts a number up, so the meter and savings feel alive.
function Count({ to, format = num }) {
  const [v, setV] = useState(to);
  useEffect(() => {
    if (calm()) { setV(to); return undefined; }
    let frame; const t0 = performance.now(); let from;
    setV((old) => { from = old; return old; });
    const tick = (t) => {
      const k = Math.min(1, (t - t0) / 700);
      setV((from ?? to) + (to - (from ?? to)) * (1 - (1 - k) ** 3));
      if (k < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [to]);
  return <span className="count">{format(Math.round(v))}</span>;
}

export function Confetti({ colors }) {
  const [bits] = useState(() => Array.from({ length: 44 }, (_, i) => ({
    left: `${50 + (Math.random() - 0.5) * 30}%`, background: colors[i % colors.length], '--x': `${(Math.random() - 0.5) * 70}vw`, '--y': `${30 + Math.random() * 50}vh`,
    '--r': `${Math.random() * 1080 - 540}deg`, animationDelay: `${Math.random() * 0.15}s`,
  })));
  return <div className="confetti" aria-hidden="true">{bits.map((s, i) => <i key={i} style={s} />)}</div>;
}

export default function Unlock({ plan, loading, working, done, onGo, onUndo, onCalendar }) {
  if (!plan) return loading ? <div className="card unlock quiet"><p className="muted" role="status">Looking for Discount Zones…</p></div> : null;
  if (plan.status === 'none' || plan.status === 'down') return null;
  const { min, current } = plan;
  const ready = plan.status === 'ready';
  const meter = <>
    <div className="meter" role="progressbar" aria-label="Homes in complete Discount Zones" aria-valuemin={0} aria-valuemax={min} aria-valuenow={Math.min(current, min)}><i style={{ width: `${Math.min(100, (current / min) * 100)}%` }} /></div>
    <p className="meter-text"><span><b><Count to={current} /></b> homes in complete zones</span><span>{num(min)} unlocks</span></p>
  </>;
  if (plan.status === 'short') {
    return <div className="card unlock quiet"><h2>Discount Zone</h2>{meter}<p className="muted">Nearby zones don’t have {num(min)} open homes in the same week right now. EDDM and Saturation are ready to price.</p></div>;
  }
  return (
    <section className={`card unlock ${ready ? 'won' : ''}`} aria-labelledby="unlock" aria-busy={loading}>
      <h2 id="unlock">{ready ? 'Discount Zone unlocked' : 'Unlock the Discount Zone'}</h2>
      {ready ? <>
        <p>{plural(plan.zones.length, 'zone')}, {num(plan.zoneHomes)} homes. Open the week of {day(plan.week)}{plan.express ? ' (express)' : ''}.</p>
        {plan.saves_cents > 0 && <p className="save">You’re saving <b><Count to={plan.saves_cents} format={money} /></b><small>compared with Saturation to the same area</small></p>}
      </> : <p>{current ? 'You’re partway there.' : 'This area qualifies for our lowest prices.'} We found {plural(plan.zones.length, 'zone')} with {num(plan.zoneHomes)} homes for <b>{(plan.total_cents / plan.homes).toFixed(1)}¢ each</b>{plan.saves_cents > 0 ? <>, which saves about <b>${num(plan.saves_cents / 100)}</b> compared with Saturation</> : ''}.</p>}
      {meter}
      {ready ? <div className="row"><button type="button" className="btn zone" disabled={working} onClick={onCalendar}>See my prices</button>{done && <button type="button" className="ghost" disabled={working} onClick={onUndo}>Undo</button>}</div> : <>
        <button type="button" className="btn zone wide big" disabled={working || loading} onClick={onGo}>{working ? 'Unlocking…' : 'Do it for me'}</button>
        <small className="what-changes">{[plan.added && `Adds ${plural(plan.added, 'route')}`, plan.dropped && `${plan.added ? 'l' : 'L'}eaves out ${num(plan.dropped)} that can’t be included`].filter(Boolean).join(' and ')}. {num(plan.homes)} homes in total, {money(plan.total_cents)}, the week of {day(plan.week)}. You can undo it.</small></>}
    </section>
  );
}
