/// <reference path="../pb_data/types.d.ts" />
// Old clients after the recipes removal (ADR-0086). A PWA that has not loaded the new version yet
// still syncs `recipes`, but the collection is gone, so PocketBase would answer 404 and the client
// would show a sync error on every run. These routes (more specific than PocketBase's
// /api/collections/{collection}/records) answer the sync calls of such a client instead:
// - list: always empty, so its pull completes;
// - create/update: accepted and discarded (nothing is stored), so its push completes.
// The client drops its local recipes table on the next update (Dexie schema v3).
// Logic in lib/legacyRecipes.js.

routerAdd(
  'GET',
  '/api/collections/recipes/records',
  (e) => {
    const legacy = require(`${__hooks}/lib/legacyRecipes.js`);
    return e.json(200, legacy.emptyPage(e.request.url.query().get('perPage')));
  },
  $apis.requireAuth('users'),
);

routerAdd(
  'POST',
  '/api/collections/recipes/records',
  (e) => {
    const legacy = require(`${__hooks}/lib/legacyRecipes.js`);
    return e.json(200, legacy.discardedRecord(e.requestInfo().body, '', e.auth.id, new Date()));
  },
  $apis.requireAuth('users'),
);

routerAdd(
  'PATCH',
  '/api/collections/recipes/records/{id}',
  (e) => {
    const legacy = require(`${__hooks}/lib/legacyRecipes.js`);
    const id = e.request.pathValue('id');
    return e.json(200, legacy.discardedRecord(e.requestInfo().body, id, e.auth.id, new Date()));
  },
  $apis.requireAuth('users'),
);
