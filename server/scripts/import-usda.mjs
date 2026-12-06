#!/usr/bin/env node
// Builds server/data/generic-foods.de.json from USDA FoodData Central (public domain, CC0).
//
//   node server/scripts/import-usda.mjs
//
// 1. Downloads the SR Legacy and Foundation Foods JSON exports (no API key needed) into a cache
//    directory ($USDA_CACHE_DIR, default <tmp>/sumlife-usda) and unzips them (`unzip` CLI).
// 2. Reads the curated list server/data/usda-translations.de.tsv (fdcId, German name, keywords) —
//    the ~2,000 most common foods, translated to German by the build agent.
// 3. Maps nutrients per 100 g to the NutrientSet contract, household portions to German servings
//    ("1 Stück (mittel)", "1 Scheibe", "1 EL" …) and writes the seed file used by the migration
//    server/pb_migrations/1796600000_t04_foods_search_seed.js.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const serverDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = join(serverDir, 'data');
const cacheDir = process.env.USDA_CACHE_DIR ?? join(tmpdir(), 'sumlife-usda');

const BASE_URL = 'https://fdc.nal.usda.gov/fdc-datasets/';
const DATASETS = [
  {
    file: 'FoodData_Central_sr_legacy_food_json_2018-04',
    key: 'SRLegacyFoods',
    label: 'SR Legacy 2018-04',
  },
  {
    file: 'FoodData_Central_foundation_food_json_2025-12-18',
    key: 'FoundationFoods',
    label: 'Foundation Foods 2025-12-18',
  },
];

// ------------------------------------------------------------------ download

async function ensureDataset({ file }) {
  mkdirSync(cacheDir, { recursive: true });
  const json = readdirSync(cacheDir).find((f) => f.startsWith(file) && f.endsWith('.json'));
  if (json) return join(cacheDir, json);
  const zip = join(cacheDir, `${file}.zip`);
  if (!existsSync(zip)) {
    console.log(`Downloading ${file}.zip …`);
    const res = await fetch(`${BASE_URL}${file}.zip`, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Sumlife import)' },
    });
    if (!res.ok) throw new Error(`Download failed: HTTP ${res.status} for ${file}.zip`);
    writeFileSync(zip, Buffer.from(await res.arrayBuffer()));
  }
  execFileSync('unzip', ['-o', '-q', zip, '-d', cacheDir]);
  const extracted = readdirSync(cacheDir).find((f) => f.startsWith(file) && f.endsWith('.json'));
  if (!extracted) throw new Error(`No JSON found in ${file}.zip`);
  return join(cacheDir, extracted);
}

// ------------------------------------------------------------------ helpers

/** Normalisation shared with the hooks (server/pb_hooks/lib/search.js is plain CommonJS). */
function loadSearchLib() {
  const source = readFileSync(join(serverDir, 'pb_hooks', 'lib', 'search.js'), 'utf8');
  const module = { exports: {} };
  new Function('module', 'exports', source)(module, module.exports);
  return module.exports;
}

const round = (value, digits) => {
  const f = 10 ** digits;
  return Math.round(value * f) / f;
};

function readTranslations() {
  const rows = [];
  const text = readFileSync(join(dataDir, 'usda-translations.de.tsv'), 'utf8');
  for (const line of text.split('\n')) {
    if (!line.trim() || line.startsWith('#')) continue;
    const [id, name, keywords = ''] = line.split('\t');
    if (!id || !name) throw new Error(`Invalid translation line: ${line}`);
    rows.push({ id: Number(id), name: name.trim(), keywords: keywords.trim() });
  }
  return rows;
}

// ------------------------------------------------------------------ nutrients

/** USDA nutrient numbers (per 100 g). */
const N = {
  kcal: ['208'],
  atwater: ['958', '957'],
  kj: ['268'],
  protein: ['203'],
  fat: ['204', '298'],
  carbs: ['205', '205.2'],
  sugar: ['269', '269.3'],
  satFat: ['606'],
  fibre: ['291'],
  sodium: ['307'],
};

/** Micronutrients kept in `micros` (name → USDA number). Units match the key suffix. */
const MICROS = {
  vitamin_a_ug: '320',
  vitamin_c_mg: '401',
  vitamin_d_ug: '328',
  vitamin_e_mg: '323',
  vitamin_k_ug: '430',
  vitamin_b12_ug: '418',
  folate_ug: '435',
  calcium_mg: '301',
  iron_mg: '303',
  magnesium_mg: '304',
  potassium_mg: '306',
  zinc_mg: '309',
  cholesterol_mg: '601',
};

