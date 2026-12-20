# ADR-0088: Recipes from Mealie (read-only), nutrients from Mealie or a cached AI estimate

- Status: Accepted
- Date: 2026-12-20
- Task: mealie
- Deciders: owner (recipes come from the own Mealie instance, never written from Sumlife),
  agent (API shape, servings and nutrient rules, cache, UI placement)

## Context
Sumlife's own recipes were removed (ADR-0086); the owner keeps recipes in Mealie (v3.33) and
wants to search them in Sumlife, pick one, choose portions and log it with nutrients. Mealie runs
next to Sumlife on the shared Docker network `proxy` (`http://mealie:9000`); its public URL is
behind Authelia, so neither the browser nor the server can use it, and recipe images must be
proxied. The owner's recipes have no nutrition data (`nutrition` all null), `recipeServings` and
`recipeYieldQuantity` are 0 and only `recipeYield` says "2 Portionen".

## Decision
- **Server-side, read-only proxy** (`server/pb_hooks/mealie.pb.js`, `lib/mealie.js`): env
  `MEALIE_URL` (unset → feature off and hidden), `MEALIE_API_TOKEN` (Bearer), optional
  `MEALIE_PUBLIC_URL` (https, for "In Mealie öffnen"; group slug from `MEALIE_GROUP_SLUG` or
  `GET /api/groups/self`), `MEALIE_RATE_LIMIT_PER_MINUTE` (per user, default 240, images count).
  Routes for signed-in users: `GET /api/sumlife/mealie/config` → `{ enabled }`,
  `GET /api/sumlife/mealie/recipes?q=&page=&per_page=` (≤ 50, query ≤ 100 chars, sorted by name),
  `GET /api/sumlife/mealie/recipes/{slug}?servings=`, `GET /api/sumlife/mealie/images/{id}?size=
  tiny|min|original`. Only `GET` requests go to Mealie (8 s timeout, images 10 s); Mealie errors
  become German messages (502 unreachable / token rejected, 404 not found) and never touch other
  routes. The image proxy builds the path itself from a UUID-checked recipe id and a fixed size
  list (`/api/media/recipes/{id}/images/{tiny-,min-,}original.webp`), accepts ≤ 2 MB, requires an
  image Content-Type that matches the sniffed bytes (webp/jpeg/png) and answers
  `Cache-Control: private, max-age=86400`, `nosniff`, `default-src 'none'`. The browser fetches
  images with the PocketBase auth header and shows them as blob URLs (an `<img src>` cannot send
  the header).
- **Servings:** `recipeServings`, else `recipeYieldQuantity`, else the first number in
  `recipeYield` ("2 Portionen" → 2, "1,5" / "½" understood), else 1. The user can override it
  ("Ergibt Portionen"); the source is returned (`mealie|yield|default|user`).
- **Nutrients:** Mealie's nutrition block (per serving, schema.org strings) is used when energy or
  macros are filled in: German/English numbers ("1.200", "12,5"), units ("350 kcal", "1465 kJ",
  "500 mg"), sodium in mg → salt × 2.5, sugar ≤ carbs, saturates ≤ fat, > 5000 kcal ignored.
  Otherwise the **AI estimates** the whole recipe from its ingredient list through the existing
  text-logging path (`lib/gemini.js` `runGemini('text')` with the new `aiDeps`, Gemini or Hermes,
  mocked with `AI_MOCK`/`GEMINI_MOCK`), the items are summed to a recipe total and divided by the
  servings. The estimate counts against the user's AI rate limit. Responses say
  `nutrition_source: mealie|estimate` and the UI shows "Nährwerte aus Mealie" or "geschätzt (KI)".
- **Estimate cache:** new server-only collection `mealie_estimates` (migration
  `1797500000_mealie_estimates.js`, every rule null, not synced, not exported) with a unique index
  on (Mealie recipe id, `updatedAt`). It stores the recipe **total**, so a different servings count
  needs no new estimate; editing the recipe in Mealie changes `updatedAt` and triggers one new
  estimate (older versions are deleted). Estimates made by the AI mock are not reused by a real
  provider. Failed estimates are not cached; the recipe then opens without nutrients, with the
  error and "Erneut versuchen", and cannot be logged.
- **Logging is local and offline-first:** the client builds the entry with `portionEntry`
  (`mealieRecipeEntry` in `packages/shared/src/mealie.ts`): name = recipe name, unit `serving`,
  quantity = portions, nutrients = per serving × portions (rounded), input method `recipe`, no
  food link. `log_entries` gets no new field: there is no generic source/reference field and the
  snapshot is enough for the diary (no link back to the recipe).
- **UI:** `/vorlagen` gets a third tab "Rezepte (Mealie)" (`?tab=rezepte`) only when configured
  (flag fetched once per app start, remembered in localStorage for offline starts): search, list
  with thumbnails, a dialog with image, ingredients, "Ergibt Portionen", "Gegessene Portionen"
  (default 1), date and time, total kcal and "Eintragen" (with undo). The add sheet keeps its five
  tabs (one row at phone width, ADR-0057); the Suche tab gets a button "Rezept aus Mealie
  eintragen" that opens the same list and form inside the sheet, logging to the sheet's day and
  time. Strings in `apps/web/src/i18n/de/mealie.ts`.
- **MCP (ADR-0087):** read tools `search_recipes`, `get_recipe` and write tool `log_recipe(slug,
  portions, servings?, date, time)` on the same server logic; listed only when Mealie is
  configured. `log_recipe` writes the same record as the app (ported `portionEntry`).

## Alternatives considered
- Browser talks to Mealie directly — impossible behind Authelia and on the internal network, and
  it would expose the Mealie token.
- Copy Mealie recipes into a Sumlife collection (sync) — brings back the removed recipe data model
  and a second source of truth; reading on demand is enough for a handful of recipes.
- Estimate per serving or key the cache by servings — the total is independent of the servings
  count, so caching the total avoids an AI call every time the user changes the number.
- Write the AI estimate back into Mealie's nutrition — the owner wants Sumlife read-only towards
  Mealie.
- A sixth "Rezept" tab in the add sheet — the tab row would no longer fit one row on phones.
- A `source`/`recipe_ref` field on `log_entries` — schema and sync change for a link nobody reads
  yet; the entry keeps the recipe name.

## Consequences
- Recipes need a connection to the server (and the server to Mealie); logged entries work offline
  like all others.
- AI estimates are approximations from ingredient text; they are labelled as such. Filling in
  nutrition in Mealie takes precedence automatically.
- The chat assistant has no recipe tools (gap; MCP agents have them).
- Changing the AI provider keeps real estimates; mock estimates are recomputed.
