'use client';

import { useCallback, useEffect, useState } from 'react';
import { api, contrast, day, money, num, rate, textOn, themeVars } from '../_lib/ui.js';
import { LDP_MIN, PRODUCTS, PRODUCT_NAMES, sizeSupports } from '../_lib/rules.js';
import { rateFor } from '../_lib/pricing.js';

const TABS = ['Partners', 'Platform', 'Test quote', 'Orders', 'Activity'];
const STATUS = {
  handed_off: 'At checkout', customer_paid: 'Paid', in_fulfillment: 'In production', completed: 'Completed', expired: 'Expired', cancelled: 'Cancelled', action_required: 'Needs attention',
  pending: 'Waiting', held: 'Ready to book', booked: 'Booked',
};
const PROBLEMS = {
  zone_taken: 'Paid, but the Discount Zone space was taken first. Offer the customer another week.',
  amount_mismatch: 'The amount the partner reported doesn’t match this order. Check with them before producing it.',
  quote_expired: 'Paid after the price expired. Confirm the price before producing it.',
};
const COLORS = { primary: 'Buttons', route: 'Route', selected: 'Selected route', atz: 'Discount Zone outline', ldp: 'Discount Zone price' };
const clone = (v) => structuredClone(v);

// Number inputs save as you type and tidy up when you leave the field.
// Dollars are stored as whole micro-dollars.
function NumberField({ value, onChange, label, bad, placeholder, blank, parse, show, mode }) {
  const [text, setText] = useState(show(value));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { setText((t) => (parse(t) === (value ?? null) ? t : show(value))); }, [value]);
  const valid = (t) => (t.trim() === '' ? !!blank : parse(t) != null);
  return <input className={`rate ${bad ? 'bad' : ''}`} inputMode={mode} aria-label={label} aria-invalid={bad || undefined} placeholder={placeholder} value={text}
    onChange={(e) => { const t = e.target.value; setText(t); if (valid(t)) onChange(parse(t)); }}
    onBlur={() => { if (!valid(text)) setText(show(value)); }} />;
}
const parseDollars = (t) => (/^\s*(\d+\.?\d*|\.\d+)\s*$/.test(t) ? Math.round(Number(t) * 1e6) : null);
const showDollars = (v) => (v == null ? '' : String(v / 1e6));
const parseWhole = (t) => (/^\s*\d+\s*$/.test(t) ? Number(t) : null);
const showWhole = (v) => (v == null ? '' : String(v));
const Dollars = (p) => <NumberField {...p} parse={parseDollars} show={showDollars} mode="decimal" />;
const Whole = (p) => <NumberField {...p} blank={p.placeholder != null} parse={parseWhole} show={showWhole} mode="numeric" />;

function PriceTable({ title, product, sizes, table, onChange, floor }) {
  const edit = (fn) => { const t = clone(table); fn(t); onChange(t); };
  return (
    <div className="scroll"><table className="prices"><caption>{title}</caption>
      <thead><tr><th>Size</th>{table.breaks.map((b, i) => <th key={i}><Whole label={`Quantity break ${i + 1}`} value={b} onChange={(v) => edit((t) => { t.breaks[i] = v; })} /><small>or more</small></th>)}
        <th><button type="button" className="link" onClick={() => edit((t) => { t.breaks.push(t.breaks.at(-1) * 2); for (const k in t.rates) t.rates[k].push(t.rates[k].at(-1)); })}>Add break</button>
          {table.breaks.length > 1 && <button type="button" className="link" onClick={() => edit((t) => { t.breaks.pop(); for (const k in t.rates) t.rates[k].pop(); })}>Remove last</button>}</th></tr></thead>
      <tbody>{sizes.filter((s) => sizeSupports(s, product)).map((s) => (
        <tr key={s.id}><th scope="row">{s.label}</th>{table.breaks.map((b, i) => {
          const v = table.rates[s.id]?.[i] ?? null;
          const f = floor ? rateFor(floor, s.id, b) : null;
          const low = v != null && f != null && v < f;
          return <td key={i}><Dollars blank bad={low} label={`${title}, ${s.label}, ${b} or more`} value={v} onChange={(x) => edit((t) => { t.rates[s.id] ??= t.breaks.map(() => null); t.rates[s.id][i] = x; })} />
            {f != null && <small className={low ? 'low' : ''}>{low ? 'Below ' : 'Floor '}{rate(f)}</small>}</td>;
        })}<td /></tr>))}</tbody></table></div>
  );
}

