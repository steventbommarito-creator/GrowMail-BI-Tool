# AMP order builder (prototype)

Lives at `tools.growmail.com/amp`. Built from `BUILD_SPEC.md` (2026-12-16). Everything is in this folder except:

- `components/BiChrome.js` and three wrappers in `app/layout.js`, which keep the BI nav, chat and cursor extras off /amp
- the `leaflet` package
- `supabase/migrations/20261217120000_amp_order_builder.sql`, which creates the separate `amp` schema

## Setup
1. Run the migration.
2. In Supabase, add `amp` under Project Settings > Data API > Exposed schemas.
3. Deploy. The first visit fills in the sample catalog and two demo partners.
4. Optional: enter a Google Maps browser key in /amp/admin > Platform.

## Where things are
- `_lib/pricing.js`, `ldp.js`, `rules.js`: pure logic, covered by `_tests/` (`node --test app/amp/_tests/*.mjs`)
- `_lib/adc.js`: live route, ATZ and LDP week lookups
- `_lib/census.js`: Census figures per route. Needs `CENSUS_API_KEY` (free) in Vercel
- `_lib/service.js`: cards, quotes, handoff, admin saves
- `_lib/store.js`: Supabase, or memory when no Supabase settings exist (local tests only)
- `_lib/defaults.js`: starting catalog. Every rate is a made-up placeholder

## Not built yet
Embed script, partner API and webhooks, partner logins, customer payment, partner balance, address list pulls,
drawn map areas, artwork, saved drafts, rollback, the saved copy of map data. Counts come from ADC, not the address service.
All @growmail.com users can open admin. Don't make /amp public without adding roles, server-side database access and rate limits.
