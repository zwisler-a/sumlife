# ADR-NNNN: Open Food Facts access, mapping and recorded fixtures

- Status: Accepted
- Date: 2026-12-06
- Task: T04
- Deciders: agent

## Context
DB-1 needs barcode lookup and German text search against Open Food Facts (OFF), cached in the
catalog, with network-free tests. In December 2026 the legacy text search
(`/cgi/search.pl`) answers with "Page accessible to users with an Open Food Facts account"; the v2
product API still works anonymously. The architecture does not define how OFF tags map to the
`allergens`/`diet_flags` vocabulary.

## Decision
- Barcode: `GET https://world.openfoodfacts.org/api/v2/product/<code>.json?lc=de&fields=…` with
  User-Agent `Sumlife/0.1 (private self-hosted)`, 10 s timeout. `status != 1` or HTTP 404 → our 404
  "Produkt nicht gefunden."; network errors / other statuses → 503 "Open Food Facts ist gerade nicht
  erreichbar.". Products without a name or energy value are treated as not found.
- Text search: search-a-licious `https://search.openfoodfacts.org/search?q=…&langs=de` (anonymous),
  up to 20 mapped products; existing catalog entries are reused, new ones cached.
- Lookup order for a barcode: the user's own custom food with that barcode → cached catalog food →
  OFF. Header `X-Sumlife-Cache: hit|miss`.
- Mapping: name `product_name_de` → `product_name` → generic names (all-lowercase names
  capitalised); first brand without `xx:` prefix; `base_unit` ml for `nutrition_data_per=100ml`,
  ml quantity unit or "1l"/"500 ml" quantities; `nutriments.*_100g` → NutrientSet (missing kcal/kJ
  derived from each other, salt from sodium × 2.5, micros converted from grams); servings
  "1 Portion (30 g)" from `serving_quantity` and "1 Packung (400 g)" from `product_quantity`;
  `allergens_tags` → the 14 EU allergens in German keys (`milch`, `eier`, `gluten`,
  `schalenfruechte`, `erdnuesse`, `soja`, `fisch`, `krebstiere`, `sellerie`, `senf`, `sesam`,
  `sulfite`, `lupinen`, `weichtiere`); `labels_tags` → `vegan`, `vegetarisch`, `glutenfrei`,
  `laktosefrei`, `bio`. OFF products are cached with `verified: false`.
- `OFF_MOCK=1` serves recorded responses from `server/pb_hooks/fixtures/off/`
  (`product-<code>.json`, `search-<folded-query>.json`; missing fixture = unknown product / no
  hits). The e2e PocketBase and `pnpm docker:test` set it. Fixtures are re-recorded with
  `server/scripts/import-off-fixtures.mjs`.

## Alternatives considered
- Legacy `/cgi/search.pl` — needs an account now.
- v2 `/api/v2/search` with category filters — no free-text search.
- Mocking OFF with hand-written JSON — drifts from the real API; recorded responses keep the
  mapping honest.

## Consequences
Search results depend on search-a-licious, which returns fewer fields (no labels). Concurrent first
lookups of the same barcode can create duplicate catalog entries (no unique index on `barcode`,
because custom foods may share a barcode); acceptable for a household app.