function SaveBar({ dirty, busy, error, saved, onSave, onReset }) {
  return <div className="savebar"><button type="button" className="btn" disabled={!dirty || busy} onClick={onSave}>{busy ? 'Publishing…' : 'Publish changes'}</button>
    <button type="button" className="ghost" disabled={!dirty || busy} onClick={onReset}>Discard</button>
    <span role="status" className={error ? 'low' : 'muted'}>{error || saved || (dirty ? 'You have unpublished changes.' : '')}</span></div>;
}

function useDraft(source, send, reload) {
  const [draft, setDraft] = useState(() => clone(source));
  const [state, setState] = useState({});
  useEffect(() => { setDraft(clone(source)); }, [source]);
  const dirty = JSON.stringify(draft) !== JSON.stringify(source);
  const set = (fn) => { setState({}); setDraft((d) => { const n = clone(d); fn(n); return n; }); };
  const save = async () => {
    setState({ busy: true });
    try { const r = await send(draft); await reload(); setState({ saved: r.affected?.length ? `Published. Now below the new floor and raised to it: ${r.affected.map((a) => `${a.name} (${a.count})`).join(', ')}.` : 'Published.' }); }
    catch (e) { setState({ error: e.message, violations: e.violations }); }
  };
  const bar = <SaveBar dirty={dirty} {...state} onSave={save} onReset={() => { setDraft(clone(source)); setState({}); }} />;
  return { draft, set, bar, violations: state.violations };
}

