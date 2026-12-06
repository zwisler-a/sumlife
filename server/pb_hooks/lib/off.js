// Open Food Facts client + mapping to the `foods` collection (T04, DB-1).
// Load inside handlers with: const off = require(`${__hooks}/lib/off.js`);
//
// - Product lookup: v2 product API (https://world.openfoodfacts.org/api/v2/product/<code>).
// - Text search: search-a-licious (https://search.openfoodfacts.org/search); the legacy
//   /cgi/search.pl endpoint requires an account (ADR pending-T04-open-food-facts).
// - OFF_MOCK=1 serves recorded responses from pb_hooks/fixtures/off/ (no network), used by e2e
//   and docker:test. Fixtures are recorded with server/scripts/import-off-fixtures.mjs.

const USER_AGENT = 'Sumlife/0.1 (private self-hosted)';
const PRODUCT_URL = 'https://world.openfoodfacts.org/api/v2/product/';
const SEARCH_URL = 'https://search.openfoodfacts.org/search';
const TIMEOUT_S = 10;

/** Fields requested from OFF (keeps responses and fixtures small). */
const FIELDS = [
  'code',
  'product_name',
  'product_name_de',
  'generic_name',
  'generic_name_de',
  'brands',
  'quantity',
  'product_quantity',
  'product_quantity_unit',
  'serving_size',
  'serving_quantity',
  'nutrition_data_per',
  'nutriments',
  'allergens_tags',
  'labels_tags',
  'image_front_url',
  'image_front_small_url',
].join(',');

/** OFF allergen tags → German allergen keys (the 14 EU allergens). */
const ALLERGENS = {
  'en:gluten': 'gluten',
  'en:crustaceans': 'krebstiere',
  'en:eggs': 'eier',
  'en:fish': 'fisch',
  'en:peanuts': 'erdnuesse',
  'en:soybeans': 'soja',
  'en:milk': 'milch',
  'en:nuts': 'schalenfruechte',
  'en:celery': 'sellerie',
  'en:mustard': 'senf',
  'en:sesame-seeds': 'sesam',
  'en:sulphur-dioxide-and-sulphites': 'sulfite',
  'en:lupin': 'lupinen',
  'en:molluscs': 'weichtiere',
};

/** OFF label tags → diet flags (NUT-7 vocabulary). */
const LABELS = {
  'en:vegan': 'vegan',
  'en:vegetarian': 'vegetarisch',
  'en:gluten-free': 'glutenfrei',
  'en:no-gluten': 'glutenfrei',
  'en:lactose-free': 'laktosefrei',
  'en:no-lactose': 'laktosefrei',
  'en:no-milk': 'laktosefrei',
  'en:organic': 'bio',
  'en:eu-organic': 'bio',
  'en:de-bio-siegel': 'bio',
};

/** Micronutrients kept from nutriments (OFF stores *_100g values in grams). */
const MICROS = [
  ['vitamin-c_100g', 'vitamin_c_mg', 1000],
  ['vitamin-d_100g', 'vitamin_d_ug', 1000000],
  ['vitamin-b12_100g', 'vitamin_b12_ug', 1000000],
  ['calcium_100g', 'calcium_mg', 1000],
  ['iron_100g', 'iron_mg', 1000],
  ['magnesium_100g', 'magnesium_mg', 1000],
  ['potassium_100g', 'potassium_mg', 1000],
  ['zinc_100g', 'zinc_mg', 1000],
];

function mockEnabled() {
  return $os.getenv('OFF_MOCK') === '1';
}

function fixturesDir() {
  return __hooks + '/fixtures/off';
}

function num(value) {
  const n = typeof value === 'string' ? Number(value.replace(',', '.')) : Number(value);
  return isFinite(n) && n >= 0 ? n : undefined;
}

function round(value, digits) {
  const f = Math.pow(10, digits);
  return Math.round(value * f) / f;
}

function cleanTag(value) {
  return String(value || '')
    .replace(/^[a-z]{2}:/, '')
    .trim();
}

/** First brand ("Ritter Sport, Alfred Ritter" or ["xx:dennree"]) → "Ritter Sport" / "dennree". */
function firstBrand(brands) {
  const list = Array.isArray(brands) ? brands : String(brands || '').split(',');
  for (const b of list) {
    const clean = cleanTag(b);
    if (clean) return clean.slice(0, 200);
  }
  return '';
}

