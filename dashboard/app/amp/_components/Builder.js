'use client';

import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import MapView from './MapView';
import PlaceSearch from './PlaceSearch';
import Calendar, { firstMonth, priced } from './Calendar';
import Unlock, { Confetti } from './Unlock';
import { api, setEmbedKey, day, longDay, mapTheme, money, num, plural, rate, themeVars } from '../_lib/ui.js';
import { PRODUCT_NAMES } from '../_lib/rules.js';

const STEPS = ['Area', 'Size and date', 'Review'];
const LINES = { production: 'Printing', postage: 'Postage', list_fee: 'Address list', ldp_express: 'Express' };
const ABOUT = {
  LDP: 'Our lowest price. A postcard in the neighborhood mail package, printing and postage included.',
  BLEND: 'Discount Zone prices where they’re open, addressed mail everywhere else. One design, one order.',
  EDDM: 'Your own piece to every home on each route. No address list needed.',
  SATURATION: 'Your own piece, addressed to the homes on each route.',
};
const NONE = [];
const NOOP = () => {};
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

// Asks for the one thing every order needs before anything else.
function Where({ onClose, children }) {
  const box = useRef(null);
  // showModal focuses the close button, so move to the box the customer needs.
  useEffect(() => { if (!box.current.open) box.current.showModal(); box.current.querySelector('input')?.focus(); }, []);
  return (
    <dialog ref={box} className="where" aria-labelledby="where" onClose={onClose}>
      <button type="button" className="ghost x" aria-label="Close" onClick={() => box.current.close()}>×</button>
      <h1 id="where">Where should your mail go?</h1>
      <p>Enter a location and we’ll show the homes you can reach, who lives there and what it costs.</p>
      {children}
    </dialog>
  );
}