function PartnerForm({ partner, platform, reload }) {
  const { draft, set, bar, violations } = useDraft(partner, (d) => api('admin/partner', d), reload);
  const c = draft.config;
  const cfg = (fn) => set((d) => fn(d.config));
  const sizes = platform.sizes.filter((s) => c.sizes.includes(s.id));
  const enforced = (p) => p === 'LDP' || c.products[p].fulfillment === 'platform' || c.products[p].enforce_floor;
  const on = textOn(c.theme.primary);
  return <>
    <div className="card grid3">
      <label>Name<input value={draft.name} onChange={(e) => set((d) => { d.name = e.target.value; })} /></label>
      <label>Status<select value={draft.status} onChange={(e) => set((d) => { d.status = e.target.value; })}><option value="active">Active</option><option value="suspended">Suspended (no new quotes)</option></select></label>
      <p><a className="link" href={`/amp/b/${partner.id}`} target="_blank" rel="noreferrer">Open this builder</a><small>Version {partner.version}</small></p>
    </div>

    <div className="card"><h2>Products</h2><div className="scroll"><table className="switches"><thead><tr><th />{PRODUCTS.map((p) => <th key={p}>{PRODUCT_NAMES[p]}</th>)}</tr></thead><tbody>
      <tr><th scope="row">Offered</th>{PRODUCTS.map((p) => <td key={p}><input type="checkbox" aria-label={`Offer ${p}`} checked={c.products[p].enabled} onChange={(e) => cfg((x) => { x.products[p].enabled = e.target.checked; })} /></td>)}</tr>
      <tr><th scope="row">Made and mailed by</th>{PRODUCTS.map((p) => <td key={p}>{p === 'LDP' ? 'Platform (always)' : <select aria-label={`${p} made by`} value={c.products[p].fulfillment} onChange={(e) => cfg((x) => { x.products[p].fulfillment = e.target.value; if (e.target.value === 'platform') x.products[p].enforce_floor = true; })}><option value="platform">Platform</option><option value="partner">Partner</option></select>}</td>)}</tr>
      <tr><th scope="row">Enforce price floor</th>{PRODUCTS.map((p) => <td key={p}>{p === 'LDP' || c.products[p].fulfillment === 'platform' ? 'Always on' : <input type="checkbox" aria-label={`Enforce ${p} floor`} checked={c.products[p].enforce_floor} onChange={(e) => cfg((x) => { x.products[p].enforce_floor = e.target.checked; })} />}</td>)}</tr>
      <tr><th scope="row">Allow in a blended order</th><td>Never</td>{['SATURATION', 'LDP'].map((p) => <td key={p}><input type="checkbox" aria-label={`Allow ${p} in blends`} checked={c.products[p].allow_blend} onChange={(e) => cfg((x) => { x.products[p].allow_blend = e.target.checked; })} /></td>)}</tr>
      <tr><th scope="row">Address list</th><td>Not needed</td><td><select aria-label="Address list source" value={c.products.SATURATION.list_mode} onChange={(e) => cfg((x) => { x.products.SATURATION.list_mode = e.target.value; })}><option value="platform">From the platform</option><option value="own">Partner’s own</option></select></td><td>Not needed</td></tr>
      <tr><th scope="row">List download</th><td /><td><input type="checkbox" aria-label="Allow list download" checked={c.products.SATURATION.list_download} onChange={(e) => cfg((x) => { x.products.SATURATION.list_download = e.target.checked; })} /> <small>Saved only. Lists aren’t in the prototype.</small></td><td /></tr>
      <tr><th scope="row">Minimum homes</th>{PRODUCTS.map((p) => <td key={p}><Whole label={`${p} minimum`} placeholder={String(platform.minimums[p])} value={c.minimums[p]} onChange={(v) => cfg((x) => { if (v == null) delete x.minimums[p]; else x.minimums[p] = v; })} /></td>)}</tr>
    </tbody></table></div>
      <fieldset className="chips"><legend>Sizes offered</legend>{platform.sizes.filter((s) => s.active).map((s) => <label key={s.id} className="check"><input type="checkbox" checked={c.sizes.includes(s.id)} onChange={(e) => cfg((x) => { x.sizes = e.target.checked ? [...x.sizes, s.id] : x.sizes.filter((y) => y !== s.id); })} /> {s.label}</label>)}</fieldset></div>

    <div className="card"><h2>Selling prices</h2><p className="muted">Per piece, for printing. Every piece gets the price for the order’s full quantity. Discount Zone includes postage.</p>
      {violations && <div className="notice error" role="alert">Fix these before publishing: {violations.slice(0, 6).map((v) => `${v.product} ${v.sizeId} at ${num(v.qty)}+ is ${rate(v.sell)}, floor ${rate(v.floor)}`).join('; ')}{violations.length > 6 ? `; and ${violations.length - 6} more` : ''}.</div>}
      {PRODUCTS.map((p) => c.products[p].enabled && <PriceTable key={p} title={PRODUCT_NAMES[p]} product={p} sizes={sizes} table={c.sell[p]} floor={enforced(p) ? platform.floor[p] : null} onChange={(t) => cfg((x) => { x.sell[p] = t; })} />)}
      <div className="grid4">
        <label>Address list, per piece<Dollars label="List fee" value={c.list_fee} bad={c.list_fee < platform.list_fee.floor} onChange={(v) => cfg((x) => { x.list_fee = v; })} /><small>Floor {rate(platform.list_fee.floor)}</small></label>
        <label>Discount Zone express surcharge<Dollars label="Express surcharge" value={c.express} bad={c.express < platform.express.floor} onChange={(v) => cfg((x) => { x.express = v; })} /><small>Floor {rate(platform.express.floor)}</small></label>
        {['EDDM', 'SATURATION'].map((p) => <label key={p}>{PRODUCT_NAMES[p]} postage{c.products[p].fulfillment === 'platform' ? <span className="given">{rate(platform.postage[p])} (platform rate)</span> : <Dollars label={`${p} postage`} value={c.postage[p]} onChange={(v) => cfg((x) => { x.postage[p] = v; })} />}</label>)}
      </div></div>

    <div className="card"><h2>Branding</h2><div className="branding"><div className="grid3">
      {Object.entries(COLORS).map(([k, label]) => <label key={k}>{label}<span className="color"><input type="color" value={c.theme[k]} onChange={(e) => cfg((x) => { x.theme[k] = e.target.value.toUpperCase(); })} /><code>{c.theme[k]}</code></span></label>)}
      <label>Corner radius<input type="range" min="0" max="24" value={c.theme.radius} onChange={(e) => cfg((x) => { x.theme.radius = +e.target.value; })} /></label>
      <label>Checkout button<input maxLength={40} value={c.button} onChange={(e) => cfg((x) => { x.button = e.target.value; })} /></label></div>
      <div className="preview" style={themeVars(c.theme)}><div className="brand"><span className="mark">{draft.name[0]}</span><b>{draft.name}</b></div>
        <div className="swatch"><i style={{ background: c.theme.selected }} /><i style={{ background: c.theme.route, opacity: 0.5 }} /><i style={{ border: `3px dashed ${c.theme.atz}` }} /></div><em className="tag ldp">Lowest-cost option</em>
        <span className="btn wide">{c.button}</span><small>Button text contrast {contrast(c.theme.primary, on).toFixed(1)}:1. Text switches between white and black to stay readable.</small></div></div></div>

    <EmbedCard partner={partner} c={c} cfg={cfg} />
    {bar}
  </>;
}

