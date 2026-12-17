'use client';

import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import MapView from './MapView';
import { api, day, longDay, mapTheme, money, num, plural, rate, themeVars } from '../_lib/ui.js';
import { PRODUCT_NAMES } from '../_lib/rules.js';

const STEPS = ['Area', 'Size', 'Date', 'Compare', 'Review'];
const LINES = { production: 'Printing', postage: 'Postage', list_fee: 'Address list', ldp_express: 'Express' };
const ABOUT = {
  LDP: 'A postcard in the shared mail package. Printing and postage included.',
  BLEND: 'Shared mail where it’s open, addressed mail everywhere else. One design, one order.',
  EDDM: 'Your own piece to every home on each route. No address list needed.',
  SATURATION: 'Your own piece, addressed to the homes on each route.',
};
const NONE = [];
const NO_PREFS = { income: 0, age: 'any', home: 'any', kids: false };
// Census figures, in display order. Shading uses each one's range on the map.
const usd = (v) => `$${num(v)}`;
const share = (v) => `${Math.round(v)}%`;
const FACTS = {
  income: ['Household income', usd], age: ['Age', (v) => num(v)], owner: ['Own their home', share],
  kids: ['Have children at home', share], college: ['College degree', share], value: ['Home value', usd],
};
const AGES = { any: 'Any age', young: 'Under 40', mid: '40 to 54', older: '55 and up' };

// 0-100 match for one route. Scores areas, never individual people.
function score(r, p) {
  const parts = [];
  if (!r) return 0;
  if (p.income) parts.push(Math.min(1, r.income / p.income) ** 2);
  if (p.age !== 'any') {
    const [lo, hi] = { young: [0, 40], mid: [40, 55], older: [55, 120] }[p.age];
    parts.push(Math.max(0, 1 - Math.max(lo - r.age, r.age - hi, 0) / 20));
  }
  if (p.home !== 'any') parts.push((p.home === 'owner' ? r.owner : 100 - r.owner) / 100);
  if (p.kids) parts.push(Math.min(1, r.kids / 40));
  return parts.length ? Math.round((parts.reduce((a, b) => a + b, 0) / parts.length) * 100) : null;
}

const Notice = ({ kind = 'info', children }) => (children ? <div className={`notice ${kind}`} role={kind === 'error' ? 'alert' : 'status'}>{children}</div> : null);
const Busy = ({ children }) => <p className="busy" role="status"><i />{children}</p>;

