# ADR-0021: Curated USDA seed (SR Legacy + Foundation) with a committed translation table

- Status: Accepted
- Date: 2026-12-06
- Task: T04
- Deciders: agent

## Context
DB-2 / ADR-0009 ask for ~2,000 common generic foods from USDA FoodData Central with natural German
names translated by the build agent, typical servings and an idempotent seed. FoodData Central has
no popularity ranking; descriptions are long and US-centric ("Beef, ground, 80% lean meat / 20%
fat, raw"); values are per 100 g, also for drinks.

## Decision
- `server/data/usda-translations.de.tsv` is the curated list: fdcId, German name, optional search
  keywords (synonyms, Austrian/regional names). 1,961 foods, chosen by category quotas from SR
  Legacy (shortest/plainest descriptions, no baby food, brands, regional or "with salt" variants)
  plus targeted staples (milk, potatoes, rice, pasta, chicken breast, …) and selected Foundation
  Foods (newer analyses: oat/almond/soy drinks, flours, mushrooms, steaks). German names are unique
  after folding.
- `server/scripts/import-usda.mjs` downloads the SR Legacy (2018-04) and Foundation (2025-12-18)
  JSON exports, maps nutrients to `NutrientSet` (kcal from 208, else Atwater 958/957, else kJ or
  4/4/9; salt = sodium × 2.5; 13 micros) and household portions to German servings ("1 Stück
  (mittel)", "1 Scheibe", "1 EL", "1 TL", "1 Tasse" last; ounces dropped) and writes
  `server/data/generic-foods.de.json` (committed, includes `name_en` for review).
- Drinks (USDA category Beverages, milk and plant drinks, juices, alcohol; not powders or
  concentrates) get `base_unit: 'ml'` and a "1 Glas (200 ml)" serving; per-100 g values are used as
  per-100 ml (density ≈ 1).
- The migration upserts the seed into the catalog (`owner` empty, `source` usda, `verified` true)
  keyed by `source_id` = fdcId, so re-running it (or a later data migration) is idempotent. The file
  is read from `$SUMLIFE_DATA_DIR` or `pb_hooks/../data` (`/pb/data` in the Docker image).

## Alternatives considered
- Selecting foods by an automatic score only — produced many exotic items (abiyuch, eppaw) and
  missed staples whose descriptions are long.
- Converting drinks with real densities — little gain (milk 1.03, juice 1.04) for extra data.
- Seeding allergens/diet flags from USDA categories — not reliable enough; left empty for generic
  foods (OFF products carry them).

## Consequences
Updating the seed = edit the TSV, run the script, add a migration that calls
`seedGenericFoods()` again. Some servings are US household measures ("1 Tasse"); 380 foods have no
portion data and are logged by grams. Translations should get an occasional human review
(`docs/human-verification.md`).