function EmbedCard({ partner, c, cfg }) {
  const lines = c.embed.domains.join('\n');
  const snippet = `<div id="mail-builder"></div>\n<script async src="${window.location.origin}/amp/embed.js"\n  data-partner="${partner.embed_key}" data-target="#mail-builder"></script>`;
  const [copied, setCopied] = useState(false);
  return <div className="card"><div className="row between"><h2>Website embed and checkout</h2><a className="link" href={`/amp/demo?partner=${partner.id}`} target="_blank" rel="noreferrer">See it on a sample site</a></div>
    {!partner.embed_key ? <p className="muted">Run the newest amp database change to turn this on.</p> : <>
      <div className="grid2"><label>Checkout address<input value={c.embed.checkout_url} placeholder="https://partner.com/checkout" spellCheck="false" onChange={(e) => cfg((x) => { x.embed.checkout_url = e.target.value; })} /><small>Customers go here after Review. Blank uses the mock checkout.</small></label>
        <label>Approved websites, one per line<textarea rows={3} value={lines} placeholder="https://www.partner.com" spellCheck="false" onChange={(e) => cfg((x) => { x.embed.domains = e.target.value ? e.target.value.split('\n') : []; })} /><small>Browsers won’t show the builder anywhere else.</small></label></div>
      <p><b>Code for their website</b></p><pre>{snippet}</pre>
      <button type="button" className="ghost" onClick={() => navigator.clipboard.writeText(snippet).then(() => setCopied(true))}>{copied ? 'Copied' : 'Copy code'}</button></>}
  </div>;
}

function ApiKeys({ partner, keys, reload }) {
  const [label, setLabel] = useState('');
  const [fresh, setFresh] = useState(null);
  const [msg, setMsg] = useState('');
  const when = (d) => (d ? new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : 'Never');
  const act = async (fn) => { setMsg(''); try { await fn(); await reload(); } catch (e) { setMsg(e.message); } };
  return <div className="card"><h2>Private API keys</h2>
    <p className="muted">The partner’s server uses a key to read orders and report payments. It must never go in a web page or an email.</p>
    {!keys ? <p>Only admins can see and create keys. Add admins with the AMP_ADMIN_EMAILS setting in Vercel.</p> : <>
      {fresh && <div className="notice"><b>Copy this key now. It won’t be shown again.</b><pre>{fresh}</pre><div className="row"><button type="button" className="btn" onClick={() => navigator.clipboard.writeText(fresh).then(() => setMsg('Key copied.'))}>Copy key</button><button type="button" className="ghost" onClick={() => { setFresh(null); setMsg(''); }}>I’ve saved it</button></div></div>}
      {keys.length > 0 && <div className="scroll"><table className="lines wide"><thead><tr><th>Name</th><th>Key</th><th>Created</th><th>Last used</th><th /></tr></thead><tbody>{keys.map((k) => <tr key={k.id}><td>{k.label}</td><td><code>{k.prefix}</code></td><td>{when(k.created_at)}</td><td>{when(k.last_used_at)}</td>
        <td>{k.revoked_at ? 'Revoked' : <button type="button" className="link" onClick={() => window.confirm(`Revoke “${k.label}”? ${partner.name}’s checkout stops working right away if it uses this key.`) && act(() => api('admin/key-revoke', { id: k.id }))}>Revoke</button>}</td></tr>)}</tbody></table></div>}
      <form className="row" onSubmit={(e) => { e.preventDefault(); act(async () => { const r = await api('admin/key-create', { partner: partner.id, label }); setFresh(r.key); setLabel(''); }); }}>
        <input aria-label="Key name" placeholder="Key name, such as Website" maxLength={60} value={label} onChange={(e) => setLabel(e.target.value)} /><button className="btn" disabled={!label.trim()}>Create API key</button></form></>}
    <p role="status" className="muted">{msg}</p></div>;
}