function productName(p) {
  const candidates = [p.product_name_de, p.product_name, p.generic_name_de, p.generic_name];
  for (const c of candidates) {
    const s = String(c || '')
      .replace(/\s+/g, ' ')
      .trim();
    // some OFF entries are all lowercase ("haferdrink")
    if (s) return (s === s.toLowerCase() ? s[0].toUpperCase() + s.slice(1) : s).slice(0, 300);
  }
  return '';
}

/** Liquids (quantity in ml/cl/l or per-100ml nutrition) use ml as base unit. */
function baseUnit(p) {
  if (p.nutrition_data_per === '100ml') return 'ml';
  if (String(p.product_quantity_unit || '').toLowerCase() === 'ml') return 'ml';
  if (/\d\s*(ml|cl|l)\b/i.test(String(p.quantity || ''))) return 'ml';
  return 'g';
}

/** nutriments (per 100 g/ml) → NutrientSet; undefined when there is no energy value at all. */
function mapNutrients(nutriments) {
  const n = nutriments || {};
  let kcal = num(n['energy-kcal_100g']);
  let kj = num(n['energy-kj_100g']);
  if (kj === undefined && n.energy_unit !== 'kcal') kj = num(n.energy_100g);
  if (kcal === undefined && kj === undefined) return undefined;
  if (kcal === undefined) kcal = kj / 4.184;
  if (kj === undefined) kj = kcal * 4.184;
  let salt = num(n.salt_100g);
  if (salt === undefined) {
    const sodium = num(n.sodium_100g);
    salt = sodium === undefined ? 0 : sodium * 2.5;
  }
  const result = {
    kcal: round(kcal, 1),
    kj: round(kj, 1),
    protein_g: round(num(n.proteins_100g) || 0, 2),
    carbs_g: round(num(n.carbohydrates_100g) || 0, 2),
    sugar_g: round(num(n.sugars_100g) || 0, 2),
    fat_g: round(num(n.fat_100g) || 0, 2),
    sat_fat_g: round(num(n['saturated-fat_100g']) || 0, 2),
    fibre_g: round(num(n.fiber_100g) || 0, 2),
    salt_g: round(salt, 3),
  };
  const micros = {};
  let hasMicros = false;
  for (const [key, name, factor] of MICROS) {
    const v = num(n[key]);
    if (v === undefined) continue;
    micros[name] = round(v * factor, 3);
    hasMicros = true;
  }
  if (hasMicros) result.micros = micros;
  return result;
}

function mapTags(tags, table) {
  const out = [];
  for (const tag of tags || []) {
    const mapped = table[tag];
    if (mapped && out.indexOf(mapped) < 0) out.push(mapped);
  }
  return out;
}

function formatAmount(grams, unit) {
  return String(round(grams, 1)).replace('.', ',') + ' ' + unit;
}

/** Serving (serving_quantity) and whole pack (product_quantity) as Serving[]. */
function mapServings(p, unit) {
  const out = [];
  const serving = num(p.serving_quantity);
  if (serving && serving > 0) {
    out.push({
      label: '1 Portion (' + formatAmount(serving, unit) + ')',
      grams: round(serving, 1),
    });
  }
  const pack = num(p.product_quantity);
  if (pack && pack > 0 && pack <= 5000 && (!serving || Math.abs(pack - serving) > 0.5)) {
    out.push({ label: '1 Packung (' + formatAmount(pack, unit) + ')', grams: round(pack, 1) });
  }
  return out;
}

/**
 * Maps an OFF product to `foods` field values (catalog food, source "off"), or returns null when
 * the product has no usable name or no energy value.
 */
function mapProduct(p, code) {
  if (!p) return null;
  const name = productName(p);
  const nutrients = mapNutrients(p.nutriments);
  if (!name || !nutrients) return null;
  const barcode = String(code || p.code || '');
  const unit = baseUnit(p);
  return {
    owner: '',
    deleted: false,
    source: 'off',
    source_id: barcode,
    barcode: barcode,
    name_de: name,
    brand: firstBrand(p.brands),
    base_unit: unit,
    nutrients_per_100: nutrients,
    servings: mapServings(p, unit),
    allergens: mapTags(p.allergens_tags, ALLERGENS),
    diet_flags: mapTags(p.labels_tags, LABELS),
    image_url: String(p.image_front_small_url || p.image_front_url || '').slice(0, 1000),
    verified: false,
  };
}

