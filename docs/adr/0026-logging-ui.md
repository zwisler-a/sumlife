# ADR-0026: Logging UI conventions (Heute view and add sheet)

- Status: Accepted; partly superseded by ADR-0070 (meal defaults and meal copy)
- Date: 2026-12-06
- Task: T07
- Deciders: agent

## Context
T07 builds the core logging UI on top of the local-first data layer (T03), food search/OFF
(T04) and the barcode scanner (T06). Several details were not fixed by the spec or the
architecture: how a log entry stores quick-adds, what "last quantity" means for re-logging,
which date/meal the add sheet logs to, how the day being viewed is addressed, how parallel tasks
(T08 custom foods, T11 label photo) plug into the unknown-barcode path, and how entries are edited
when the original food is not stored locally.

## Decision
- **Pure logic in `packages/shared/src/logging.ts`** (entry building, aggregation, recent and
  frequent foods, copy, date/time helpers), unit tested; the UI only wires it to Dexie.
- **Quick-add entries** (`input_method: quick_add`) have no food, `quantity 1`, `unit serving`,
  `grams 0` and the entered kcal/macros (kJ derived). They are not shown in Zuletzt/Häufig.
- **Zuletzt/Häufig** come from the latest 400 local entries: distinct foods by food id, else recipe
  id, else name. One tap copies the most recent entry (same quantity, unit, grams, nutrients and
  input method) into the selected date/meal at the current time; "Menge anpassen" opens the
  quantity screen. Häufig = logged at least twice, ordered by count.
- **Day addressing**: the Heute view keeps the shown day in `?datum=YYYY-MM-DD` (no param = today).
  The add sheet logs to `request.date`, else the day shown on the Heute view, else today; the meal
  defaults to `request.meal`, else a time-of-day guess (Frühstück until 10:30, Mittagessen
  11:00–14:30, Abendessen 17:00–21:30, else Snacks). The quantity screen can change meal and time.
- **Search**: local foods (own custom + cached) are ranked with `rankFoods()` instantly and shown
  first; server results follow without duplicates; Open Food Facts search is a button (it is
  slower and external). Logging a catalog food caches it with `repo('foods').cache()`.
- **Barcode**: local foods with that barcode win (works offline), then `/off/barcode/:code`.
  The scanned code stays visible on every following step. Unknown codes show "Etikett
  fotografieren", backed by a registry (`features/logging/extensions.ts`): T11 registers a
  `label-photo` flow, a `custom-food` flow wraps the T08 custom food form; photo wins. Since T08
  landed first, T07 registers the `custom-food` flow itself (`features/logging/customFoodFlow.tsx`):
  the T08 form opens inline in the add sheet, prefilled with the barcode, and after saving the
  sheet continues with the quantity screen. Inline instead of navigating to `/lebensmittel/neu`
  keeps the chosen day/meal and saves a round trip. Without any flow the button is disabled with a
  hint; quick-add is always offered.
- **Editing** uses the original food when it is local or fetchable (then cached); otherwise a food
  is derived from the entry (nutrients per 100 g from the logged amount, the logged piece/serving
  size as a serving), so editing works offline. Delete is a soft delete with a 5 s
  "Rückgängig" toast that clears `deleted` again.
- **Copy** (meal or day) creates new entries with `input_method: copy`, the same time of day on the
  target date and optionally another meal. Default target: today when copying from another day,
  otherwise tomorrow.
- **Unit switch** on the quantity screen resets the amount (1 for Stück/Portion, the current
  amount in g/ml for g/ml) so the preview never jumps to absurd values.

## Alternatives considered
- Store quick-adds as a custom food — clutters foods and search for one-off numbers.
- Keep the shown day in React state only — lost on reload and not linkable; the + button in the
  bottom nav could not know it.
- Import T08/T11 components directly — they are built in parallel and may not exist; a registry
  keeps T07 independent.
- Server-first search ordering — would make results jump when the server answers and does not
  work offline.

## Consequences
- T11 calls `registerUnknownBarcodeFlow({ kind: 'label-photo', … })` at module load (e.g. from a
  module imported by the router) to replace the custom food fallback; the add sheet continues with the quantity screen via `onCreated`.
- T11 fills the Foto/Text tabs in `features/logging/AddSheet.tsx` (still placeholders).
- T09/T12 can reuse `daySummary()`, `groupByMeal()` and `totalNutrients()` from `@sumlife/shared`.
- "Keine Zahlen" (NUT-8) and training/rest day targets (NUT-9) are not handled yet; the Heute view
  uses `targetForDate(targets, date)` with day type `all`.
