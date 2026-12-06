// Food catalog helpers (T04): FTS5 index, generic-food seed, search query, record mapping.
// Load inside handlers/migrations with: const foods = require(`${__hooks}/lib/foods.js`);

/** Max candidates fetched from the FTS index before re-ranking in JS. */
const CANDIDATES = 400;

/**
 * FTS5 trigram index over the normalised `foods.search_text`. Maintained by SQLite triggers so it
 * stays correct for every write path (API, hooks, migrations, admin UI) — see ADR
 * pending-T04-food-search.
 */
const FTS_DDL = [
  "CREATE VIRTUAL TABLE IF NOT EXISTS foods_fts USING fts5(food_id UNINDEXED, text, tokenize = 'trigram')",
  `CREATE TRIGGER IF NOT EXISTS foods_fts_insert AFTER INSERT ON foods BEGIN
     INSERT INTO foods_fts (food_id, text) VALUES (NEW.id, NEW.search_text || ' ' || lower(NEW.name_de));
   END`,
  `CREATE TRIGGER IF NOT EXISTS foods_fts_update AFTER UPDATE OF name_de, search_text ON foods BEGIN
     DELETE FROM foods_fts WHERE food_id = OLD.id;
     INSERT INTO foods_fts (food_id, text) VALUES (NEW.id, NEW.search_text || ' ' || lower(NEW.name_de));
   END`,
  `CREATE TRIGGER IF NOT EXISTS foods_fts_delete AFTER DELETE ON foods BEGIN
     DELETE FROM foods_fts WHERE food_id = OLD.id;
   END`,
];

function createFts(app) {
  for (const sql of FTS_DDL) app.db().newQuery(sql).execute();
  rebuildFts(app);
}

function rebuildFts(app) {
  app.db().newQuery('DELETE FROM foods_fts').execute();
  app
    .db()
    .newQuery(
      "INSERT INTO foods_fts (food_id, text) SELECT id, search_text || ' ' || lower(name_de) FROM foods",
    )
    .execute();
}

function dropFts(app) {
  for (const name of ['foods_fts_insert', 'foods_fts_update', 'foods_fts_delete']) {
    app.db().newQuery(`DROP TRIGGER IF EXISTS ${name}`).execute();
  }
  app.db().newQuery('DROP TABLE IF EXISTS foods_fts').execute();
}

/** foods.search_text holds at most 2000 characters; cut at a token boundary. */
function limitSearchText(text) {
  if (text.length <= 2000) return text;
  return text.slice(0, 2001).replace(/ \S*$/, '');
}

/** Directory with seed data: $SUMLIFE_DATA_DIR or server/data next to pb_hooks (/pb/data in Docker). */
function dataDir() {
  return $os.getenv('SUMLIFE_DATA_DIR') || __hooks + '/../data';
}

/**
 * Upserts the generic foods of server/data/generic-foods.de.json into the global catalog
 * (owner empty, source "usda"), keyed by source_id. Idempotent; returns counts.
 */
function seedGenericFoods(app, file) {
  const search = require(`${__hooks}/lib/search.js`);
  const path = file || dataDir() + '/generic-foods.de.json';
  const data = JSON.parse(toString($os.readFile(path)));
  const collection = app.findCollectionByNameOrId('foods');

  const existing = {};
  const rows = arrayOf(new DynamicModel({ id: '', source_id: '' }));
  app
    .db()
    .newQuery("SELECT id, source_id FROM foods WHERE source = 'usda' AND owner = ''")
    .all(rows);
  for (const row of rows) existing[row.source_id] = row.id;

  let created = 0;
  let updated = 0;
  const now = Date.now();
  for (const food of data.foods) {
    const id = existing[food.source_id];
    const record = id ? app.findRecordById('foods', id) : new Record(collection);
    record.set('owner', '');
    record.set('modified_at', now);
    record.set('deleted', false);
    record.set('source', 'usda');
    record.set('source_id', food.source_id);
    record.set('barcode', '');
    record.set('name_de', food.name_de);
    record.set('brand', '');
    record.set('base_unit', food.base_unit);
    record.set('nutrients_per_100', food.nutrients_per_100);
    record.set('servings', food.servings || []);
    record.set('allergens', food.allergens || []);
    record.set('diet_flags', food.diet_flags || []);
    record.set('image_url', '');
    record.set('verified', true);
    record.set(
      'search_text',
      limitSearchText(search.buildSearchText(food.name_de, '', food.keywords || '')),
    );
    app.save(record);
    if (id) updated++;
    else created++;
  }
  return { created: created, updated: updated, total: data.foods.length };
}

