# ADR-0024: Snapshot recipes and saved meals; integrate with Heute through exported components

- Status: Accepted; partly superseded by ADR-0070 (saved meals per meal and saved from Rezepte)
  and ADR-0086 (recipes removed)
- Date: 2026-12-06
- Task: T08
- Deciders: agent

## Context
T08 adds custom foods (DB-3), recipes (DB-4) and saved meals (DB-5). It runs in the same wave as
T07, which owns the Heute view and the add sheet, so T08 cannot change those screens. The
architecture fixes the record shapes (`recipes.items` with `nutrients_per_100`,
`meal_templates.items` with `nutrients` per item) but not how recipes are logged, how saved meals
are created without Heute, or how T11 opens the custom food form with a label result.

## Decision
- **Snapshots, not live links.** A recipe ingredient copies the food's `nutrients_per_100` when
  added; a saved meal copies each diary entry (`quantity`, `unit`, `grams`, `nutrients`). Editing or
  deleting a food later does not change recipes or saved meals; deleting a recipe keeps the diary
  entries already logged from it. `recipes.nutrients_per_serving` is stored (unrounded) on every save.
- **Logging a recipe** writes one `log_entries` record: `unit: 'serving'`, `quantity` = portions,
  `grams` = total ingredient weight ÷ yield × portions, `nutrients` = per serving × portions
  (unrounded, rounding is display-only), `recipe` = recipe id, `input_method: 'recipe'`.
- **Logging a saved meal** writes one entry per item (`input_method: 'template'`, `food` = the
  item's `food_id`) into the template's meal for today, in one tap, with a 5 s undo toast.
- **Saving a meal** happens from Rezepte → Mahlzeiten ("Mahlzeit aus dem Tagebuch speichern"):
  pick date + meal, the dialog lists that meal's diary entries, name defaults to
  "<Mahlzeit> vom <Datum>". The same dialog is exported as `SaveMealTemplateButton({ date, meal })`
  from `features/recipes` for T07 to mount in the Heute meal sections.
- **Custom food form** lives at `/lebensmittel/neu` and `/lebensmittel/:id` (own foods only).
  Prefill API: `customFoodFormLocation({ label?: AiLabelResult, barcode?, returnTo? })` from
  `features/foods` returns `{ pathname, state }` for `navigate()`; after saving, the page navigates
  to `returnTo` with `{ createdFoodId }` in the location state. Barcodes are normalised with
  `normalizeBarcode()` (UPC → GTIN-13) so the T04 own-food barcode lookup finds them.
- **Ingredient search** shows the user's own foods from Dexie first (works offline and before the
  first push), then `/foods/search` results; offline it falls back to cached foods.

## Alternatives considered
- Recompute recipes from current food values — a corrected label would silently change past
  recipes and break the "log entries keep a nutrient snapshot" rule of the spec.
- Logging a recipe as one entry per ingredient — loses the recipe name in the diary and makes
  "1 Portion Lasagne" unreadable.
- Editing `TodayPage` from T08 — T07 owns it and rewrites it in the same wave; a parallel edit would
  conflict.

## Consequences
- The T08 e2e test checks the day totals from the local `log_entries` (the data Heute renders
  from) and on the server; once T07 is merged, a Heute UI assertion can be added to
  `e2e/recipes.spec.ts`.
- T07: mount `SaveMealTemplateButton` per meal section; in the add sheet, reuse
  `logMealTemplate()` / `logRecipePortion()` and `customFoodFormLocation({ barcode })` for unknown
  barcodes. T11: open the form with `customFoodFormLocation({ label, barcode })`.
