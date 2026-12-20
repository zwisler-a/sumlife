# ADR-0086: Remove recipes; Vorlagen and own foods get their own page

- Status: Accepted
- Date: 2026-12-20
- Task: POST-BUILD
- Deciders: owner (recipes live in Mealie, not in Sumlife), agent (scope, data migration, old
  clients)

## Context
The owner keeps recipes in Mealie and does not use them in Sumlife. Recipes touched many parts:
the Rezepte page with editor and "Portion eintragen", recipe import from a URL (DB-6, a
server-side page fetch with SSRF protection, ADR-0040, the reason the image ships curl), the
assistant's recipe tools, sync/export/account deletion, and the `log_entries.recipe` relation.
The Rezepte page also hosted the Vorlagen and own-food lists as tabs, and both stay in use.

## Decision
Sumlife's own recipes go; everything else stays. Recipes are to be read from Mealie instead
(follow-up ADR).
- **Removed:** the `recipes` collection and the `log_entries.recipe` relation, the Rezepte
  page, the recipe editor, logging a recipe portion, the import from a URL (route
  `/api/sumlife/import/recipe-url`, `lib/recipeImport.js`, shared `recipeImport.ts`,
  `RECIPE_IMPORT_ALLOW_PRIVATE`, curl in the runtime image), the assistant's `list_recipes`,
  `propose_recipe` and `propose_recipe_portion` tools, the recipe prompt lines, the `rezepte` part
  of the chat snapshot and the `recipe`/`recipe_portion` proposals in the Hermes JSON protocol.
  Shared helpers only recipes used go too (recipe schemas, ingredient-based per-serving maths,
  combined ingredient flags, `FoodPicker`). The generic "log N servings of a dish with
  per-serving nutrients" step stays as `portionEntry` in `packages/shared/src/templates.ts`
  (no collection behind it), for the Mealie follow-up.
- **Kept:** Vorlagen (`meal_templates`, "Als Vorlage speichern" on Heute, logging a Vorlage) and
  own foods. They move to a page **Vorlagen** (`/vorlagen`, tabs Vorlagen | Lebensmittel); the
  bottom nav item "Rezepte" becomes "Vorlagen". Old `/rezepte…` URLs redirect there
  (`?tab=lebensmittel` is kept). The redirect beats a 404 because the Vorlagen and Lebensmittel
  lists used to live at `/rezepte?tab=…`.
- **Logged entries stay valid and keep their stored nutrients.** Entries made from a recipe keep
  name, amount (unit `serving`) and nutrient snapshot; only the link to the recipe goes. The
  input method `recipe` stays a valid value (and keeps its "Rezept" label on Heute) for those old
  entries and is `portionEntry`'s default for recipe portions from Mealie later.
- **Data:** migration `1797300000_remove_recipes.js` removes every relation field that points at
  `recipes` and then deletes the collection (idempotent; no down migration — the data cannot come
  back, restore a backup if needed). Dexie schema v3 drops the local `recipes` table, strips the
  stale `recipe` property from local entries (dirty state kept) and removes the recipes sync
  cursors.
- **Old clients:** a PWA that has not updated yet still syncs `recipes`. `legacy_recipes.pb.js`
  registers routes that are more specific than PocketBase's collection routes and answer such a
  client: the list is always empty, creates/updates are echoed as saved and discarded. So its
  sync finishes without errors until the new version loads. PocketBase ignores the unknown
  `recipe` field when an old client pushes an entry; stored recipe proposals in an open chat and
  recipe proposals from an older server are dropped on load/parse.

## Alternatives considered
- Hide the UI only and keep the data model: leaves dead sync, export, migration and SSRF code
  behind for a feature nobody uses.
- Let old clients hit the 404: their sync status would show an error on every run until the
  service worker update lands.
- Send `/rezepte` to Heute or a 404: bookmarks to the old Vorlagen/Lebensmittel tabs would lose
  their target.

## Consequences
- Existing recipes are deleted by the upgrade (back up first, docs/operations.md); diary
  entries are not affected.
- Spec DB-4 and DB-6 are retired; recipes are a non-goal.
- The runtime image no longer needs curl.
- `legacy_recipes.pb.js` can be deleted once no client older than this change is expected.
- Supersedes ADR-0040 and the recipe parts of ADR-0024 and ADR-0037.
