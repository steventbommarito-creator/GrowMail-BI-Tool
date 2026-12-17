# AMP order builder: start here

Read this first in a new session. It covers what exists, the rules, how to test, and what's left.
Last updated 2026-12-17.

**What it is:** a working prototype where a print partner's customer picks an area, compares direct mail prices, and
orders. Live at `tools.growmail.com/amp`, behind the normal @growmail.com login.
**Original spec:** `~/Downloads/order-builder-spec/BUILD_SPEC.md` and `ldp-proof-deadlines.json`. Where this file differs, this file is newer.
**Repo:** `~/Documents/GitHub/GrowMail-BI-Tool` (the deployed one). `~/bi-automation` is an old copy; don't build there.
**Next.js here is version 16** and differs from older ones. Read `dashboard/AGENTS.md` before changing routes or layouts.

## Status
| Change | State |
|---|---|
| Prototype, `amp` database schema | Live (`2751a68`) |
| Census demographics | Live (`fde7525`) |
| Price calendar, Unlock Discount Zone, 10,000 minimum, rename, UPrinting colors | Pushed 2026-12-17 |

| Opening dialog, address suggestions, light mode by default | Live (`f036d33`) |
| Reseller embed, API keys, checkout handoff, campaign names, sample pricing notices removed | Steps 1 and 3 below done 2026-12-17. The public embed stays off until step 2 |

## Going live with the embed, in this order
1. Run `supabase/migrations/20261218090000_amp_reseller_embed.sql`. It only adds things, so the old code keeps working.
2. In Vercel, add `AMP_SUPABASE_SECRET_KEY` (a Supabase secret key) and `AMP_ADMIN_EMAILS` (comma separated). Never commit either.
   The secret key can reach the whole Supabase project, so keep it to server code.
3. Push. Without the settings, staff can still use /amp, but the public embed answers "not available yet".
4. In admin: create a key, set the checkout address and approve the website. Try it at `/amp/demo`.
5. Once that works, run `20261218100000_amp_server_only.sql` so browser sessions can't touch the tables directly. **Never run it before step 2.**

## Steven's decisions
- The public builder stays inside this dashboard project (asked and confirmed 2026-12-17).
- No "sample pricing" wording anywhere. The rates are still made up until real ones are entered.
- One folder inside the dashboard, isolated from the BI tools. Not its own Vercel project.
- @growmail.com login for everything. A separate `amp` Supabase schema.
- All prices are made-up placeholders until real ones are supplied.
- LDP / shared mail is called **Discount Zone** everywhere customers see it. Code and database still say `LDP`.
- A Discount Zone order is never below **10,000 homes**. `LDP_MIN` in `_lib/rules.js` enforces it. Settings can raise it, not lower it.
- The date picker is a full calendar with each product's price on every week.
- If an area can reach a Discount Zone, offer "Unlock the Discount Zone" with a "Do it for me" button.
- The Sunrise demo partner uses UPrinting's colors, sampled from their logo. Its name is still "Sunrise Print Co. (demo)".

## Rules for working on this
- **Steven controls every push, deploy and database change.** Each one needs a fresh yes. Pushing `main` deploys to Vercel.
- Never put keys in code, docs, chat or logs. Address service keys go in the admin screen only.
- Use the address service's test mode only. No live address pulls without Steven's approval. Never show test mode to partners.
- Never turn off certificate checks. Don't commit Valassis documents.
- The builder must never receive cost, floor or wholesale figures.
- Never add routes, change dates or switch products without the customer's click. "Do it for me" shows what it will change first, and can be undone.
- Demographics choose areas, not people. The copy must say so.

## How the flow works
1. **Area:** a dialog asks for an address, ZIP or city first. Google suggestions need Places API (New) on the key; without it the box still works.
   Then pick routes on the map or list. Census facts and best-match shading. The unlock card shows a meter toward 10,000.
2. **Size and date:** calendar with price bars. Clicking a bar picks the week and product together. Changing size reprices every week.
   A product that can't use the chosen size is priced at the first size it can use, and labeled with it.
3. **Review**, then mock checkout. No card is charged.

**Do it for me** (`unlock` in `service.js`, `planZones` in `ldp.js`): starts with zones already in view, then looks 6 and 12 miles out.
Keeps finished zones, then finishes started ones, then adds the nearest, until one week has 10,000 open homes.
Between weeks it keeps the most of the customer's picks, then avoids express, then goes soonest. Other routes stay as
Saturation when that's allowed; otherwise the card says how many are left out.

