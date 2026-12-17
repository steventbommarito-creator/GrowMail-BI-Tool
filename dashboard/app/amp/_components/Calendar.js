'use client';

import { day, num, plural } from '../_lib/ui.js';
import { PRODUCT_NAMES } from '../_lib/rules.js';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const add = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const monthOf = (d) => d.slice(0, 7);
const monthName = (m, o) => new Date(`${m}-15T12:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', ...o });
const whole = (cents) => `$${num(cents / 100)}`;
const each = (c) => c.total_cents / c.homes;
export const priced = (w) => w.cards.filter((c) => c.eligible).sort((a, b) => each(a) - each(b));

// Best price per home anywhere on the calendar.
export function bestOf(weeks) {
  let best = null;
  for (const w of weeks) for (const c of priced(w)) if (!best || each(c) < each(best.card) - 1e-9) best = { week: w.week, card: c };
  return best;
}
export const firstMonth = (weeks) => monthOf(weeks.find((w) => priced(w).length)?.week ?? weeks[0].week);

export default function Calendar({ data, sizeId, sizeLabel, pick, onPick, onAdd, month, setMonth, busy }) {
  const { weeks, today } = data;
  const byWeek = new Map(weeks.map((w) => [w.week, w]));
  const inMonth = (m) => weeks.filter((w) => monthOf(w.week) === m || monthOf(add(w.week, 6)) === m);
  const months = [...new Set(weeks.flatMap((w) => [monthOf(w.week), monthOf(add(w.week, 6))]))].sort()
    .filter((m) => m === month || inMonth(m).some((w) => priced(w).length || w.complete.length));
  const best = bestOf(weeks);
  const isBest = (c) => best && Math.abs(each(c) - each(best.card)) < 1e-9;

  const rows = [];
  const first = `${month}-01`;
  for (let d = add(first, -new Date(`${first}T00:00:00Z`).getUTCDay()); d <= `${month}-31` && (monthOf(d) === month || monthOf(add(d, 6)) === month); d = add(d, 7)) rows.push(d);
  const at = months.indexOf(month);

  return (
    <div className="cal">
      <div className="cal-head">
        <button type="button" className="ghost" aria-label="Previous month" disabled={at <= 0} onClick={() => setMonth(months[at - 1])}>‹</button>
        <h2 aria-live="polite">{monthName(month, { month: 'long', year: 'numeric' })}</h2>
        <button type="button" className="ghost" aria-label="Next month" disabled={at === months.length - 1} onClick={() => setMonth(months[at + 1])}>›</button>
        <div className="months">{months.map((m) => {
          const b = bestOf(inMonth(m));
          return <button type="button" key={m} aria-pressed={m === month} onClick={() => setMonth(m)}><b>{monthName(m, { month: 'short' })}</b><small>{b ? `${each(b.card).toFixed(1)}¢` : '–'}</small>{b?.card.portions.some((p) => p.product === 'LDP') && <i title="Discount Zone open" />}</button>;
        })}</div>
      </div>
      <div className="cal-days" aria-hidden="true">{DAYS.map((d) => <span key={d}>{d}</span>)}</div>
      <div className="cal-weeks" key={month}>{rows.map((sun, i) => {
        const w = byWeek.get(sun);
        const cards = w ? priced(w) : [];
        const extra = w?.complete.length ? w.complete.reduce((a, b) => (each(b) < each(a) ? b : a)) : null;
        const offer = extra && !cards.some((c) => c.key === 'LDP' || c.key === 'BLEND') ? extra : null;
        return (
          <section key={sun} className={`cal-week ${pick?.week === sun ? 'on' : ''} ${cards.length || offer ? '' : 'empty'}`} style={{ '--i': i }} aria-label={`In homes the week of ${day(sun)}`}>
            <div className="nums" aria-hidden="true">{DAYS.map((_, k) => { const d = add(sun, k); return <span key={k} className={`${monthOf(d) === month ? '' : 'out'} ${d === today ? 'today' : ''}`}>{+d.slice(8)}</span>; })}</div>
            <div className="pills">
              {cards.map((c) => {
                const on = pick?.week === sun && pick.key === c.key;
                return (
                  <button type="button" key={c.key} className={`pill ${c.key}`} aria-pressed={on} disabled={busy} onClick={() => onPick(sun, c.key)}>
                    <span className="what">{on && '✓ '}{PRODUCT_NAMES[c.key]}{c.sizeId !== sizeId && <small>{sizeLabel(c.sizeId)}</small>}{w.express && (c.key === 'LDP' || c.key === 'BLEND') && <small>Express</small>}</span>
                    {c.key === 'BLEND' && <span className="mix">{c.portions.map((p) => `${num(p.qty)} ${p.product === 'LDP' ? 'zone' : 'Saturation'}`).join(' + ')} homes</span>}
                    {isBest(c) && <em>Lowest per home</em>}
                    <span className="cost"><b>{whole(c.total_cents)}</b><small>{each(c).toFixed(1)}¢ each</small></span>
                  </button>
                );
              })}
              {offer && <button type="button" className="pill offer" disabled={busy} onClick={() => onAdd(sun, offer)}>
                <span className="what">Add {plural(offer.missing.length, 'route')} to unlock a Discount Zone</span><span className="cost"><b>{whole(offer.total_cents)}</b><small>{each(offer).toFixed(1)}¢ each</small></span></button>}
              {!cards.length && !offer && <p>{w ? 'Nothing open this week' : sun < weeks[0].week ? 'Too soon to print and mail' : 'Not on sale yet'}</p>}
            </div>
          </section>
        );
      })}</div>
    </div>
  );
}