function slug(query) {
  const search = require(`${__hooks}/lib/search.js`);
  return search.fold(query).replace(/ /g, '-');
}

function readFixture(name) {
  try {
    return JSON.parse(toString($os.readFile(fixturesDir() + '/' + name)));
  } catch {
    return null;
  }
}

function httpGet(url) {
  let res;
  try {
    res = $http.send({
      url: url,
      method: 'GET',
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
      timeout: TIMEOUT_S,
    });
  } catch (err) {
    $app
      .logger()
      .warn('Open Food Facts request failed', 'reason', 'off_unavailable', 'detail', String(err));
    throw new ApiError(503, 'Open Food Facts ist gerade nicht erreichbar.');
  }
  return res;
}

/** Raw OFF product for a barcode, or null when OFF does not know it. */
function fetchProduct(code) {
  if (mockEnabled()) {
    const fixture = readFixture('product-' + code + '.json');
    return fixture && fixture.status === 1 ? fixture.product : null;
  }
  const res = httpGet(PRODUCT_URL + encodeURIComponent(code) + '.json?lc=de&fields=' + FIELDS);
  if (res.statusCode === 404) return null;
  if (res.statusCode !== 200) {
    $app
      .logger()
      .warn(
        'Open Food Facts request failed',
        'reason',
        'off_status',
        'detail',
        String(res.statusCode),
      );
    throw new ApiError(503, 'Open Food Facts ist gerade nicht erreichbar.');
  }
  const body = res.json || {};
  return body.status === 1 && body.product ? body.product : null;
}

/** Raw OFF products for a German text search (up to `size`). */
function searchProducts(query, size) {
  if (mockEnabled()) {
    const fixture = readFixture('search-' + slug(query) + '.json');
    return fixture && fixture.hits ? fixture.hits.slice(0, size) : [];
  }
  const url =
    SEARCH_URL +
    '?q=' +
    encodeURIComponent(query) +
    '&langs=de&page_size=' +
    size +
    '&fields=' +
    FIELDS;
  const res = httpGet(url);
  if (res.statusCode !== 200) {
    $app
      .logger()
      .warn(
        'Open Food Facts request failed',
        'reason',
        'off_status',
        'detail',
        String(res.statusCode),
      );
    throw new ApiError(503, 'Open Food Facts ist gerade nicht erreichbar.');
  }
  const body = res.json || {};
  return Array.isArray(body.hits) ? body.hits : [];
}

/** Catalog food (owner empty, not deleted) with this barcode, or null. */
function findCachedByBarcode(app, code) {
  try {
    return app.findFirstRecordByFilter(
      'foods',
      "barcode = {:code} && owner = '' && deleted = false",
      {
        code: code,
      },
    );
  } catch {
    return null;
  }
}

/** Own custom food with this barcode (user's own entry wins over the catalog), or null. */
function findOwnByBarcode(app, userId, code) {
  try {
    return app.findFirstRecordByFilter(
      'foods',
      'barcode = {:code} && owner = {:uid} && deleted = false',
      {
        code: code,
        uid: userId,
      },
    );
  } catch {
    return null;
  }
}

/** Inserts or refreshes a mapped OFF product in the catalog (keyed by barcode). */
function cacheProduct(app, mapped) {
  let record = findCachedByBarcode(app, mapped.barcode);
  if (!record) record = new Record(app.findCollectionByNameOrId('foods'));
  for (const key in mapped) record.set(key, mapped[key]);
  record.set('modified_at', Date.now());
  record.set('search_text', '');
  app.save(record);
  return record;
}

module.exports = {
  USER_AGENT,
  FIELDS,
  mockEnabled,
  mapProduct,
  mapNutrients,
  fetchProduct,
  searchProducts,
  findCachedByBarcode,
  findOwnByBarcode,
  cacheProduct,
};
