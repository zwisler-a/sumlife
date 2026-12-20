# ADR-0089: The Rezepte page shows only Mealie recipes; Vorlagen live in the add sheet, own foods in Einstellungen

- Status: Accepted
- Date: 2026-12-20
- Task: rezepte-mealie-only
- Deciders: owner (the nav page shows only Mealie recipes, no saved things; Vorlagen stay usable
  from the add sheet; own foods move to Einstellungen), agent (where exactly in the add sheet,
  redirects, the hint without Mealie)
- Supersedes: the /vorlagen page of ADR-0086 and the „Rezepte (Mealie)“ tab placement of ADR-0088

## Context
After ADR-0086 and ADR-0088 the bottom nav item „Vorlagen“ (`/vorlagen`) had three tabs: saved
food sets (Vorlagen), own foods (Lebensmittel) and, with Mealie configured, „Rezepte (Mealie)“.
The owner wants that page to show only the recipes from Mealie. Vorlagen were logged and deleted
only on that page (`LogTemplateDialog`, ✕ button); the add sheet had no Vorlagen at all. Saving a
Vorlage happens on Heute (Auswählen → „Als Vorlage speichern“, `SaveTemplateDialog`).

## Decision
- **Nav item „Rezepte“ → `/rezepte`** (pot icon): heading „Rezepte“, the Mealie search/list and
  the recipe dialog (`features/mealie/RecipesPage.tsx`), no tabs. Without Mealie on the server the
  page says „Rezepte kommen aus Mealie“ and that the server admin has to set `MEALIE_URL` and
  `MEALIE_API_TOKEN`; the nav item stays. `useMealieStatus()` returns `undefined` until the server
  answered (unless a remembered „on“ exists), so the hint does not flash before the list.
- **Vorlagen in the add sheet's Zuletzt tab**, as a „Vorlagen“ section under „Schnell eintragen“
  (`features/templates/TemplatesSection.tsx`): one tap logs every food of the Vorlage at the
  sheet's date and time (same one-tap pattern as the recent foods; toast with „Rückgängig“), a
  pencil per Vorlage opens a sheet step „Vorlage bearbeiten“ (`EditTemplateForm.tsx`: contained
  foods, rename, „Vorlage löschen“ with „Rückgängig“ via `restoreTemplate`). Empty: the hint how to
  save one on Heute. Saving stays on Heute (`SaveTemplateDialog`, unchanged).
  - Not a sixth tab: ADR-0057 requires all input tabs on one row at phone width (390 px), and a
    sixth chip „Vorlagen“ does not fit (≈ 420 px needed). Zuletzt is the „eaten before“ tab, so the
    Vorlagen fit there without changing the tab row.
  - Not long-press: not discoverable and hard for keyboard/screen-reader users; the pencil button
    has an accessible name („Vorlage {name} bearbeiten“).
- **Own foods → Einstellungen → „Eigene Lebensmittel“** (`/einstellungen/lebensmittel`,
  `features/foods/OwnFoodsPage.tsx`): the same list with „Neues Lebensmittel“ and edit links;
  `/lebensmittel/neu` and `/lebensmittel/:id` stay and return there by default.
- **Old URLs** (bookmarks, notification links): `/vorlagen` and `/vorlagen?tab=vorlagen|rezepte` →
  `/rezepte`; `/vorlagen?tab=lebensmittel` and `/rezepte?tab=lebensmittel` →
  `/einstellungen/lebensmittel`; any other `/rezepte?tab=…` and the removed deep links
  `/rezepte/neu`, `/rezepte/import`, `/rezepte/<id>` → `/rezepte`. Document titles: „Rezepte“,
  „Eigene Lebensmittel“ (the „Vorlagen“ title is gone).
- The data model (`meal_templates`, `foods`) and the MCP tools are unchanged.

## Alternatives considered
- A sixth add-sheet tab „Vorlagen“ — breaks the one-row rule of ADR-0057 (see above).
- A button under Zuletzt opening a separate Vorlagen step (like „Rezept aus Mealie eintragen“) —
  one more tap for every log; the list is short, so it is shown directly.
- Keeping a Vorlagen management page in Einstellungen — the owner wants Vorlagen in the add sheet
  only; rename/delete fit into the sheet.

## Consequences
- Logging a Vorlage takes the sheet's date/time (the time field above the tabs; the date is the
  day shown on Heute) instead of a separate date/time dialog.
- Vorlagen are only reachable through the + button; the nav has no saved things any more.
- Tests: `apps/web/src/features/templates/templatesSheet.test.tsx` (log with undo, rename, delete
  with undo, empty hint), template actions in `templates.test.tsx`, Rezepte page incl. the
  not-configured hint in `features/mealie/mealie.test.tsx`, redirects and the Einstellungen link
  in `app/app.test.tsx`; e2e `templates.spec.ts`, `mealie.spec.ts` (incl. „Rezepte without
  Mealie“), nav/route lists in `smoke`, `full-a11y`, `full-offline`, `full-journey`.