/** Removes the seeded generic foods (migration down). */
function unseedGenericFoods(app) {
  app.db().newQuery("DELETE FROM foods WHERE source = 'usda' AND owner = ''").execute();
}

/** Food ids the user logged most recently (newest first). */
function recentFoodIds(app, userId, limit) {
  const rows = arrayOf(new DynamicModel({ food: '' }));
  app
    .db()
    .newQuery(
      `SELECT food FROM log_entries
       WHERE owner = {:uid} AND deleted = FALSE AND food != ''
       GROUP BY food ORDER BY MAX(logged_at) DESC LIMIT {:limit}`,
    )
    .bind({ uid: userId, limit: limit || 200 })
    .all(rows);
  const out = {};
  for (const row of rows) out[row.food] = true;
  return out;
}

/** Candidate foods visible to the user (catalog + own custom, not deleted) for a query. */
function candidates(app, userId, variants) {
  const search = require(`${__hooks}/lib/search.js`);
  const rows = arrayOf(new DynamicModel({ id: '', name_de: '', search_text: '', owner: '' }));
  const grams = search.queryTrigrams(variants);
  if (grams.length > 0) {
    // trigrams contain only [a-z0-9 ], so quoting them is safe
    const match = grams.map((g) => `"${g}"`).join(' OR ');
    app
      .db()
      .newQuery(
        `SELECT f.id, f.name_de, f.search_text, f.owner
         FROM foods_fts JOIN foods f ON f.id = foods_fts.food_id
         WHERE foods_fts MATCH {:match} AND f.deleted = FALSE AND (f.owner = '' OR f.owner = {:uid})
         ORDER BY bm25(foods_fts) LIMIT ${CANDIDATES}`,
      )
      .bind({ match: match, uid: userId })
      .all(rows);
    return rows;
  }
  // only 1–2 character tokens: prefix match on the search text
  const clauses = [];
  const params = { uid: userId };
  variants.forEach((variant, i) => {
    params['p' + i] = '% ' + variant + '%';
    clauses.push(`(' ' || f.search_text) LIKE {:p${i}}`);
  });
  app
    .db()
    .newQuery(
      `SELECT f.id, f.name_de, f.search_text, f.owner FROM foods f
       WHERE (${clauses.join(' OR ')}) AND f.deleted = FALSE AND (f.owner = '' OR f.owner = {:uid})
       LIMIT ${CANDIDATES}`,
    )
    .bind(params)
    .all(rows);
  return rows;
}

/**
 * Ranked search: own custom foods → recently used → catalog, each boosted on top of the text
 * relevance (packages/shared/src/search.ts mirrors the scoring). Returns food records.
 */
function searchFoods(app, userId, query, limit) {
  const search = require(`${__hooks}/lib/search.js`);
  const variants = search.queryVariants(query);
  if (variants.length === 0) return [];
  const rows = candidates(app, userId, variants);
  if (rows.length === 0) return [];
  const recent = recentFoodIds(app, userId, 200);
  const scored = [];
  for (const row of rows) {
    const rel = search.relevance(variants, row.name_de, row.search_text);
    if (rel < search.MIN_RELEVANCE) continue;
    scored.push({
      id: row.id,
      name: row.name_de,
      score: search.rankScore(rel, row.owner === userId, !!recent[row.id]),
    });
  }
  scored.sort((a, b) => b.score - a.score || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const top = scored.slice(0, limit);
  if (top.length === 0) return [];
  const records = app.findRecordsByIds(
    'foods',
    top.map((s) => s.id),
  );
  const byId = {};
  for (const r of records) byId[r.id] = r;
  return top.map((s) => byId[s.id]).filter((r) => !!r);
}

module.exports = {
  limitSearchText,
  createFts,
  rebuildFts,
  dropFts,
  dataDir,
  seedGenericFoods,
  unseedGenericFoods,
  recentFoodIds,
  searchFoods,
};
