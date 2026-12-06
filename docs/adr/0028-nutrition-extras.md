# ADR-0028: Nutrition extras — water goal, diet preferences, "Keine Zahlen" and quality rules

- Status: Accepted; partly superseded by ADR-0070 (water goal)
- Date: 2026-12-06
- Task: T12
- Deciders: agent

## Context
T12 adds water tracking (LOG-11), micronutrients (NUT-6), allergen/diet flags (NUT-7) and a
"Keine Zahlen" mode (NUT-8). The architecture has `water_entries` and `profiles.no_numbers`, but
no place for a daily water goal or for the user's diet preferences, and onboarding already stores
`show_calories` ("Kalorien anzeigen", hint: "Aus: Fokus auf Lebensmittelqualität statt Zahlen").
Foods carry `allergens`/`diet_flags` from Open Food Facts; the USDA seed has none.

## Decision
- **Contract change (additive):** migration `1796700000_t12_nutrition_extras.js` adds
  `profiles.water_goal_ml` (number, 0 = default 2000 ml) and `profiles.diet_prefs` (json string[]:
  diet preference keys `vegan`, `vegetarisch`, `glutenfrei`, `laktosefrei` and/or the 14 EU
  allergen keys used by `lib/off.js`). zod defaults keep older records valid.
- **One switch for numbers:** `useNumbersVisible()` (`features/numbers`) is false when
  `no_numbers` is true **or** `show_calories` is false. The settings toggle writes both
  (`no_numbers: v, show_calories: !v`) so the two fields never disagree. Without a local profile
  numbers are shown. It hides kcal/macro numbers on:
  - Heute: summary, meal totals, entries, micros details;
  - Fortschritt: avg kcal, chart, macro split, focus, kcal of top foods, weekly micros;
  - logging: quantity screen preview, search results, Zuletzt/Häufig;
  - Rezepte: kcal per serving in the recipe list (servings stay), meal template totals (meal and
    item count stay), kcal per 100 of own foods, the log-recipe preview, the recipe nutrient
    summary (editor), kcal per 100 in the ingredient picker, and entry/total kcal in the
    "save meal" dialog.
  Data-entry screens where the user types kcal on purpose (quick-add, custom food form, targets)
  stay unchanged. Water (ml) and weight (kg) stay visible.
- **Profile hook outside T12's owned paths:** `features/profile` (`useProfile()`,
  `useUpdateProfile()`, `NutritionSettingsPage`) is new in T12 because no task owned a local
  profile hook yet. A later task that owns profile/settings should reuse it instead of adding a
  second `useProfile`; the integrator should check for duplicates when merging.
- **Quality feedback** (`packages/shared/src/quality.ts`) replaces the numbers: five rules with
  levels good/ok/improve — vegetables/fruit portions (entry name keyword list, with exclusions
  such as "saft", "kuchen"), protein vs. target (or ≥ 18 % energy without target), fibre vs.
  target (30 g default), sugar ≤ 50 g, salt ≤ 6 g (OK band up to 1.5× / 1.33×). Weeks use daily
  averages over logged days.
- **Flag conflicts are only reported when proven:** a diet preference conflicts when the food lists
  an excluded allergen (vegan: milk, eggs, fish, crustaceans, molluscs; vegetarian: fish,
  crustaceans, molluscs; glutenfrei: gluten; laktosefrei: milk) and no flag proves it fits
  (e.g. `laktosefrei` milk). Avoided allergens conflict when listed. Unknown data (USDA foods,
  `null`) is never a conflict. Shown as a badge in search results and an `role="alert"` warning
  on the quantity screen.
- **Micronutrient reference values:** fibre minimum = target `fibre_g` (default 30 g), upper
  limits sugar 50 g (WHO), saturates 20 g, salt 6 g (DGE). Vitamins/minerals are listed with
  amounts only (no reference values), parsed from the `micros` key suffix (`_mg`, `_ug`, `_g`).

## Alternatives considered
- Separate `settings` collection for water goal/preferences — more sync surface for two fields.
- Treat `show_calories` and `no_numbers` as different modes (e.g. hide only kcal) — the spec has a
  single "Keine Zahlen" mode and the onboarding hint describes exactly that.
- Inferring vegan/vegetarian for USDA foods from names — unreliable; better no warning than a
  wrong one.
- Food categories for the vegetable rule — foods have no category field; a keyword list is simple
  and explainable.

## Consequences
- Warnings work for OFF and user foods with flags; generic USDA foods show no flags.
- The vegetable rule depends on German names and may miss or misclassify dishes; thresholds live
  in `QUALITY_RULES` for tuning.
- New features that render kcal/macros must call `useNumbersVisible()`.