function nutrientMap(food) {
  const map = new Map();
  for (const fn of food.foodNutrients ?? []) {
    const number = fn.nutrient?.number;
    if (number && typeof fn.amount === 'number' && !map.has(number)) map.set(number, fn.amount);
  }
  return map;
}

function pick(map, numbers) {
  for (const n of numbers) if (map.has(n)) return map.get(n);
  return undefined;
}

function mapNutrients(food) {
  const m = nutrientMap(food);
  const protein = pick(m, N.protein) ?? 0;
  const fat = pick(m, N.fat) ?? 0;
  const carbs = pick(m, N.carbs) ?? 0;
  let kcal = pick(m, N.kcal) ?? pick(m, N.atwater);
  let kj = pick(m, N.kj);
  if (kcal === undefined && kj !== undefined) kcal = kj / 4.184;
  if (kcal === undefined) kcal = protein * 4 + carbs * 4 + fat * 9;
  if (kj === undefined) kj = kcal * 4.184;
  const sodiumMg = pick(m, N.sodium) ?? 0;
  const result = {
    kcal: round(kcal, 1),
    kj: round(kj, 1),
    protein_g: round(protein, 2),
    carbs_g: round(carbs, 2),
    sugar_g: round(pick(m, N.sugar) ?? 0, 2),
    fat_g: round(fat, 2),
    sat_fat_g: round(pick(m, N.satFat) ?? 0, 2),
    fibre_g: round(pick(m, N.fibre) ?? 0, 2),
    // salt = sodium × 2.5
    salt_g: round((sodiumMg * 2.5) / 1000, 3),
  };
  const micros = {};
  for (const [key, number] of Object.entries(MICROS)) {
    const v = m.get(number);
    if (typeof v === 'number' && v > 0) micros[key] = round(v, 3);
  }
  if (Object.keys(micros).length > 0) result.micros = micros;
  return result;
}

// ------------------------------------------------------------------ base unit & servings

/** Drinks are tracked in ml; USDA values are per 100 g, treated as per 100 ml (density ≈ 1). */
function baseUnit(food, name) {
  const d = food.description;
  if (/powder|dry|mix\b|concentrate|syrup|condensed|evaporated|flakes/i.test(d)) return 'g';
  if (food.foodCategory?.description === 'Beverages') return 'ml';
  if (/^(Milk|Buttermilk|Soymilk|Soy milk|Almond milk|Oat milk|Alcoholic)/i.test(d)) return 'ml';
  if (/(juice|nectar)\b/i.test(d) && !/sauce/i.test(d)) return 'ml';
  if (/^Kefir|drink|saft$/i.test(name)) return 'ml';
  return 'g';
}

