/// <reference path="../pb_data/types.d.ts" />
// T04: food search (GET /api/sumlife/foods/search) and search_text maintenance for `foods`.
// The FTS5 index (foods_fts) itself is kept in sync by SQLite triggers (migration 1796600000).

// Every food (catalog, OFF cache, custom foods created by clients) gets a normalised search text:
// name + brand in both umlaut spellings plus any keywords already present.
onRecordCreate((e) => {
  const search = require(`${__hooks}/lib/search.js`);
  const foods = require(`${__hooks}/lib/foods.js`);
  const text = search.buildSearchText(
    e.record.getString('name_de'),
    e.record.getString('brand'),
    e.record.getString('search_text'),
  );
  e.record.set('search_text', foods.limitSearchText(text));
  e.next();
}, 'foods');

onRecordUpdate((e) => {
  const search = require(`${__hooks}/lib/search.js`);
  const original = e.record.original();
  const name = e.record.getString('name_de');
  const brand = e.record.getString('brand');
  const text = e.record.getString('search_text');
  const renamed = name !== original.getString('name_de') || brand !== original.getString('brand');
  const textChanged = text !== original.getString('search_text');
  // after a rename without new keywords, drop the old tokens instead of accumulating them
  const extra = renamed && !textChanged ? '' : text;
  const foods = require(`${__hooks}/lib/foods.js`);
  e.record.set('search_text', foods.limitSearchText(search.buildSearchText(name, brand, extra)));
  e.next();
}, 'foods');

// GET /api/sumlife/foods/search?q=apfel&limit=20 → Food[] ranked own custom → recently used →
// catalog (docs/architecture.md → "Custom routes").
routerAdd(
  'GET',
  '/api/sumlife/foods/search',
  (e) => {
    const foods = require(`${__hooks}/lib/foods.js`);
    const query = e.request.url.query();
    const q = String(query.get('q') || '')
      .trim()
      .slice(0, 100);
    if (!q) throw new BadRequestError('Bitte gib einen Suchbegriff ein.');
    let limit = 20;
    const rawLimit = query.get('limit');
    if (rawLimit) {
      limit = Number(rawLimit);
      if (!isFinite(limit) || limit < 1 || Math.floor(limit) !== limit) {
        throw new BadRequestError('Ungültiger Wert für limit.');
      }
      limit = Math.min(limit, 100);
    }
    // Server-Timing exposes the search time without network/client overhead; the e2e p95
    // budget (LOG-1) is measured on it (ADR-0058).
    const started = Date.now();
    const result = foods.searchFoods($app, e.auth.id, q, limit);
    e.response.header().set('Server-Timing', 'search;dur=' + (Date.now() - started));
    return e.json(200, result);
  },
  $apis.requireAuth(),
);
