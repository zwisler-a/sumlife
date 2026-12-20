/// <reference path="../pb_data/types.d.ts" />
// Mealie recipes (ADR-0088): read-only proxy to the owner's Mealie (MEALIE_URL).
//   GET /api/sumlife/mealie/config                         → { enabled }
//   GET /api/sumlife/mealie/recipes?q=&page=&per_page=     → paged recipe list
//   GET /api/sumlife/mealie/recipes/{slug}?servings=       → recipe + per-serving nutrients
//   GET /api/sumlife/mealie/images/{id}?size=tiny|min|original → recipe image (proxied)
// All routes need a signed-in user and share a per-user rate limit; logic in lib/mealie.js.
// The browser cannot reach Mealie (internal network / Authelia), so images go through here.

routerAdd(
  'GET',
  '/api/sumlife/mealie/config',
  (e) => require(`${__hooks}/lib/mealie.js`).handleConfig(e),
  $apis.requireAuth('users'),
);

routerAdd(
  'GET',
  '/api/sumlife/mealie/recipes',
  (e) => require(`${__hooks}/lib/mealie.js`).handleList(e),
  $apis.requireAuth('users'),
);

routerAdd(
  'GET',
  '/api/sumlife/mealie/recipes/{slug}',
  (e) => require(`${__hooks}/lib/mealie.js`).handleDetail(e),
  $apis.requireAuth('users'),
);

routerAdd(
  'GET',
  '/api/sumlife/mealie/images/{id}',
  (e) => require(`${__hooks}/lib/mealie.js`).handleImage(e),
  $apis.requireAuth('users'),
);