export default function Builder({ partner }) {
  const [cfg, setCfg] = useState(null);
  const [fatal, setFatal] = useState('');
  const [dark, setDark] = useState(false);
  const [step, setStep] = useState(0);
  const [routes, setRoutes] = useState([]);
  const [atzs, setAtzs] = useState([]);
  const [selected, setSelected] = useState(() => new Set());
  const [fitKey, setFitKey] = useState(0);
  const [query, setQuery] = useState('');
  const [miles, setMiles] = useState(2);
  const [near, setNear] = useState('');
  const [census, setCensus] = useState({});
  const [censusState, setCensusState] = useState('');
  const [source, setSource] = useState('');
  const [shadeBy, setShadeBy] = useState('');
  const [view, setView] = useState('map');
  const [prefs, setPrefs] = useState(NO_PREFS);
  const [target, setTarget] = useState(5000);
  const [sizeId, setSizeId] = useState(null);
  const [week, setWeek] = useState(null);
  const [weeks, setWeeks] = useState(null);
  const [options, setOptions] = useState(null);
  const [pick, setPick] = useState(null);
  const [quote, setQuote] = useState(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const panel = useRef(null);
  const call = useRef(0);

  useEffect(() => {
    setDark(window.matchMedia('(prefers-color-scheme: dark)').matches);
    api(`builder/config?partner=${encodeURIComponent(partner)}`).then(setCfg, (e) => setFatal(e.message));
  }, [partner]);
  useEffect(() => { panel.current?.scrollTo(0, 0); panel.current?.querySelector('h1')?.focus({ preventScroll: true }); }, [step]);

  const byId = useMemo(() => new Map(routes.map((r) => [r.id, r])), [routes]);
  const colors = useMemo(() => cfg && mapTheme(cfg.theme, dark), [cfg, dark]);
  const homes = useMemo(() => [...selected].reduce((a, id) => a + (byId.get(id)?.homes ?? 0), 0), [selected, byId]);
  const scored = useMemo(() => new Map(routes.map((r) => [r.id, score(census[r.id], prefs)])), [routes, prefs, census]);
  const hasPrefs = JSON.stringify(prefs) !== JSON.stringify(NO_PREFS);
  const sorted = useDeferredValue(useMemo(() => [...routes].sort((a, b) => (hasPrefs ? scored.get(b.id) - scored.get(a.id) : 0) || a.id.localeCompare(b.id)), [routes, scored, hasPrefs]));
  // Household-weighted averages for the selection, or everything shown if nothing is selected.
  const facts = useMemo(() => {
    const from = selected.size ? routes.filter((r) => selected.has(r.id)) : routes;
    return Object.fromEntries(Object.keys(FACTS).map((k) => {
      let sum = 0, weight = 0;
      for (const r of from) { const v = census[r.id]?.[k]; if (v != null) { sum += v * r.homes; weight += r.homes; } }
      return [k, weight ? sum / weight : null];
    }));
  }, [routes, selected, census]);
  const shading = useMemo(() => {
    if (!shadeBy) return null;
    const vals = routes.map((r) => census[r.id]?.[shadeBy]).filter((v) => v != null);
    if (!vals.length) return null;
    const lo = Math.min(...vals), hi = Math.max(...vals);
    return { lo, hi, map: new Map(routes.map((r) => { const v = census[r.id]?.[shadeBy]; return [r.id, v == null ? null : hi > lo ? (v - lo) / (hi - lo) : 0.5]; })) };
  }, [shadeBy, routes, census]);
  const areas = useMemo(() => {
    const m = new Map();
    for (const r of routes) if (r.ldp) {
      const a = m.get(r.atz) ?? { code: r.atz, total: 0, have: 0, homes: 0 };
      a.total += 1; a.homes += r.homes; if (selected.has(r.id)) a.have += 1;
      m.set(r.atz, a);
    }
    return [...m.values()].sort((a, b) => b.have - a.have || a.code.localeCompare(b.code));
  }, [routes, selected]);

  const run = useCallback(async (label, fn) => {
    const mine = ++call.current;
    setBusy(label); setError('');
    try { const v = await fn(); return mine === call.current ? v : undefined; }
    catch (e) { if (mine === call.current) setError(e.message); return undefined; }
    finally { if (mine === call.current) setBusy(''); }
  }, []);

  // Census figures load after the map, so a slow lookup never holds up ordering.
  const asked = useRef(new Set());
  const loadCensus = useCallback(async (ids) => {
    const need = ids.filter((id) => !asked.current.has(id));
    if (!need.length) return;
    need.forEach((id) => asked.current.add(id));
    setCensusState('loading');
    try {
      for (let i = 0; i < need.length; i += 400) {
        const d = await api('builder/demographics', { routes: need.slice(i, i + 400) });
        setCensus((old) => ({ ...old, ...d.routes })); setSource(d.source);
      }
      setCensusState('');
    } catch (e) { need.forEach((id) => asked.current.delete(id)); setCensusState(e.message); }
  }, []);
  useEffect(() => { loadCensus(routes.map((r) => r.id)); }, [routes, loadCensus]);

  // Any change to the selection throws away prices worked out for the old one.
  const change = useCallback((fn) => {
    setSelected((old) => { const next = new Set(old); fn(next); return next; });
    setWeeks(null); setOptions(null); setPick(null); setQuote(null);
  }, []);
  const toggle = useCallback((id) => change((s) => { if (!s.delete(id)) s.add(id); }), [change]);

  function merge(found) {
    setRoutes((old) => [...new Map([...old, ...found.routes].map((r) => [r.id, r])).values()]);
    setAtzs((old) => [...new Map([...old, ...found.atzs].map((a) => [a.code, a])).values()]);
  }

  async function search(e) {
    e.preventDefault();
    const zips = query.match(/^[\s,]*\d{5}([\s,]+\d{5})*[\s,]*$/) ? query.match(/\d{5}/g) : null;
    const found = await run('Finding carrier routes…', () => api('builder/search', zips ? { zips } : { address: query, miles }));
    if (!found) return;
    setRoutes(found.routes); setAtzs(found.atzs); setNear(found.center?.address ?? '');
    change((s) => s.clear()); setFitKey((k) => k + 1);
  }

  async function wholeArea(code) {
    const found = await run('Loading the whole area…', () => api('builder/search', { atz: code }));
    if (!found) return;
    merge(found);
    change((s) => found.routes.forEach((r) => s.add(r.id)));
  }

  function bestMatches() {
    let total = 0;
    const take = [];
    for (const r of [...routes].sort((a, b) => scored.get(b.id) - scored.get(a.id))) {
      if (r.homes && total + r.homes <= target) { take.push(r.id); total += r.homes; }
    }
    change((s) => { s.clear(); take.forEach((id) => s.add(id)); });
  }

  const loadWeeks = async (ids = [...selected], size = sizeId) => {
    const w = await run('Checking dates…', () => api('builder/weeks', { partner, routes: ids, sizeId: size }));
    if (w) { setWeeks(w); setWeek((old) => (w.weeks.some((x) => x.week === old) ? old : null)); }
    return w;
  };
  const loadOptions = async (ids = [...selected], size = sizeId, wk = week) => {
    setOptions(null); setPick(null); setQuote(null);
    const o = await run('Comparing prices…', () => api('builder/options', { partner, routes: ids, sizeId: size, week: wk }));
    if (o) setOptions(o);
  };

  function go(n) {
    setError(''); setStep(n);
    if (n === 2 && !weeks) loadWeeks();
    if (n === 3 && !options) loadOptions();
  }

  // Fixes run only when the customer presses their button.
  async function fix(f) {
    if (f.size) { setSizeId(f.size); setWeeks(null); return loadOptions(undefined, f.size); }
    if (f.week) { setWeek(f.week); return loadOptions(undefined, undefined, f.week); }
    const next = new Set(selected);
    f.remove?.forEach((id) => next.delete(id));
    f.add?.forEach((id) => next.add(id));
    if (f.atz && f.add.some((id) => !byId.has(id))) {
      const found = await run('Loading the whole area…', () => api('builder/search', { atz: f.atz }));
      if (!found) return undefined;
      merge(found);
    }
    setSelected(next); setWeeks(null);
    return loadOptions([...next]);
  }

  async function makeQuote(key) {
    setPick(key);
    const q = await run('Locking your price…', () => api('builder/quote', { partner, routes: [...selected], sizeId, week, key }));
    if (q) { setQuote(q); setStep(4); }
  }
  async function checkout() {
    const r = await run('Checking availability and saving your order…', () => api('builder/handoff', { quoteId: quote.id }));
    if (r) window.location.assign(r.redirect);
  }

  if (fatal) return <div className="center"><h1>Order builder unavailable</h1><p>{fatal}</p></div>;
  if (!cfg) return <div className="center"><Busy>Loading…</Busy></div>;

  const size = cfg.sizes.find((s) => s.id === sizeId);
  const ldpHere = cfg.ldp && areas.some((a) => a.have);
  const shownTotal = quote?.total_cents ?? options?.cards.find((c) => c.key === pick)?.total_cents;
  const best = options && Math.min(...options.cards.filter((c) => c.eligible).map((c) => c.total_cents / c.homes));
  const ready = [selected.size > 0, !!size, !!week, false, false][step];
  const reach = [true, selected.size > 0, selected.size > 0 && !!size, selected.size > 0 && !!size && !!week, !!quote];

  return (
    <div className="root builder" data-mode={dark ? 'dark' : 'light'} style={themeVars(cfg.theme)}>
      <header className="top">
        <div className="brand"><span className="mark">{cfg.name[0]}</span><b>{cfg.name}</b></div>
        <nav aria-label="Steps"><ol className="steps">
          {STEPS.map((s, i) => (
            <li key={s}><button type="button" disabled={!reach[i] || !!busy} aria-current={i === step ? 'step' : undefined} className={i < step ? 'done' : ''} onClick={() => go(i)}><span>{i + 1}</span>{s}</button></li>
          ))}
        </ol></nav>
        <button type="button" className="ghost mode" onClick={() => setDark(!dark)}>{dark ? 'Light' : 'Dark'}</button>
      </header>

      <section className="stage" aria-label="Map">
        <MapView hidden={view !== 'map'} routes={routes} atzs={cfg.ldp ? atzs : NONE} selected={selected} onToggle={toggle} mapKey={cfg.mapKey} theme={colors} dark={dark} shades={shading?.map ?? null} fitKey={fitKey} onFail={() => setView('list')} />
        {view === 'list' && (
          <div className="list">
            {!routes.length ? <p className="muted">Search for an area to see its routes.</p> : (
              <table><thead><tr><th>Route</th><th>City</th><th className="n">Homes</th>{Object.entries(FACTS).map(([k, [label]]) => <th className="n" key={k}>{label}</th>)}{hasPrefs && <th className="n">Match</th>}</tr></thead>
                <tbody>{sorted.map((r) => (
                  <tr key={r.id} className={selected.has(r.id) ? 'on' : ''}>
                    <td><label><input type="checkbox" checked={selected.has(r.id)} onChange={() => toggle(r.id)} /> {r.id}</label></td>
                    <td>{r.city}</td><td className="n">{num(r.homes)}</td>{Object.entries(FACTS).map(([k, [, show]]) => <td className="n" key={k}>{census[r.id]?.[k] != null ? show(census[r.id][k]) : '–'}</td>)}{hasPrefs && <td className="n">{scored.get(r.id)}%</td>}
                  </tr>))}</tbody></table>
            )}
          </div>
        )}
        <div className="seg view" role="group" aria-label="View">
          {['map', 'list'].map((v) => <button type="button" key={v} aria-pressed={view === v} onClick={() => setView(v)}>{v === 'map' ? 'Map' : 'List'}</button>)}
        </div>
        {view === 'map' && routes.length > 0 && (
          <div className="legend">{shading && <span>{FACTS[shadeBy][0]}: {FACTS[shadeBy][1](shading.lo)} <i className="ramp" style={{ background: `linear-gradient(90deg, color-mix(in srgb, ${colors.shade} 8%, transparent), ${colors.shade})` }} /> {FACTS[shadeBy][1](shading.hi)}</span>}
            <span><i style={shading ? { border: `3px solid ${colors.selected}` } : { background: colors.selected }} />Selected ✓</span>{!shading && <span><i style={{ background: colors.route, opacity: 0.5 }} />Not selected</span>}{cfg.ldp && atzs.length > 0 && <span><i className="dash" style={{ borderColor: colors.atz }} />Shared mail area</span>}</div>
        )}
      </section>

      <main className="panel" ref={panel}>
        <div className="body" key={step}>
          {cfg.sample && <p className="sample">Sample pricing. These are placeholder rates, not a real offer.</p>}

          {step === 0 && <>
            <h1 tabIndex={-1}>Where should your mail go?</h1>
            <form className="search" onSubmit={search}>
              <label htmlFor="q">ZIP codes, or an address</label>
              <div className="row"><input id="q" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="34689 or 100 Main St, Tampa FL" autoComplete="off" required />
                <button className="btn" disabled={!!busy}>Search</button></div>
              <label className="inline">Distance from an address
                <select value={miles} onChange={(e) => setMiles(+e.target.value)}>{[1, 2, 3, 5, 10, 20].map((m) => <option key={m} value={m}>{plural(m, 'mile')}</option>)}</select></label>
            </form>
            {routes.length > 0 && <>
              <div className="row between"><p>{plural(routes.length, 'route')} found{near ? ` around ${near}` : ''}. Click the map or use the list to choose.</p></div>
              <div className="row"><button type="button" className="ghost" onClick={() => change((s) => routes.forEach((r) => s.add(r.id)))}>Select all</button>
                <button type="button" className="ghost" disabled={!selected.size} onClick={() => change((s) => s.clear())}>Clear</button></div>

              <section className="card" aria-labelledby="who"><h2 id="who">Who lives here</h2>
                <p className="muted">{selected.size ? `Your ${plural(selected.size, 'selected route')}` : `All ${plural(routes.length, 'route')} shown`}</p>
                {censusState === 'loading' || (!censusState && !source) ? <Busy>Loading Census data…</Busy> : censusState ? <><Notice kind="warn">{censusState} You can still build your order.</Notice><button type="button" className="ghost" onClick={() => loadCensus(routes.map((r) => r.id))}>Try again</button></> : <>
                  <dl className="facts">{Object.entries(FACTS).map(([k, [label, show]]) => <div key={k}><dt>{label}</dt><dd>{facts[k] != null ? show(facts[k]) : '–'}</dd></div>)}</dl>
                  <label>Color the map by<select value={shadeBy} onChange={(e) => { setShadeBy(e.target.value); if (e.target.value) setView('map'); }}><option value="">Nothing</option>{Object.entries(FACTS).map(([k, [label]]) => <option key={k} value={k}>{label}</option>)}</select></label>
                  <small className="src">{source}. Estimated for each route from the Census areas it overlaps. Income, age and home value are averages of area medians.</small></>}
              </section>

              <details className="card"><summary>Match my best customers</summary>
                <p className="muted">These choose neighborhoods by their averages, not individual people.</p>
                <div className="grid2">
                  <label>Household income<select value={prefs.income} onChange={(e) => setPrefs({ ...prefs, income: +e.target.value })}>{[0, 50000, 75000, 100000, 150000].map((v) => <option key={v} value={v}>{v ? `$${num(v)} or more` : 'Any income'}</option>)}</select></label>
                  <label>Age<select value={prefs.age} onChange={(e) => setPrefs({ ...prefs, age: e.target.value })}>{Object.entries(AGES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
                  <label>Homes<select value={prefs.home} onChange={(e) => setPrefs({ ...prefs, home: e.target.value })}><option value="any">Owners and renters</option><option value="owner">Mostly owners</option><option value="renter">Mostly renters</option></select></label>
                  <label>Up to this many homes<input type="number" min="200" step="100" value={target} onChange={(e) => setTarget(+e.target.value)} /></label>
                </div>
                <label className="check"><input type="checkbox" checked={prefs.kids} onChange={(e) => setPrefs({ ...prefs, kids: e.target.checked })} /> Prefer areas with more children</label>
                <button type="button" className="ghost" disabled={!hasPrefs || !!censusState} onClick={bestMatches}>Select best matches</button>
              </details>

              {cfg.ldp && areas.length > 0 && <div className="card"><h2>Shared mail areas</h2>
                <p className="muted">Often the lowest price. You need every route in an area.</p>
                <ul className="areas">{areas.slice(0, 12).map((a) => (
                  <li key={a.code}><span><b>{a.code}</b> {a.have} of {plural(a.total, 'route')}</span>
                    {a.have === a.total ? <em className="tag ok">All selected</em> : <button type="button" className="link" disabled={!!busy} onClick={() => wholeArea(a.code)}>Select whole area</button>}</li>))}</ul>
                {areas.length > 12 && <p className="muted">And {areas.length - 12} more on the map.</p>}</div>}
            </>}
          </>}

          {step === 1 && <>
            <h1 tabIndex={-1}>Choose a size</h1>
            <div className="sizes" role="radiogroup" aria-label="Size">{cfg.sizes.map((s) => (
              <button type="button" role="radio" aria-checked={s.id === sizeId} key={s.id} className="size" onClick={() => { setSizeId(s.id); setWeeks(null); setOptions(null); setPick(null); setQuote(null); }}>
                <span className="thumb"><i style={{ width: s.w * 5.4, height: s.h * 5.4 }} /></span>
                <span><b>{s.label} in</b><small>{s.products.map((p) => PRODUCT_NAMES[p]).join(', ')}</small>
                  {ldpHere && s.id === cfg.ldpSize && <em className="tag ldp">May qualify for our lowest-cost option here</em>}</span>
              </button>))}</div>
          </>}

          {step === 2 && <>
            <h1 tabIndex={-1}>When should it arrive?</h1>
            <p>Pick the week you want mail in homes.{sizeId === cfg.ldpSize && cfg.ldp ? ' The bar shows how much of your area shared mail can reach.' : ''}</p>
            {weeks?.ldpDown && <Notice kind="warn">Shared mail availability can’t be checked right now. EDDM and Saturation still work.</Notice>}
            {weeks && !weeks.weeks.length && <Notice kind="warn">No weeks are open for this selection. Try another size or area.</Notice>}
            {weeks && <div className="weeks" role="radiogroup" aria-label="Week">{weeks.weeks.map((w) => (
              <button type="button" role="radio" aria-checked={w.week === week} key={w.week} className="week" onClick={() => { setWeek(w.week); setOptions(null); setPick(null); setQuote(null); }}>
                <span><b>Week of {day(w.week)}</b><small>{w.mailable ? `Other mail goes out ${day(w.mail_date)}` : 'Shared mail only'}</small></span>
                {w.ldp && <span className="cov"><span className="bar"><i style={{ width: `${Math.round(w.ldp.coverage * 100)}%` }} /></span>
                  <small>{w.ldp.coverage > 0 ? `${Math.round(w.ldp.coverage * 100)}% shared mail${w.ldp.type === 'express' ? ', express' : ''}` : w.ldp.partial ? 'Open if you add routes' : 'No shared mail'}</small></span>}
              </button>))}</div>}
          </>}

          {step === 3 && <>
            <h1 tabIndex={-1}>Compare your options</h1>
            <p>{size?.label} in, arriving around the week of {day(week)}.</p>
            {options?.ldpDown && <Notice kind="warn">Shared mail availability can’t be checked right now. EDDM and Saturation still work.</Notice>}
            {options?.cards.slice().sort((a, b) => b.eligible - a.eligible || a.total_cents / a.homes - b.total_cents / b.homes).map((c) => (
              <article key={c.key} className={`card option ${c.eligible ? '' : 'off'}`}>
                <div className="row between"><h2>{PRODUCT_NAMES[c.key]}</h2>{c.eligible && c.total_cents / c.homes === best && <em className="tag ok">Lowest price per home</em>}</div>
                {c.eligible ? <>
                  <p className="price"><b>{money(c.total_cents)}</b><span>{(c.total_cents / c.homes).toFixed(1)}¢ per home, {num(c.homes)} homes</span></p>
                  <p className="muted">{ABOUT[c.key]}</p>
                  <ul className="parts">{c.portions.map((p) => <li key={p.product}><b>{PRODUCT_NAMES[p.product]}</b> {num(p.qty)} homes, arrives about {day(p.arrives[0])} to {day(p.arrives[1])}</li>)}</ul>
                  <button type="button" className="btn wide" disabled={!!busy} onClick={() => makeQuote(c.key)}>Choose {PRODUCT_NAMES[c.key]}</button>
                </> : <><p>{c.reason}</p><div className="row">{c.fixes.map((f) => <button type="button" className="ghost" key={f.label} disabled={!!busy} onClick={() => fix(f)}>{f.label}</button>)}</div></>}
              </article>))}
            {options?.complete.length > 0 && <div className="card"><h2>Complete an area</h2><p className="muted">Add the missing routes so shared mail can cover the whole area.</p>
              <ul className="areas">{options.complete.map((a) => (
                <li key={a.code}><span><b>{a.code}</b> {a.have} of {plural(a.total, 'route')}<small>Adds {num(a.extraHomes)} homes{a.total_cents != null ? `. New total ${money(a.total_cents)}` : '. Still below the shared mail minimum'}</small></span>
                  <button type="button" className="link" disabled={!!busy} onClick={() => fix({ add: a.missing, atz: a.code })}>Add {plural(a.missing.length, 'route')}</button></li>))}</ul></div>}
            {options?.otherWeeks.length > 0 && <div className="card"><h2>Try another week</h2><p className="muted">Shared mail reaches more of your area on these weeks.</p>
              <ul className="areas">{options.otherWeeks.map((w) => <li key={w.week}><span><b>Week of {day(w.week)}</b> {Math.round(w.coverage * 100)}% covered</span><button type="button" className="link" disabled={!!busy} onClick={() => fix({ week: w.week })}>Use this week</button></li>)}</ul></div>}
          </>}

          {step === 4 && quote && <>
            <h1 tabIndex={-1}>Review your order</h1>
            {quote.portions.map((p) => (
              <article className="card" key={p.product}>
                <div className="row between"><h2>{PRODUCT_NAMES[p.product]}</h2><b>{money(p.sell_cents)}</b></div>
                <dl><dt>Size</dt><dd>{cfg.sizes.find((s) => s.id === p.sizeId)?.label} in</dd><dt>Area</dt><dd>{num(p.qty)} homes on {plural(p.routes, 'route')}{p.atzs ? ` (${p.atzs.join(', ')})` : ''}</dd>
                  <dt>Arrives</dt><dd>About {day(p.arrives[0])} to {day(p.arrives[1])}</dd>
                  {p.mail_date && <><dt>Mails</dt><dd>{longDay(p.mail_date)}</dd></>}{p.proof_deadline && <><dt>Approve proof by</dt><dd>{longDay(p.proof_deadline)}</dd></>}</dl>
                <table className="lines"><tbody>{p.lines.map((l) => <tr key={l.type}><td>{p.product === 'LDP' && l.type === 'production' ? 'Printing and postage' : LINES[l.type]}</td><td className="n">{num(l.qty)} × {rate(l.rate)}</td><td className="n">{money(l.amount_cents)}</td></tr>)}</tbody></table>
              </article>))}
            <div className="total"><span>Total</span><b>{money(quote.total_cents)}</b></div>
            <p className="muted">Price held until {new Date(quote.expires_at).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })}. Dates are estimates, and shared mail space isn’t reserved until you check out.</p>
            <button type="button" className="btn wide big" disabled={!!busy} onClick={checkout}>{cfg.button}</button>
          </>}

          {busy && <Busy>{busy}</Busy>}
          <Notice kind="error">{error}</Notice>
          {error && step === 2 && !weeks && <button type="button" className="ghost" onClick={() => loadWeeks()}>Try again</button>}
          {error && step === 3 && !options && <button type="button" className="ghost" onClick={() => loadOptions()}>Try again</button>}
        </div>
      </main>

      <footer className="summary">
        <dl><div><dt>Homes</dt><dd aria-live="polite">{num(homes)}</dd></div><div><dt>Routes</dt><dd>{num(selected.size)}</dd></div>
          <div><dt>Size</dt><dd>{size?.label ?? '–'}</dd></div><div><dt>Week of</dt><dd>{week ? day(week) : '–'}</dd></div><div><dt>Total</dt><dd>{shownTotal != null ? money(shownTotal) : '–'}</dd></div></dl>
        <div className="row">{step > 0 && <button type="button" className="ghost" disabled={!!busy} onClick={() => go(step - 1)}>Back</button>}
          {step < 3 && <button type="button" className="btn" disabled={!ready || !!busy} onClick={() => go(step + 1)}>Next: {STEPS[step + 1]}</button>}</div>
      </footer>
    </div>
  );
}