function PlatformForm({ platform, reload }) {
  const { draft, set, bar } = useDraft(platform, (d) => api('admin/platform', d), reload);
  const c = draft.config;
  const cfg = (fn) => set((d) => fn(d.config));
  const pair = (key, label) => ['cost', 'floor'].map((k) => <label key={key + k}>{label}, {k}<Dollars label={`${label} ${k}`} value={c[key][k]} onChange={(v) => cfg((x) => { x[key][k] = v; })} /></label>);
  return <>
    <div className="card"><div className="row between"><h2>Google Maps</h2><em className={`tag ${platform.config.google_maps_key ? 'ok' : 'warn'}`}>{c.google_maps_key !== platform.config.google_maps_key ? 'Not published yet' : c.google_maps_key ? 'Key saved' : 'No key saved'}</em></div><label>Browser key<input value={c.google_maps_key} autoComplete="off" spellCheck="false" placeholder="Not set. The builder uses OpenStreetMap." onChange={(e) => cfg((x) => { x.google_maps_key = e.target.value; })} /></label>
      <p className="muted">Map keys are visible to anyone using the builder. In Google Cloud, limit this one to tools.growmail.com and to two APIs, Maps JavaScript API and Places API (New), before publishing. Places powers the address suggestions.</p></div>
    <div className="card"><h2>Rules</h2><div className="grid4">
      {PRODUCTS.map((p) => <label key={p}>{PRODUCT_NAMES[p]} minimum<Whole label={`${p} minimum`} value={c.minimums[p]} onChange={(v) => cfg((x) => { x.minimums[p] = v; })} />{p === 'LDP' && <small>Can’t go below {num(LDP_MIN)}</small>}</label>)}
      {['EDDM', 'SATURATION'].map((p) => <label key={p}>{PRODUCT_NAMES[p]} lead time, business days<Whole label={`${p} lead time`} value={c.lead_days[p]} onChange={(v) => cfg((x) => { x.lead_days[p] = v; })} /></label>)}
      <label>Quote lasts, days<Whole label="Quote days" value={c.quote_days} onChange={(v) => cfg((x) => { x.quote_days = v; })} /></label>
      <label>Discount Zone hold at checkout, minutes<Whole label="Hold minutes" value={c.hold_minutes} onChange={(v) => cfg((x) => { x.hold_minutes = v; })} /></label></div>
      <fieldset className="chips"><legend>Sizes in the catalog</legend>{c.sizes.map((s, i) => <label key={s.id} className="check"><input type="checkbox" checked={s.active} onChange={(e) => cfg((x) => { x.sizes[i].active = e.target.checked; })} /> {s.label}</label>)}</fieldset>
      <p className="muted">Discount Zone proof deadlines are loaded through the week of {day(c.calendar.at(-1)[0])}, {c.calendar.at(-1)[0].slice(0, 4)}.</p></div>
    <div className="card"><h2>Floor prices</h2><p className="muted">What partners owe the platform, per piece. Discount Zone includes postage.</p>
      {PRODUCTS.map((p) => <PriceTable key={p} title={`${PRODUCT_NAMES[p]} floor`} product={p} sizes={c.sizes} table={c.floor[p]} onChange={(t) => cfg((x) => { x.floor[p] = t; })} />)}</div>
    <details className="card"><summary>Platform cost (never shown to partners)</summary>
      {PRODUCTS.map((p) => <PriceTable key={p} title={`${PRODUCT_NAMES[p]} cost`} product={p} sizes={c.sizes} table={c.cost[p]} onChange={(t) => cfg((x) => { x.cost[p] = t; })} />)}</details>
    <div className="card"><h2>Postage and fees</h2><div className="grid4">
      {['EDDM', 'SATURATION'].map((p) => <label key={p}>{PRODUCT_NAMES[p]} postage<Dollars label={`${p} postage`} value={c.postage[p]} onChange={(v) => cfg((x) => { x.postage[p] = v; })} /></label>)}
      {pair('list_fee', 'Address list')}{pair('express', 'Discount Zone express')}</div></div>
    {bar}
  </>;
}