/** Household measure → German serving label (null = not useful in Germany, e.g. ounces). */
const PORTIONS = [
  [/^(extra large|jumbo)\b/, '1 Stück (sehr groß)'],
  [/^large\b/, '1 Stück (groß)'],
  [/^(medium|med)\b/, '1 Stück (mittel)'],
  [/^small\b/, '1 Stück (klein)'],
  [/^(slice|slices)\b/, '1 Scheibe'],
  [/^(tbsp|tablespoon)/, '1 EL'],
  [/^(tsp|teaspoon)/, '1 TL'],
  [/^(cup|cups)\b/, '1 Tasse'],
  [
    /^(piece|pieces|pc|each|whole|fruit|item|egg|unit|nugget|link|patty|roll|bun|bagel|muffin|cookie|biscuit|pancake|waffle|tortilla|bar|sandwich|burger|taco|pie|cake|doughnut|croissant|cracker)\b/,
    '1 Stück',
  ],
  [/^(stalk|spear)\b/, '1 Stange'],
  [/^leaf\b/, '1 Blatt'],
  [/^clove\b/, '1 Zehe'],
  [/^(fillet|filet)\b/, '1 Filet'],
  [/^(breast)\b/, '1 Brust'],
  [/^(drumstick|thigh|leg)\b/, '1 Keule'],
  [/^(wing)\b/, '1 Flügel'],
  [/^(chop)\b/, '1 Kotelett'],
  [/^(steak)\b/, '1 Steak'],
  [/^(can)\b/, '1 Dose'],
  [/^(bottle)\b/, '1 Flasche'],
  [/^(package|pkg|packet|pouch|container)\b/, '1 Packung'],
  [/^(serving|nlea serving|portion)\b/, '1 Portion'],
  [/^(glass)\b/, '1 Glas'],
  [/^(head)\b/, '1 Kopf'],
  [/^(bunch)\b/, '1 Bund'],
  [/^(sprig)\b/, '1 Zweig'],
  [/^(handful)\b/, '1 Handvoll'],
  [/^(scoop)\b/, '1 Kugel'],
  [/^(pat)\b/, '1 Portion'],
  [/^(shot|jigger|fl oz|oz|lb|pound|ounce|quart|pint|gallon|inch|"|g\b|grams?)/, null],
];

function portionLabel(portion) {
  const unitName = portion.measureUnit?.name;
  const text = (
    unitName && unitName !== 'undetermined'
      ? `${unitName} ${portion.modifier ?? ''}`
      : (portion.modifier ?? '')
  )
    .toLowerCase()
    .trim();
  if (!text) return null;
  for (const [re, label] of PORTIONS) if (re.test(text)) return label;
  return null;
}

function mapServings(food, unit) {
  const out = [];
  const seen = new Set();
  const portions = [...(food.foodPortions ?? [])].sort(
    (a, b) => (a.sequenceNumber ?? 0) - (b.sequenceNumber ?? 0),
  );
  for (const p of portions) {
    const amount = p.amount ?? p.value ?? 1;
    if (!p.gramWeight || !amount || amount <= 0) continue;
    const label = portionLabel(p);
    if (!label || seen.has(label)) continue;
    const grams = round(p.gramWeight / amount, 1);
    if (grams <= 0 || grams > 2000) continue;
    seen.add(label);
    out.push({ label, grams });
    if (out.length >= 4) break;
  }
  // cups are uncommon in Germany: keep them, but after pieces/slices/spoons
  out.sort((a, b) => Number(a.label === '1 Tasse') - Number(b.label === '1 Tasse'));
  if (unit === 'ml' && !seen.has('1 Glas')) out.unshift({ label: '1 Glas (200 ml)', grams: 200 });
  return out;
}

// ------------------------------------------------------------------ main

const search = loadSearchLib();
const foodsById = new Map();
const sources = [];
for (const dataset of DATASETS) {
  const path = await ensureDataset(dataset);
  const data = JSON.parse(readFileSync(path, 'utf8'))[dataset.key];
  for (const f of data) foodsById.set(f.fdcId, f);
  sources.push(dataset.label);
  console.log(`${dataset.label}: ${data.length} foods`);
}

const translations = readTranslations();
const seenIds = new Set();
const seenNames = new Map();
const foods = [];
const missing = [];
for (const t of translations) {
  if (seenIds.has(t.id)) throw new Error(`Duplicate fdcId ${t.id}`);
  seenIds.add(t.id);
  const key = search.fold(t.name);
  if (seenNames.has(key))
    throw new Error(`Duplicate German name "${t.name}" (${seenNames.get(key)}, ${t.id})`);
  seenNames.set(key, t.id);
  const food = foodsById.get(t.id);
  if (!food) {
    missing.push(t.id);
    continue;
  }
  const unit = baseUnit(food, t.name);
  foods.push({
    source_id: String(t.id),
    name_de: t.name,
    name_en: food.description,
    base_unit: unit,
    nutrients_per_100: mapNutrients(food),
    servings: mapServings(food, unit),
    keywords: t.keywords,
  });
}
if (missing.length > 0) throw new Error(`fdcIds not found in the datasets: ${missing.join(', ')}`);

foods.sort((a, b) => a.name_de.localeCompare(b.name_de, 'de'));
const out = {
  version: 1,
  source: `USDA FoodData Central (${sources.join(', ')}), public domain (CC0)`,
  url: 'https://fdc.nal.usda.gov/',
  note: 'German names translated by the Sumlife build agent; values per 100 g (drinks: per 100 ml, density ≈ 1).',
  count: foods.length,
  foods,
};
writeFileSync(join(dataDir, 'generic-foods.de.json'), JSON.stringify(out, null, 1) + '\n');
console.log(`Wrote ${foods.length} foods to server/data/generic-foods.de.json`);
