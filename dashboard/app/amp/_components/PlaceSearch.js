'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { loadGoogle } from '../_lib/google.js';
import { plural } from '../_lib/ui.js';

const CITY = ['locality', 'postal_town', 'sublocality', 'neighborhood', 'administrative_area_level_3'];

// One box for ZIPs, an address or a city. Google suggests matches when a key is
// set and Places is turned on. Without it, this is a plain search box.
export default function PlaceSearch({ mapKey, query, setQuery, miles, setMiles, onSearch, busy, label, action, big }) {
  const id = useId();
  const [items, setItems] = useState([]);
  const [at, setAt] = useState(-1);
  const place = useRef(null); // the suggestion now in the box
  const token = useRef(null);
  const fails = useRef(0); // stop asking after three failures in a row
  const seq = useRef(0);
  const timer = useRef(0);
  useEffect(() => () => { clearTimeout(timer.current); seq.current += 1; }, []);

  const close = () => { clearTimeout(timer.current); seq.current += 1; setItems([]); setAt(-1); };

  function type(text) {
    setQuery(text); place.current = null; setAt(-1);
    clearTimeout(timer.current);
    const mine = ++seq.current;
    // Finished ZIPs and ZIP lists need no help.
    if (!mapKey || fails.current > 2 || text.trim().length < 3 || /^[\s,]*\d{5}([\s,]+\d{0,5})*$/.test(text)) { setItems([]); return; }
    timer.current = setTimeout(async () => {
      try {
        const { AutocompleteSuggestion, AutocompleteSessionToken } = await (await loadGoogle(mapKey)).importLibrary('places');
        token.current ??= new AutocompleteSessionToken();
        const { suggestions } = await AutocompleteSuggestion.fetchAutocompleteSuggestions({ input: text, sessionToken: token.current, includedRegionCodes: ['us'] });
        fails.current = 0;
        if (mine === seq.current) setItems(suggestions.map((s) => s.placePrediction).filter(Boolean).slice(0, 5));
      } catch (e) {
        console.warn('Address suggestions are off:', e?.message);
        fails.current += 1; // plain search still works
        if (mine === seq.current) setItems([]);
      }
    }, 200);
  }

  async function choose(p) {
    const text = p.text.toString().replace(/, USA$/, '');
    close(); setQuery(text);
    const types = p.types ?? [];
    const zip = types.includes('postal_code') && text.match(/\b\d{5}\b/)?.[0];
    if (zip) { token.current = null; setQuery(zip); onSearch({ zips: [zip] }); return; }
    // A city needs a wider circle than a street address.
    const reach = types.some((t) => CITY.includes(t)) ? Math.max(miles, 5) : miles;
    setMiles(reach);
    try {
      const found = p.toPlace();
      await found.fetchFields({ fields: ['location'] });
      place.current = { lat: found.location.lat(), lon: found.location.lng(), label: text };
    } catch { place.current = null; }
    token.current = null; // Google counts typing plus one choice as a session
    onSearch(place.current ? { point: place.current, miles: reach } : { address: text, miles: reach });
  }

  function submit(e) {
    e.preventDefault();
    // Unfinished text is often the wrong town, so use the top suggestion if the list is open.
    if (items.length) { choose(items[Math.max(at, 0)]); return; }
    close();
    const zips = /^[\s,]*\d{5}([\s,]+\d{5})*[\s,]*$/.test(query) ? query.match(/\d{5}/g) : null;
    onSearch(zips ? { zips } : place.current ? { point: place.current, miles } : { address: query, miles });
  }

  function keys(e) {
    if (!items.length) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setAt((n) => (n + (e.key === 'ArrowDown' ? 1 : n < 0 ? 0 : -1) + items.length) % items.length); }
    // Escape closes the list first, and the dialog only on a second press.
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
  }

  return (
    <form className={`search ${big ? 'large' : ''}`} onSubmit={submit}>
      <label htmlFor={id}>{label}</label>
      <div className="row">
        <div className="combo" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) close(); }}>
          <input id={id} value={query} onChange={(e) => type(e.target.value)} onKeyDown={keys} placeholder="34689, Tampa FL or 100 Main St" autoComplete="off" spellCheck="false" required
            role="combobox" aria-expanded={items.length > 0} aria-controls={`${id}-list`} aria-autocomplete="list" aria-activedescendant={at >= 0 ? `${id}-${at}` : undefined} />
          <div className="suggest" hidden={!items.length}>
            <ul id={`${id}-list`} role="listbox" aria-label="Suggestions">{items.map((p, i) => (
              <li key={p.placeId ?? i} id={`${id}-${i}`} role="option" aria-selected={i === at} onPointerDown={(e) => e.preventDefault()} onClick={() => choose(p)} onPointerMove={() => setAt(i)}>
                <b>{p.mainText?.toString() ?? p.text.toString()}</b><small>{p.secondaryText?.toString()}</small></li>))}</ul>
            <p translate="no">Google Maps</p>
          </div>
        </div>
        <button className="btn" disabled={busy}>{action}</button>
      </div>
      <label className="inline">Distance from an address or city
        <select value={miles} onChange={(e) => setMiles(+e.target.value)}>{[1, 2, 3, 5, 10, 20].map((m) => <option key={m} value={m}>{plural(m, 'mile')}</option>)}</select></label>
    </form>
  );
}