function TestQuote({ partners, platform }) {
  const [f, setF] = useState({ partner: partners[0].id, product: 'LDP', sizeId: platform.sizes[0].id, qty: 10729, express: false });
  const [r, setR] = useState(null);
  const run = async (e) => { e.preventDefault(); try { setR(await api('admin/test-quote', { ...f, qty: +f.qty })); } catch (x) { setR({ ok: false, reason: x.message }); } };
  const up = (k) => (e) => { setR(null); setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }); };
  const p = r?.portions?.[0]?.price;
  return <div className="card"><h2>Test quote</h2><p className="muted">Runs the same pricing the builder uses, on published prices.</p>
    <form className="grid4" onSubmit={run}>
      <label>Partner<select value={f.partner} onChange={up('partner')}>{partners.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
      <label>Product<select value={f.product} onChange={up('product')}>{PRODUCTS.map((x) => <option key={x} value={x}>{PRODUCT_NAMES[x]}</option>)}</select></label>
      <label>Size<select value={f.sizeId} onChange={up('sizeId')}>{platform.sizes.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}</select></label>
      <label>Homes<input type="number" min="1" required value={f.qty} onChange={up('qty')} /></label>
      <label className="check"><input type="checkbox" checked={f.express} onChange={up('express')} /> Discount Zone express week</label><button className="btn">Get price</button></form>
    {r && !r.ok && <div className="notice warn">{r.reason}</div>}
    {p && <><div className="scroll"><table className="lines wide"><thead><tr><th>Line</th><th className="n">Sell rate</th><th className="n">Sell</th><th className="n">Floor rate</th><th className="n">Owed to platform</th><th className="n">Cost</th></tr></thead>
      <tbody>{p.lines.map((l) => <tr key={l.type}><td>{l.type.replace('_', ' ')}</td><td className="n">{rate(l.sell)}</td><td className="n">{money(l.sell_cents)}</td><td className="n">{rate(l.floor)}</td><td className="n">{l.owed ? money(l.floor_cents) : '–'}</td><td className="n">{l.owed ? money(l.cost_cents) : '–'}</td></tr>)}
        <tr className="sum"><td>Total</td><td /><td className="n">{money(r.total_cents)}</td><td /><td className="n">{money(r.wholesale_cents)}</td><td className="n">{money(r.cost_cents)}</td></tr></tbody></table></div>
      <p>Partner keeps <b>{money(r.total_cents - r.wholesale_cents)}</b> before its own costs.{p.lifted ? ' The selling price was below the floor, so the floor was charged.' : ''}{r.belowMinimum ? ` A real order needs at least ${num(r.belowMinimum)} homes.` : ''}</p></>}
  </div>;
}