**Blended orders** ("Discount Zone + Saturation") show on every week where complete, open zones cover part of the area and
Saturation can mail the rest. The zone part must reach 10,000 homes by itself; Saturation homes never count toward it, and
the Saturation part has its own minimum.

Discount Zones are sold by whole zone (ATZ), only at 8.375 × 5.5, and use the zone's own home count. That count can differ
slightly from the sum of its routes.

## Reseller embed and checkout
- `embed.js` puts `/amp/e/{embed key}` in a frame. `proxy.js` calls `_lib/gate.js`, the only list of addresses open without a login.
  `gate.js` also tells browsers which sites may show the builder.
- `api/public` serves the embed. The embed key decides the reseller; a partner named in the request is ignored. Rate limited per visitor.
- `api/v1` is for reseller servers with a private `sk_live_` key. Only a hash is stored. `PARTNER_GUIDE.md` is what to send their developer.
- Checkout goes only to the address saved in admin. With none saved, it uses the mock checkout, which is staff only.
- Payments that don't match, or arrive after the zone was taken, become "Needs attention" and aren't released to production.
- Only people in `AMP_ADMIN_EMAILS` can manage keys, websites and checkout addresses. Once the list exists, nobody else can open admin.

## Files
- `_lib/rules.js`, `pricing.js`, `ldp.js`: pure logic, tested. `calendar.js`: proof deadlines through 2027-12-26
- `_lib/service.js`: everything the API does. `api/[...path]/route.js`: the list of endpoints
- `_lib/adc.js`: live routes, zones and week availability. `census.js`: Census figures, needs `CENSUS_API_KEY` (already in Vercel)
- `_lib/store.js`: Supabase, or memory when no Supabase settings exist (local only)
- `_lib/defaults.js`: starting catalog and two demo partners, `growmail` and `sunrise`
- `_lib/google.js`: loads Google Maps once, for the map and the address suggestions
- `_components/`: `Builder` (main flow), `PlaceSearch` (address box with suggestions, used in the opening dialog and the panel), `Calendar`, `Unlock`, `MapView` (OpenStreetMap or Google), `Admin`, `Checkout`
- `amp.css`: every rule is scoped under `.amp`. Avoid Tailwind class names for custom classes; they clash
- Outside this folder: `components/BiChrome.js`, its wrappers in `app/layout.js`, the `leaflet` package, and
  `supabase/migrations/20261217120000_amp_order_builder.sql`

**`defaults.js` only fills an empty database.** Once anyone has opened /amp, changing it does nothing live. Edit live colors,
prices and minimums in `/amp/admin`. The 10,000 minimum is the exception, because code enforces it.

Sunrise colors for admin: Buttons `#155C8F`, Accent `#156324`, Route `#8FB3CC`, Selected route `#2E8B40`,
Discount Zone outline `#155C8F`, Discount Zone price `#156324`, corner radius 4.

## Testing
- Logic: from `dashboard/`, run `node --test app/amp/_tests/*.mjs`
- Screens: the dashboard needs a login, so copy `app/amp` into a small throwaway Next app with no Supabase settings. It then
  uses memory, with no login and no live data written. Map, route and zone lookups are still live.
- Useful areas: 34689 (two zones reach 10,729 homes), 48095 (too small alone, needs neighbors), 30309 (mixed order), 60614 (no zones)
- Spec's worked example must stay $3,803.70

## Not checked yet
- Signed-in use on the live site: builder, admin saves, database writes, Census with the live key
- Google Maps. Enter a browser key in `/amp/admin` > Platform > Google Maps, then Publish changes

## Not built yet
Adding a new reseller in admin, status updates (webhooks), refunds and cancellations through the API, a button to resolve
"Needs attention" orders, bot protection beyond rate limits, partner logins, real payment, partner balance, address list pulls, drawn map areas,
artwork, saved drafts, rollback, a saved copy of map data. Home counts come from ADC, not the address service.
Until `AMP_ADMIN_EMAILS` is set, every @growmail.com user can open admin.

## Starting a new session
> Read `~/Documents/GitHub/GrowMail-BI-Tool/dashboard/app/amp/README.md`, check `git status` and `git log`, then help me with: …