export default function Builder({ partner = '', embed = null }) {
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
  const [asking, setAsking] = useState(true); // the opening "where" dialog
  const [near, setNear] = useState('');
  const [census, setCensus] = useState({});
  const [censusState, setCensusState] = useState('');
  const [source, setSource] = useState('');
  const [shadeBy, setShadeBy] = useState('');
  const [view, setView] = useState('map');
  const [prefs, setPrefs] = useState(NO_PREFS);
  const [target, setTarget] = useState(5000);
  const [sizeId, setSizeId] = useState(null);
  const [calendar, setCalendar] = useState(null);
  const [month, setMonth] = useState(null);
  const [pick, setPick] = useState(null); // { week, key }
  const [plan, setPlan] = useState(null);
  const [planning, setPlanning] = useState(false);
  const [working, setWorking] = useState(false);
  const [party, setParty] = useState(0);
  const [before, setBefore] = useState(null); // what Undo goes back to
  const [quote, setQuote] = useState(null);
  const [campaign, setCampaign] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const panel = useRef(null);
  const call = useRef(0);

  const framed = !!embed;
  const parent = embed?.parent;
  // Tells the reseller's page what happened. No personal data or prices.
  const tell = useCallback((type, more) => { if (parent && window.parent !== window) window.parent.postMessage({ source: 'mail-builder', type, ...more }, parent); }, [parent]);

  useEffect(() => {
    setEmbedKey(embed?.key ?? null);
    api(`builder/config?partner=${encodeURIComponent(partner)}`).then((c) => { setCfg(c); tell('ready'); }, (e) => setFatal(e.message));
  }, [partner, embed?.key, tell]);
  useEffect(() => { if (cfg) tell('step_changed', { step: step + 1 }); }, [cfg, step, tell]);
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
    setCalendar(null); setPick(null); setQuote(null); setBefore(null);
  }, []);
  const toggle = useCallback((id) => change((s) => { if (!s.delete(id)) s.add(id); }), [change]);

  function merge(found) {
    setRoutes((old) => [...new Map([...old, ...found.routes].map((r) => [r.id, r])).values()]);
    setAtzs((old) => [...new Map([...old, ...found.atzs].map((a) => [a.code, a])).values()]);
  }

  async function search(where) {
    const found = await run('Finding carrier routes…', () => api('builder/search', where));
    if (!found) return;
    setRoutes(found.routes); setAtzs(found.atzs); setNear(where.point?.label ?? found.center?.address ?? ''); setAsking(false);
    change((s) => s.clear()); setPlan(null); setFitKey((k) => k + 1);
  }

  async function wholeArea(code) {
    const found = await run('Loading the whole zone…', () => api('builder/search', { atzs: [code] }));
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

  // Ask what it would take to reach a Discount Zone, shortly after each change.
  const planSeq = useRef(0);
  useEffect(() => {
    // After an unlock the card already describes this exact selection.
    if (!cfg?.ldp || !routes.length || working || before || step !== 0) return undefined;
    const mine = ++planSeq.current;
    setPlanning(true);
    const t = setTimeout(async () => {
      const from = selected.size ? routes.filter((r) => selected.has(r.id)) : routes;
      const b = [Infinity, Infinity, -Infinity, -Infinity];
      const walk = (c) => { if (typeof c[0] === 'number') { b[0] = Math.min(b[0], c[0]); b[1] = Math.min(b[1], c[1]); b[2] = Math.max(b[2], c[0]); b[3] = Math.max(b[3], c[1]); } else c.forEach(walk); };
      from.forEach((r) => walk(r.geometry.coordinates));
      let next = null;
      try { next = await api('builder/unlock', { partner, routes: [...selected], zones: atzs.map((a) => a.code).slice(0, 300), center: [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2] }); } catch { /* the builder works without it */ }
      if (mine === planSeq.current) { setPlan(next); setPlanning(false); }
    }, 500);
    return () => clearTimeout(t);
  }, [cfg, partner, routes, atzs, selected, working, before, step]);

  // "Do it for me": bring in the zones, light them up one at a time, set the size and week.
  async function doUnlock() {
    const p = plan;
    const undo = { selected: new Set(selected), sizeId };
    setWorking(true);
    const found = p.added ? await run('Finding your zones…', () => api('builder/search', { atzs: p.zones.map((z) => z.code) })) : { routes: [], atzs: [] };
    if (!found) { setWorking(false); return; }
    merge(found);
    setView('map'); setFitKey((k) => k + 1);
    const keep = new Set(p.routes);
    const now = new Set([...selected].filter((id) => keep.has(id)));
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    for (const z of p.zones) {
      if (!still) await new Promise((r) => setTimeout(r, Math.max(120, Math.min(380, 2400 / p.zones.length))));
      z.routes.forEach((id) => now.add(id));
      setSelected(new Set(now));
    }
    setSelected(keep);
    setSizeId(cfg.ldpSize); setPick({ week: p.week, key: p.key }); setMonth(p.week.slice(0, 7));
    setCalendar(null); setQuote(null); setBefore(undo);
    setPlan({ ...p, status: 'ready', current: p.zoneHomes, added: 0, dropped: 0, zones: p.zones.map((z) => ({ ...z, isNew: false })) });
    setParty((n) => n + 1); setWorking(false);
  }
  function undoUnlock() {
    const b = before;
    change((s) => { s.clear(); b.selected.forEach((id) => s.add(id)); });
    setSizeId(b.sizeId); setPlan(null);
  }

  const loadCalendar = async (ids, size, want = pick) => {
    setCalendar(null); setQuote(null);
    const c = await run('Pricing every week…', () => api('builder/calendar', { partner, routes: ids, sizeId: size }));
    if (!c) return;
    const keep = want && c.weeks.find((w) => w.week === want.week)?.cards.find((x) => x.key === want.key)?.eligible;
    setPick(keep ? want : null); setCalendar(c);
    setMonth((m) => (keep ? want.week.slice(0, 7) : m && c.weeks.some((w) => w.week.startsWith(m)) ? m : firstMonth(c.weeks)));
  };
  const changeSize = (id) => { setSizeId(id); loadCalendar([...selected], id); };

  function go(n) {
    setError('');
    if (n === 2) { if (quote) setStep(2); else makeQuote(); return; }
    setStep(n);
    if (n === 1 && !calendar) {
      // Start on the Discount Zone size where there's a zone, otherwise the first size EDDM accepts.
      const size = sizeId ?? (cfg.ldp && areas.some((a) => a.have) ? cfg.ldpSize : (cfg.sizes.find((x) => x.products.includes('EDDM')) ?? cfg.sizes[0]).id);
      setSizeId(size); loadCalendar([...selected], size);
    }
  }

  // Fixes run only when the customer presses their button.
  async function fix(f) {
    if (f.size) return changeSize(f.size);
    if (f.week) { setMonth(f.week.slice(0, 7)); const w = calendar.weeks.find((x) => x.week === f.week); const c = w && priced(w)[0]; if (c) setPick({ week: f.week, key: c.key }); return undefined; }
    const next = new Set([...selected].filter((id) => !f.remove.includes(id)));
    setSelected(next); setBefore(null); setPlan(null);
    return loadCalendar([...next], sizeId, pick && { week: pick.week, key: 'LDP' });
  }
  async function addZone(week, offer) {
    const found = await run('Adding the routes…', () => api('builder/search', { atzs: [offer.code] }));
    if (!found) return;
    merge(found);
    const next = new Set([...selected, ...offer.missing]);
    setSelected(next); setBefore(null); setPlan(null);
    await loadCalendar([...next], sizeId, { week, key: offer.key });
    setParty((n) => n + 1);
  }

  async function makeQuote() {
    const q = await run('Locking your price…', () => api('builder/quote', { partner, routes: [...selected], sizeId: chosen.sizeId, week: pick.week, key: pick.key }));
    if (!q) return;
    setCampaign((old) => old || `${near || routes.find((r) => selected.has(r.id))?.zip || 'Mailing'}, week of ${day(pick.week)}`.slice(0, 80));
    setQuote(q); setStep(2); tell('quote_created');
  }
  async function checkout() {
    const r = await run('Checking availability and saving your order…', () => api('builder/handoff', { quoteId: quote.id, campaign }));
    if (!r) return;
    if (!framed || window.parent === window) { window.location.assign(r.redirect); return; }
    if (!parent) { setError('Checkout isn’t set up for this website yet.'); return; }
    setBusy('Taking you to checkout…');
    tell('checkout_started', { url: r.redirect });
  }

  if (fatal) return <div className="center"><h1>Order builder unavailable</h1><p>{fatal}</p></div>;
  if (!cfg) return <div className="center"><Busy>Loading…</Busy></div>;

  const sizeLabel = (id) => cfg.sizes.find((s) => s.id === id)?.label;
  const week = pick?.week;
  const shown = calendar?.weeks.find((w) => w.week === week);
  const chosen = shown?.cards.find((c) => c.key === pick.key);
  const shownTotal = quote?.total_cents ?? chosen?.total_cents;
  const reach = [true, selected.size > 0, !!quote || !!chosen];
  const planView = step === 1;
  const where = { mapKey: cfg.mapKey, query, setQuery, miles, setMiles, onSearch: search, busy: !!busy };

  return (
    <div className={`root builder ${planView ? 'planning' : ''}`} data-mode={dark ? 'dark' : 'light'} style={themeVars(cfg.theme)}>
      <header className="top">
        <div className="brand"><span className="mark">{cfg.name[0]}</span><b>{cfg.name}</b></div>
        <nav aria-label="Steps"><ol className="steps">
          {STEPS.map((s, i) => (
            <li key={s}><button type="button" disabled={!reach[i] || !!busy || working} aria-current={i === step ? 'step' : undefined} className={i < step ? 'done' : ''} onClick={() => go(i)}><span>{i + 1}</span>{s}</button></li>
          ))}
        </ol></nav>
        <button type="button" className="ghost mode" onClick={() => setDark(!dark)}>{dark ? 'Light' : 'Dark'}</button>
      </header>

      {asking && step === 0 && <Where onClose={() => { setAsking(false); setError(''); }}>
        <PlaceSearch {...where} big label="Address, ZIP codes or city" action="Show my area" />
        {busy ? <Busy>{busy}</Busy> : <Notice kind="error">{error}</Notice>}
      </Where>}
      {party > 0 && <Confetti key={party} colors={[cfg.theme.ldp, cfg.theme.selected, cfg.theme.primary, cfg.theme.accent]} />}
      <section className="stage" aria-label={planView ? 'Calendar' : 'Map'}>
        <MapView hidden={view !== 'map' || planView} routes={routes} atzs={cfg.ldp ? atzs : NONE} selected={selected} onToggle={working ? NOOP : toggle} mapKey={cfg.mapKey} theme={colors} dark={dark} shades={shading?.map ?? null} fitKey={fitKey} onFail={() => setView('list')} />
        {planView && <div className="cal-wrap">
          {calendar && month ? <Calendar data={calendar} sizeId={sizeId} sizeLabel={sizeLabel} pick={pick} month={month} setMonth={setMonth} busy={!!busy} onPick={(w, key) => { setPick({ week: w, key }); setQuote(null); setError(''); }} onAdd={addZone} />
            : <div className="center">{busy ? <Busy>{busy}</Busy> : <button type="button" className="ghost" onClick={() => loadCalendar([...selected], sizeId)}>Load the calendar</button>}</div>}
        </div>}
        {view === 'list' && !planView && (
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
 {!planView && <div className="seg view" role="group" aria-label="View">
          {['map', 'list'].map((v) => <button type="button" key={v} aria-pressed={view === v} onClick={() => setView(v)}>{v === 'map' ? 'Map' : 'List'}</button>)}
        </div>}
        {view === 'map' && !planView && routes.length > 0 && (
          <div className="legend">{shading && <span>{FACTS[shadeBy][0]}: {FACTS[shadeBy][1](shading.lo)} <i className="ramp" style={{ background: `linear-gradient(90deg, color-mix(in srgb, ${colors.shade} 8%, transparent), ${colors.shade})` }} /> {FACTS[shadeBy][1](shading.hi)}</span>}
            <span><i style={shading ? { border: `3px solid ${colors.selected}` } : { background: colors.selected }} />Selected ✓</span>{!shading && <span><i style={{ background: colors.route, opacity: 0.5 }} />Not selected</span>}{cfg.ldp && atzs.length > 0 && <span><i className="dash" style={{ borderColor: colors.atz }} />Discount Zone</span>}</div>
        )}
      </section>

      <main className="panel" ref={panel}>
        <div className="body" key={step}>

          {step === 0 && <>
            <h1 tabIndex={-1}>Where should your mail go?</h1>
            {!asking && <PlaceSearch {...where} label="Address, ZIP codes or city" action="Search" />}
            {routes.length > 0 && <>
              <div className="row between"><p>{plural(routes.length, 'route')} found{near ? ` around ${near}` : ''}. Click the map or use the list to choose.</p></div>
              <div className="row"><button type="button" className="ghost" onClick={() => change((s) => routes.forEach((r) => s.add(r.id)))}>Select all</button>
                <button type="button" className="ghost" disabled={!selected.size} onClick={() => change((s) => s.clear())}>Clear</button></div>

              {cfg.ldp && <Unlock plan={plan} loading={planning} working={working} done={!!before} onGo={doUnlock} onUndo={undoUnlock} onCalendar={() => go(1)} />}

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

              {cfg.ldp && areas.length > 0 && <div className="card"><h2>Discount Zones here</h2>
                <p className="muted">Pick your own. Each zone needs every route, and an order needs {num(cfg.ldpMin)} homes.</p>
                <ul className="areas">{areas.slice(0, 12).map((a) => (
                  <li key={a.code}><span><b>{a.code}</b> {a.have} of {plural(a.total, 'route')}</span>
                    {a.have === a.total ? <em className="tag ok">All selected</em> : <button type="button" className="link" disabled={!!busy} onClick={() => wholeArea(a.code)}>Select whole zone</button>}</li>))}</ul>
                {areas.length > 12 && <p className="muted">And {areas.length - 12} more on the map.</p>}</div>}
            </>}
          </>}

          {step === 1 && <>
            <h1 tabIndex={-1}>Pick your price</h1>
            <p>Each bar on the calendar is a week your mail could be in homes. Choose the one you like.</p>
            <h2 className="label">Size</h2>
            <div className="chipset" role="radiogroup" aria-label="Size">{cfg.sizes.map((s) => (
              <button type="button" role="radio" aria-checked={s.id === sizeId} key={s.id} disabled={!!busy} onClick={() => s.id !== sizeId && changeSize(s.id)}>
                <i style={{ width: s.w * 2.6, height: s.h * 2.6 }} /><span>{s.label}</span>{s.products.includes('LDP') && cfg.ldp && <em className="tag ldp">Discount Zone</em>}</button>))}</div>
            {calendar?.ldpDown && <Notice kind="warn">Discount Zones can’t be checked right now. EDDM and Saturation still work.</Notice>}
            {calendar && !shown && <div className="card quiet"><p className="muted">{calendar.weeks.some((w) => priced(w).length) ? 'Nothing picked yet. Prices include printing and postage.' : 'Nothing is open for this selection. Try another size, or add homes.'}</p>
              {!calendar.weeks.some((w) => priced(w).length) && [...new Set(calendar.weeks.at(-1).cards.map((c) => c.reason))].map((x) => <p key={x}>{x}</p>)}</div>}
            {shown && <>
              <h2 className="label">Week of {day(week)}</h2>
              {shown.cards.slice().sort((a, b) => (b.key === pick.key) - (a.key === pick.key) || b.eligible - a.eligible || a.total_cents / a.homes - b.total_cents / b.homes).map((c) => (
                <article key={c.key} className={`card option ${c.eligible ? '' : 'off'} ${c.key === pick.key ? 'picked' : ''}`}>
                  <div className="row between"><h2>{PRODUCT_NAMES[c.key]}</h2>{c.key === pick.key && <em className="tag ok">Your pick</em>}</div>
                  {c.eligible ? <>
                    <p className="price"><b>{money(c.total_cents)}</b><span>{(c.total_cents / c.homes).toFixed(1)}¢ per home, {num(c.homes)} homes</span></p>
                    {c.sizeId !== sizeId && <p className="muted">Priced at {sizeLabel(c.sizeId)} in, because {PRODUCT_NAMES[c.key]} isn’t available at {sizeLabel(sizeId)}.</p>}
                    {c.key === pick.key ? <><p className="muted">{ABOUT[c.key]}</p>
                      <ul className="parts">{c.portions.map((p) => <li key={p.product}><b>{PRODUCT_NAMES[p.product]}</b> {num(p.qty)} homes, arrives about {day(p.arrives[0])} to {day(p.arrives[1])}</li>)}</ul></>
                      : <button type="button" className="ghost" disabled={!!busy} onClick={() => { setPick({ week, key: c.key }); setQuote(null); }}>Pick this instead</button>}
                  </> : <><p>{c.reason}</p><div className="row">{c.fixes.map((f) => <button type="button" className="ghost" key={f.label} disabled={!!busy} onClick={() => fix(f)}>{f.label}</button>)}</div></>}
                </article>))}</>}
          </>}

          {step === 2 && quote && <>
            <h1 tabIndex={-1}>Review your order</h1>
            <label className="name">Campaign name<input value={campaign} maxLength={80} onChange={(e) => setCampaign(e.target.value)} /><small>So you can find this order later.</small></label>
            {quote.portions.map((p) => (
              <article className="card" key={p.product}>
                <div className="row between"><h2>{PRODUCT_NAMES[p.product]}</h2><b>{money(p.sell_cents)}</b></div>
                <dl><dt>Size</dt><dd>{cfg.sizes.find((s) => s.id === p.sizeId)?.label} in</dd><dt>Area</dt><dd>{num(p.qty)} homes on {plural(p.routes, 'route')}{p.atzs ? ` (${p.atzs.join(', ')})` : ''}</dd>
                  <dt>Arrives</dt><dd>About {day(p.arrives[0])} to {day(p.arrives[1])}</dd>
                  {p.mail_date && <><dt>Mails</dt><dd>{longDay(p.mail_date)}</dd></>}{p.proof_deadline && <><dt>Approve proof by</dt><dd>{longDay(p.proof_deadline)}</dd></>}</dl>
                <table className="lines"><tbody>{p.lines.map((l) => <tr key={l.type}><td>{p.product === 'LDP' && l.type === 'production' ? 'Printing and postage' : LINES[l.type]}</td><td className="n">{num(l.qty)} × {rate(l.rate)}</td><td className="n">{money(l.amount_cents)}</td></tr>)}</tbody></table>
              </article>))}
            <div className="total"><span>Total</span><b>{money(quote.total_cents)}</b></div>
            <p className="muted">Price held until {new Date(quote.expires_at).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })}. Dates are estimates, and Discount Zone space isn’t reserved until you check out.</p>
            <button type="button" className="btn wide big" disabled={!!busy || !campaign.trim()} onClick={checkout}>{cfg.button}</button>
          </>}

          {busy && !(planView && !calendar) && <Busy>{busy}</Busy>}
          <Notice kind="error">{asking && step === 0 ? '' : error}</Notice>
        </div>
      </main>

      <footer className="summary">
        <dl><div><dt>Homes</dt><dd aria-live="polite">{num(step > 0 && chosen ? chosen.homes : before && plan?.status === 'ready' ? plan.homes : homes)}</dd></div><div><dt>Routes</dt><dd>{num(selected.size)}</dd></div>
          <div><dt>Size</dt><dd>{sizeLabel(chosen?.sizeId ?? sizeId) ?? '–'}</dd></div><div><dt>Week of</dt><dd>{week ? day(week) : '–'}</dd></div><div><dt>Total</dt><dd>{shownTotal != null ? money(shownTotal) : '–'}</dd></div></dl>
        <div className="row">{step > 0 && <button type="button" className="ghost" disabled={!!busy} onClick={() => go(step - 1)}>Back</button>}
          {step === 0 && <button type="button" className="btn" disabled={!selected.size || !!busy || working} onClick={() => go(1)}>See prices</button>}
          {step === 1 && <button type="button" className="btn" disabled={!chosen || !!busy} onClick={() => go(2)}>Review order</button>}</div>
      </footer>
    </div>
  );
}