function Order({ o, name, reload }) {
  const [ref, setRef] = useState('');
  const [msg, setMsg] = useState('');
  const toBook = o.status === 'customer_paid' && o.portions.some((p) => p.product === 'LDP' && p.status === 'held');
  const act = async (fn) => { setMsg('Working…'); try { setMsg(await fn() ?? ''); } catch (e) { setMsg(e.message); } };
  return <article className="card"><div className="row between"><h2>{o.order_number} <small>{o.campaign_name ? `${o.campaign_name}, ` : ''}{name}, {new Date(o.created_at).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })}</small></h2><em className={`tag ${o.status === 'action_required' ? 'warn' : 'ok'}`}>{STATUS[o.status]}</em></div>
    <p>Customer total <b>{money(o.total_cents)}</b>. Partner owes the platform <b>{money(o.wholesale_cents)}</b>.{o.payment ? ` Their order number: ${o.payment.partner_order_id}.` : ''}</p>
    {o.payment?.problem && <div className="notice warn">{PROBLEMS[o.payment.problem]}</div>}
    <ul className="parts">{o.portions.map((p) => <li key={p.id}><b>{PRODUCT_NAMES[p.product]}</b> {num(p.qty)} homes, {p.sizeId}, {p.in_home_week ? `${p.atzs.join(', ')}, week of ${day(p.in_home_week)}, proof by ${day(p.proof_deadline)}` : `mails ${day(p.mail_date)}`}, made by the {p.fulfilled_by}. {STATUS[p.status]}{p.confirmation ? ` (${p.confirmation})` : ''}</li>)}</ul>
    {toBook && <div className="book"><p className="muted">Book this Discount Zone (LDP) mail in the current system, then record the confirmation number here. This page doesn’t book it for you.</p>
      <div className="row"><button type="button" className="ghost" onClick={() => act(async () => { const r = await api('admin/recheck', { id: o.id }); return r.missing.length ? `No longer open: ${r.missing.join(', ')}.` : 'Still open for every area.'; })}>Check availability</button>
        <input aria-label="Confirmation number" placeholder="Confirmation number" value={ref} onChange={(e) => setRef(e.target.value)} /><button type="button" className="btn" disabled={!ref.trim()} onClick={() => act(async () => { await api('admin/book', { id: o.id, confirmation: ref }); await reload(); })}>Record booking</button></div></div>}
    <p role="status" className="muted">{msg}</p></article>;
}

export default function Admin() {
  const [s, setS] = useState(null);
  const [error, setError] = useState('');
  const [tab, setTab] = useState('Partners');
  const [pid, setPid] = useState(null);
  const reload = useCallback(() => api('admin/state').then((x) => { setS(x); setError(''); }, (e) => setError(e.message)), []);
  useEffect(() => { reload(); }, [reload]);
  if (!s) return <div className="center">{error ? <><h1>Admin unavailable</h1><p role="alert">{error}</p><button type="button" className="ghost" onClick={reload}>Try again</button></> : <p>Loading…</p>}</div>;
  const partner = s.partners.find((p) => p.id === pid) ?? s.partners[0];
  const name = (id) => s.partners.find((p) => p.id === id)?.name ?? id;
  return <div className="root admin" data-mode="light">
    <header className="top"><div className="brand"><span className="mark">A</span><b>Order builder admin</b></div>
      <div className="seg" role="group" aria-label="Section">{TABS.map((t) => <button type="button" key={t} aria-pressed={t === tab} onClick={() => { setTab(t); if (t === 'Orders' || t === 'Activity') reload(); }}>{t}</button>)}</div><a className="link" href="/amp">Home</a></header>
    <div className="wide-col">
      {tab === 'Partners' && <><div className="seg" role="group" aria-label="Partner">{s.partners.map((p) => <button type="button" key={p.id} aria-pressed={p.id === partner.id} onClick={() => setPid(p.id)}>{p.name}</button>)}</div>
        <PartnerForm key={partner.id} partner={partner} platform={s.platform.config} reload={reload} />
        <ApiKeys key={`keys-${partner.id}`} partner={partner} keys={s.keys?.filter((k) => k.partner_id === partner.id)} reload={reload} /></>}
      {tab === 'Platform' && <PlatformForm platform={s.platform} reload={reload} />}
      {tab === 'Test quote' && <TestQuote partners={s.partners} platform={s.platform.config} />}
      {tab === 'Orders' && (s.orders.length ? s.orders.map((o) => <Order key={o.id} o={o} name={name(o.partner_id)} reload={reload} />) : <p className="muted">No orders yet. Place one from a builder and it shows up here.</p>)}
      {tab === 'Activity' && <div className="card scroll">{s.audit.length ? <table className="lines wide"><thead><tr><th>When</th><th>Who</th><th>What</th><th>Item</th></tr></thead><tbody>{s.audit.map((a) => <tr key={a.id}><td>{new Date(a.created_at).toLocaleString('en-US')}</td><td>{a.actor}</td><td>{a.action}</td><td>{a.target}</td></tr>)}</tbody></table> : <p className="muted">Nothing has been changed yet.</p>}</div>}
    </div>
  </div>;
}
