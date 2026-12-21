// Built-in MCP server (ADR-0087): JSON-RPC handling, the tool catalogue and the tools.
//
// Plain CommonJS without PocketBase globals, so it runs in Node unit tests too. Everything that
// touches PocketBase (tokens, record loading and saving) comes in through `ctx` (see
// lib/mcpServer.js for the PocketBase implementation). The read tools reuse the chat assistant's
// tools (lib/chat.js); writes build records exactly like the web app does (packages/shared
// logging/ai/recipes helpers, ported 1:1 below and checked against them in server tests).
//
// Load inside handlers with: const mcp = require(`${__hooks}/lib/mcp.js`);

/** Protocol versions this server speaks, newest first. */
const PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26'];
const LATEST_PROTOCOL_VERSION = PROTOCOL_VERSIONS[0];
const SERVER_INFO = { name: 'sumlife', title: 'Sumlife', version: '1.0.0' };

const MAX_RANGE_DAYS = 92;
const MAX_WEIGHT_DAYS = 366;
const MAX_LIST_ENTRIES = 500;
const MAX_LOG_ITEMS = 20;
const MAX_DELETE_IDS = 50;
const MAX_SEARCH_RESULTS = 25;
const MAX_TEMPLATES = 100;
/** Writes may target dates from a year back up to a week ahead (typos must not land years away). */
const MAX_PAST_DAYS = 366;
const MAX_FUTURE_DAYS = 7;
const MAX_ITEM_GRAMS = 5000;
/** Portions per log_recipe call. */
const MAX_PORTIONS = 20;

const TOKEN_PREFIX = 'sl_pat_';
const TOKEN_RANDOM_LENGTH = 48;
const TOKEN_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
const TOKEN_RE = /^sl_pat_[A-Za-z0-9]{48}$/;
const MAX_TOKENS_PER_USER = 20;
const DEFAULT_RATE_LIMIT_PER_MINUTE = 120;

const DAY_MS = 86400000;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
const KJ_PER_KCAL = 4.184;
const NUTRIENT_KEYS = [
  'kcal',
  'kj',
  'protein_g',
  'carbs_g',
  'sugar_g',
  'fat_g',
  'sat_fat_g',
  'fibre_g',
  'salt_g',
];
const UNITS = ['g', 'ml', 'piece', 'serving'];

// JSON-RPC error codes
const PARSE_ERROR = -32700;
const INVALID_REQUEST = -32600;
const METHOD_NOT_FOUND = -32601;
const INVALID_PARAMS = -32602;
const UNAUTHORIZED = -32001;
const RATE_LIMITED = -32029;

const INSTRUCTIONS = [
  'Sumlife ist ein privates Ernährungstagebuch (deutsch). Daten: Tagebuch-Einträge (log_entries) ' +
    'pro Kalendertag mit Uhrzeit, Name, Menge und Nährwerten; Lebensmittel (Katalog + eigene); ' +
    'Vorlagen (Mahlzeit-Vorlagen); Gewicht; Aktivität (Schritte, Trainings); Ziele (kcal und ' +
    'Makros, ggf. getrennt für Trainings-/Ruhetage).',
  'Einheiten: Energie in kcal (kj zusätzlich), Nährstoffe in Gramm (salt_g = Salz), Mengen in ' +
    'g bzw. ml, Gewicht in kg. Lebensmittel-Nährwerte gelten pro 100 g/ml, Einträge speichern die ' +
    'Nährwerte der gegessenen Menge. Datum JJJJ-MM-TT und Uhrzeit HH:MM in der Zeitzone der ' +
    'Person (get_profile → time_zone).',
  'Sumlife is a private food diary (German UI). Data: diary entries per calendar day with time, ' +
    'name, amount and nutrients; foods (catalog + own); meal templates; weight; activity; ' +
    'calorie/macro targets. Units: energy kcal, nutrients grams, amounts g/ml, weight kg; food ' +
    'nutrients are per 100 g/ml, entries store the eaten amount. Dates YYYY-MM-DD and times HH:MM ' +
    "are in the user's time zone. Call get_profile first. To log food prefer search_foods and " +
    'log_entries with food_id; use free items (name + grams + nutrients_per_100) only when no ' +
    'food matches. set_targets changes goal settings and daily targets (new version from ' +
    'today). Write tools need a token with write scope; deletes are soft deletes.',
  'Rezepte kommen aus Mealie (falls eingerichtet): search_recipes, get_recipe, log_recipe. ' +
    'Recipes come from Mealie when configured (search_recipes, get_recipe, log_recipe).',
].join('\n\n');

// ---------------------------------------------------------------- small helpers

/** Loads a sibling lib in the JSVM (__hooks) and in Node tests (relative path). */
function lib(name) {
  if (typeof __hooks !== 'undefined') return require(`${__hooks}/lib/${name}`);
  return require('./' + name);
}

function pad2(n) {
  return (n < 10 ? '0' : '') + n;
}

function isDate(value) {
  const m = typeof value === 'string' ? DATE_RE.exec(value) : null;
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCDate() === Number(m[3]) && d.getUTCMonth() === Number(m[2]) - 1;
}

function dateMs(date) {
  const m = DATE_RE.exec(date);
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

function addDays(date, days) {
  const t = new Date(dateMs(date) + days * DAY_MS);
  return t.getUTCFullYear() + '-' + pad2(t.getUTCMonth() + 1) + '-' + pad2(t.getUTCDate());
}

function daysBetween(from, to) {
  return Math.round((dateMs(to) - dateMs(from)) / DAY_MS);
}

function num(v) {
  return typeof v === 'number' && isFinite(v) ? v : 0;
}

function roundTo(v, digits) {
  const f = Math.pow(10, digits);
  return Math.round(v * f) / f;
}

function isObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

/** A tool error: becomes an `isError` result the model can read and react to. */
function ToolError(message) {
  this.message = message;
}

function fail(message) {
  throw new ToolError(message);
}

/**
 * Epoch ms of a local wall-clock time in `tz`. `clock(tz, ms)` gives `{ date, minutes }` (see
 * lib/pushSchedule.js); two correction steps handle the zone offset and DST changes.
 */
function localToMs(date, time, tz, clock) {
  const t = TIME_RE.exec(time);
  const wanted = dateMs(date) + (Number(t[1]) * 60 + Number(t[2])) * 60000;
  let guess = wanted;
  for (let i = 0; i < 3; i++) {
    const local = clock(tz, guess);
    const seen = dateMs(local.date) + local.minutes * 60000;
    const diff = seen - wanted;
    if (diff === 0) break;
    guess -= diff;
  }
  return guess;
}

// ---------------------------------------------------------------- nutrition (= packages/shared)

function emptyNutrients() {
  const n = {};
  for (const k of NUTRIENT_KEYS) n[k] = 0;
  return n;
}

/** completeEnergy: fills in whichever of kcal/kJ is missing (0) from the other. */
function completeEnergy(n) {
  if (n.kcal > 0 && n.kj <= 0) return Object.assign({}, n, { kj: n.kcal * KJ_PER_KCAL });
  if (n.kj > 0 && n.kcal <= 0) return Object.assign({}, n, { kcal: n.kj / KJ_PER_KCAL });
  return n;
}

function multiplyNutrients(n, factor) {
  const out = emptyNutrients();
  for (const k of NUTRIENT_KEYS) out[k] = num(n[k]) * factor;
  if (isObject(n.micros)) {
    out.micros = {};
    for (const k of Object.keys(n.micros)) out.micros[k] = num(n.micros[k]) * factor;
  }
  return out;
}

function scaleNutrients(per100, amount) {
  return multiplyNutrients(per100, amount / 100);
}

/** roundNutrients: energy to integers, grams to 1 decimal, salt to 2 decimals. */
function roundNutrients(n) {
  const out = {
    kcal: roundTo(num(n.kcal), 0),
    kj: roundTo(num(n.kj), 0),
    protein_g: roundTo(num(n.protein_g), 1),
    carbs_g: roundTo(num(n.carbs_g), 1),
    sugar_g: roundTo(num(n.sugar_g), 1),
    fat_g: roundTo(num(n.fat_g), 1),
    sat_fat_g: roundTo(num(n.sat_fat_g), 1),
    fibre_g: roundTo(num(n.fibre_g), 1),
    salt_g: roundTo(num(n.salt_g), 2),
  };
  if (isObject(n.micros)) {
    out.micros = {};
    for (const k of Object.keys(n.micros)) out.micros[k] = roundTo(num(n.micros[k]), 2);
  }
  return out;
}

function sumNutrients(sets) {
  const total = emptyNutrients();
  for (const n of sets) for (const k of NUTRIENT_KEYS) total[k] += num(n && n[k]);
  return total;
}

const PIECE_LABELS = ['stück', 'stk', 'stk.', 'piece'];

/** findPieceServing: first serving whose label is "1 Stück", "Stk." etc. */
function findPieceServing(servings) {
  if (!Array.isArray(servings)) return null;
  for (const s of servings) {
    const label = String((s && s.label) || '')
      .trim()
      .toLowerCase()
      .replace(/^1\s+/, '');
    for (const p of PIECE_LABELS) {
      if (label === p || label.indexOf(p + ' ') === 0 || label.indexOf(p + '(') === 0) return s;
    }
  }
  return null;
}

/** toBaseAmount (density 1): a quantity in `unit` as grams/ml of the food's base unit. */
function toBaseAmount(quantity, unit, food, servingLabel) {
  if (unit === 'g' || unit === 'ml') return quantity;
  if (unit === 'piece') {
    const piece = findPieceServing(food.servings);
    if (!piece) fail('Dieses Lebensmittel hat keine Stück-Angabe. Nutze g/ml oder serving.');
    return quantity * piece.grams;
  }
  const servings = Array.isArray(food.servings) ? food.servings : [];
  const serving = servingLabel ? servings.filter((s) => s.label === servingLabel)[0] : servings[0];
  if (!serving) fail('Diese Portion gibt es bei dem Lebensmittel nicht. Nutze g/ml.');
  return quantity * serving.grams;
}

/** foodDisplayName: "Name (Marke)" when a brand exists. */
function foodDisplayName(food) {
  const brand = String(food.brand || '').trim();
  return brand ? food.name_de + ' (' + brand + ')' : food.name_de;
}

/** buildFoodEntry: the log entry draft for a food + quantity. */
function buildFoodEntry(food, choice, context) {
  const grams = toBaseAmount(choice.quantity, choice.unit, food, choice.servingLabel);
  const nutrients = roundNutrients(
    scaleNutrients(completeEnergy(food.nutrients_per_100 || emptyNutrients()), grams),
  );
  return {
    date: context.date,
    logged_at: context.logged_at,
    food: food.id,
    recipe: '',
    name: foodDisplayName(food),
    quantity: choice.quantity,
    unit: choice.unit,
    grams: Math.round(grams * 10) / 10,
    nutrients: nutrients,
    input_method: context.input_method,
  };
}

/** aiFoodKey: normalised name used to reuse an own AI food with the same name. */
function aiFoodKey(name) {
  return String(name).trim().toLowerCase().replace(/\s+/g, ' ');
}

/** aiFoodFields: an own food (source "ai") for an item without a catalog match. */
function aiFoodFields(item) {
  return {
    source: 'ai',
    source_id: '',
    barcode: '',
    name_de: item.name.trim(),
    brand: '',
    base_unit: item.base_unit,
    nutrients_per_100: roundNutrients(completeEnergy(item.nutrients_per_100)),
    servings: [],
    allergens: null,
    diet_flags: null,
    image_url: '',
    verified: false,
    search_text: '',
  };
}

/** buildAiEntry: the log entry draft for a free item linked to its (AI) food. */
function buildAiEntry(item, foodId, context) {
  const grams = Math.round(num(item.grams) * 10) / 10;
  return {
    date: context.date,
    logged_at: context.logged_at,
    food: foodId,
    recipe: '',
    name: item.name.trim(),
    quantity: grams,
    unit: item.base_unit,
    grams: grams,
    nutrients: roundNutrients(scaleNutrients(completeEnergy(item.nutrients_per_100), grams)),
    input_method: context.input_method,
  };
}

/** entriesFromTemplate: one entry per template item, input method "template". */
function entriesFromTemplate(template, target) {
  return (template.items || []).map((item) => ({
    date: target.date,
    logged_at: target.logged_at,
    food: item.food_id,
    recipe: '',
    name: item.name,
    quantity: item.quantity,
    unit: item.unit,
    grams: item.grams,
    nutrients: item.nutrients,
    input_method: 'template',
  }));
}

/** nextModifiedAt: now, but strictly newer than the stored version. */
function nextModifiedAt(previous, now) {
  return typeof previous === 'number' && previous >= now ? previous + 1 : now;
}

// ---------------------------------------------------------------- tool argument checks

function dateArg(args, key, ctx, fallback) {
  const v = args[key];
  if (v === undefined || v === null || v === '') {
    if (fallback !== undefined) return fallback;
    fail(key + ' fehlt (JJJJ-MM-TT).');
  }
  if (!isDate(v)) fail(key + ' muss ein Datum im Format JJJJ-MM-TT sein.');
  return v;
}

function rangeArgs(args, ctx, maxDays) {
  const to = dateArg(args, 'to_date', ctx, ctx.today);
  const from = dateArg(args, 'from_date', ctx, addDays(to, -6));
  if (from > to) fail('from_date liegt nach to_date.');
  if (daysBetween(from, to) + 1 > maxDays) {
    fail('Zeitraum zu lang: höchstens ' + maxDays + ' Tage.');
  }
  return { from: from, to: to };
}

/** Date + time of a write; dates far away from today are rejected. */
function whenArgs(args, ctx) {
  const date = dateArg(args, 'date', ctx, ctx.today);
  const offset = daysBetween(ctx.today, date);
  if (offset < -MAX_PAST_DAYS || offset > MAX_FUTURE_DAYS) {
    fail(
      'Datum zu weit weg: erlaubt sind ' +
        MAX_PAST_DAYS +
        ' Tage zurück bis ' +
        MAX_FUTURE_DAYS +
        ' Tage voraus.',
    );
  }
  let time = args.time;
  if (time === undefined || time === null || time === '') {
    time = date === ctx.today ? ctx.time : '12:00';
  }
  if (!TIME_RE.test(String(time))) fail('time muss im Format HH:MM sein.');
  return { date: date, time: String(time), logged_at: ctx.toMs(date, String(time)) };
}

function positive(v, max, label) {
  if (typeof v !== 'number' || !isFinite(v) || v <= 0 || v > max) {
    fail(label + ' muss eine Zahl größer 0 und höchstens ' + max + ' sein.');
  }
  return v;
}

function nutrientsArg(raw, label) {
  if (!isObject(raw)) fail(label + ' fehlt.');
  const out = emptyNutrients();
  for (const k of NUTRIENT_KEYS) {
    const v = raw[k];
    if (v === undefined || v === null) continue;
    if (typeof v !== 'number' || !isFinite(v) || v < 0 || v > (k === 'kj' ? 4000 : 1000)) {
      fail(label + '.' + k + ' ist ungültig.');
    }
    out[k] = v;
  }
  // energy must be given explicitly (0 is fine for water or tea)
  if (typeof raw.kcal !== 'number' && typeof raw.kj !== 'number') fail(label + '.kcal fehlt.');
  return out;
}

// ---------------------------------------------------------------- output shapes

function entryOut(e, ctx) {
  return {
    id: String(e.id),
    date: String(e.date),
    time: ctx.localTime(num(e.logged_at)),
    name: String(e.name || ''),
    quantity: num(e.quantity),
    unit: String(e.unit || ''),
    grams: num(e.grams),
    nutrients: roundNutrients(e.nutrients || {}),
    food_id: String(e.food || ''),
    input_method: String(e.input_method || ''),
  };
}

function foodOut(f, userId) {
  const out = {
    id: String(f.id),
    name: String(f.name_de || ''),
    brand: String(f.brand || ''),
    own: !!f.owner && f.owner === userId,
    source: String(f.source || ''),
    base_unit: f.base_unit === 'ml' ? 'ml' : 'g',
    nutrients_per_100: roundNutrients(completeEnergy(f.nutrients_per_100 || emptyNutrients())),
    servings: (Array.isArray(f.servings) ? f.servings : []).map((s) => ({
      label: String(s.label),
      grams: num(s.grams),
    })),
  };
  const piece = findPieceServing(f.servings);
  out.units = [out.base_unit === 'ml' ? 'ml' : 'g'];
  if (piece) out.units.push('piece');
  if (out.servings.length > 0) out.units.push('serving');
  return out;
}

function templateOut(t) {
  const items = (t.items || []).map((i) => ({
    name: String(i.name || ''),
    quantity: num(i.quantity),
    unit: String(i.unit || ''),
    grams: num(i.grams),
    kcal: Math.round(num((i.nutrients || {}).kcal)),
    food_id: String(i.food_id || ''),
  }));
  const total = roundNutrients(sumNutrients((t.items || []).map((i) => i.nutrients || {})));
  return { id: String(t.id), name: String(t.name || ''), items: items, total: total };
}

/** Runs one of the chat assistant's read tools (lib/chat.js) with validated arguments. */
function chatTool(name, args, ctx) {
  const result = lib('chat.js').executeTool(name, args, ctx);
  if (result && typeof result.error === 'string') fail(result.error);
  return result;
}

// ---------------------------------------------------------------- tools

const DATE_PROP = { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' };
const TIME_PROP = { type: 'string', pattern: '^([01]\\d|2[0-3]):[0-5]\\d$' };
const RANGE_SCHEMA = (max) => ({
  type: 'object',
  properties: {
    from_date: Object.assign(
      { description: 'Erster Tag (JJJJ-MM-TT), Standard: to_date - 6' },
      DATE_PROP,
    ),
    to_date: Object.assign({ description: 'Letzter Tag (JJJJ-MM-TT), Standard: heute' }, DATE_PROP),
  },
  additionalProperties: false,
  description: 'Höchstens ' + max + ' Tage.',
});
const NUTRIENTS_PROP = {
  type: 'object',
  description: 'Nährwerte pro 100 g/ml. kcal Pflicht, fehlende Werte zählen als 0.',
  properties: {
    kcal: { type: 'number', minimum: 0 },
    protein_g: { type: 'number', minimum: 0 },
    carbs_g: { type: 'number', minimum: 0 },
    sugar_g: { type: 'number', minimum: 0 },
    fat_g: { type: 'number', minimum: 0 },
    sat_fat_g: { type: 'number', minimum: 0 },
    fibre_g: { type: 'number', minimum: 0 },
    salt_g: { type: 'number', minimum: 0 },
  },
  required: ['kcal'],
};

const READ = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};
const WRITE = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
};

const TOOLS = [
  {
    name: 'get_profile',
    title: 'Profil und Ziele',
    description:
      'Ziel, Zielgewicht, aktuelle Tagesziele (kcal, Makros), Zeitzone, heutiges Datum und ' +
      'Einheiten. Profile, current targets, time zone, today and units.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: READ,
    run(args, ctx) {
      const profile = chatTool('get_profile', {}, ctx);
      return Object.assign(
        {
          today: ctx.today,
          now_time: ctx.time,
          time_zone: ctx.tz,
          token_scope: ctx.scope,
          units: {
            energy: 'kcal',
            nutrients: 'g',
            amounts: 'g or ml (piece/serving via food servings)',
            weight: 'kg',
            food_nutrients: 'per 100 g/ml',
          },
        },
        profile,
      );
    },
  },
  {
    name: 'get_day',
    title: 'Ein Tag',
    description:
      'Einträge eines Tages mit ids, Summen, Tagesziel (inkl. Aktivitätsbonus) und Aktivität. ' +
      'One day: entries (with ids), totals, target, activity.',
    inputSchema: {
      type: 'object',
      properties: { date: Object.assign({ description: 'Standard: heute' }, DATE_PROP) },
      additionalProperties: false,
    },
    annotations: READ,
    run(args, ctx) {
      const date = dateArg(args, 'date', ctx, ctx.today);
      return chatTool('get_day', { date: date }, ctx);
    },
  },
  {
    name: 'get_summary',
    title: 'Nährwert-Summen',
    description:
      'Tägliche Summen (kcal, Makros, Ballaststoffe, Zucker, Salz) gegen die Tagesziele und ' +
      'Durchschnitt pro erfasstem Tag, höchstens ' +
      MAX_RANGE_DAYS +
      ' Tage. Daily totals vs targets.',
    inputSchema: RANGE_SCHEMA(MAX_RANGE_DAYS),
    annotations: READ,
    run(args, ctx) {
      const r = rangeArgs(args, ctx, MAX_RANGE_DAYS);
      return chatTool('get_nutrition_summary', { from_date: r.from, to_date: r.to }, ctx);
    },
  },
  {
    name: 'list_entries',
    title: 'Einträge auflisten',
    description:
      'Alle Einträge im Zeitraum mit vollen Nährwerten, Menge, Einheit und food_id, höchstens ' +
      MAX_RANGE_DAYS +
      ' Tage und ' +
      MAX_LIST_ENTRIES +
      ' Einträge. Diary entries in a date range.',
    inputSchema: RANGE_SCHEMA(MAX_RANGE_DAYS),
    annotations: READ,
    run(args, ctx) {
      const r = rangeArgs(args, ctx, MAX_RANGE_DAYS);
      const all = ctx.load
        .entries(r.from, r.to)
        .filter((e) => !e.deleted)
        .sort(
          (a, b) =>
            (a.date < b.date ? -1 : a.date > b.date ? 1 : 0) ||
            num(a.logged_at) - num(b.logged_at) ||
            num(a.modified_at) - num(b.modified_at),
        );
      const out = {
        from_date: r.from,
        to_date: r.to,
        count: all.length,
        entries: all.slice(0, MAX_LIST_ENTRIES).map((e) => entryOut(e, ctx)),
      };
      if (all.length > MAX_LIST_ENTRIES) {
        out.truncated = true;
        out.note =
          'Nur die ersten ' + MAX_LIST_ENTRIES + ' Einträge. Wähle einen kürzeren Zeitraum.';
      }
      return out;
    },
  },
  {
    name: 'search_foods',
    title: 'Lebensmittel suchen',
    description:
      'Sucht im Katalog und in eigenen Lebensmitteln (zuletzt genutzte zuerst). Liefert id, ' +
      'Nährwerte pro 100 g/ml und Portionen für log_entries. Search foods (catalog + own).',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', minLength: 1, maxLength: 100, description: 'z. B. "Magerquark"' },
        limit: { type: 'integer', minimum: 1, maximum: MAX_SEARCH_RESULTS },
      },
      required: ['query'],
      additionalProperties: false,
    },
    annotations: READ,
    run(args, ctx) {
      const query = typeof args.query === 'string' ? args.query.trim().slice(0, 100) : '';
      if (!query) fail('query fehlt.');
      let limit = 10;
      if (args.limit !== undefined) {
        limit = Math.floor(positive(args.limit, MAX_SEARCH_RESULTS, 'limit'));
        if (limit < 1) limit = 1;
      }
      const foods = ctx.load.searchFoods(query, limit).filter((f) => !f.deleted);
      return { query: query, foods: foods.map((f) => foodOut(f, ctx.userId)) };
    },
  },
  {
    name: 'list_templates',
    title: 'Vorlagen',
    description:
      'Gespeicherte Mahlzeit-Vorlagen mit Zutaten und Summen (für log_template). Meal templates.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: READ,
    run(args, ctx) {
      const list = ctx.load.templates().filter((t) => !t.deleted);
      list.sort((a, b) => String(a.name).localeCompare(String(b.name)));
      return { templates: list.slice(0, MAX_TEMPLATES).map(templateOut) };
    },
  },
  {
    name: 'get_weights',
    title: 'Gewicht',
    description:
      'Gewichtsmessungen (kg, ggf. Körperfett %) im Zeitraum, höchstens ' +
      MAX_WEIGHT_DAYS +
      ' Tage. Weight measurements.',
    inputSchema: RANGE_SCHEMA(MAX_WEIGHT_DAYS),
    annotations: READ,
    run(args, ctx) {
      const r = rangeArgs(args, ctx, MAX_WEIGHT_DAYS);
      return chatTool('get_weight', { from_date: r.from, to_date: r.to }, ctx);
    },
  },
  {
    name: 'get_activity',
    title: 'Aktivität',
    description:
      'Schritte, aktive kcal pro Tag und Trainings im Zeitraum, höchstens ' +
      MAX_RANGE_DAYS +
      ' Tage. Steps, active energy, workouts.',
    inputSchema: RANGE_SCHEMA(MAX_RANGE_DAYS),
    annotations: READ,
    run(args, ctx) {
      const r = rangeArgs(args, ctx, MAX_RANGE_DAYS);
      return chatTool('get_activity', { from_date: r.from, to_date: r.to }, ctx);
    },
  },
  {
    name: 'log_entries',
    title: 'Essen eintragen',
    description:
      'Trägt Lebensmittel ins Tagebuch ein (sofort gespeichert, erscheint auf allen Geräten). ' +
      'Jedes Item entweder {food_id, quantity, unit} aus search_foods oder frei {name, grams, ' +
      'nutrients_per_100}. Höchstens ' +
      MAX_LOG_ITEMS +
      ' Items. Logs food entries.',
    inputSchema: {
      type: 'object',
      properties: {
        date: Object.assign({ description: 'Standard: heute' }, DATE_PROP),
        time: Object.assign(
          { description: 'HH:MM, Standard: jetzt (heute) bzw. 12:00' },
          TIME_PROP,
        ),
        items: {
          type: 'array',
          minItems: 1,
          maxItems: MAX_LOG_ITEMS,
          items: {
            type: 'object',
            properties: {
              food_id: { type: 'string', description: 'id aus search_foods' },
              quantity: { type: 'number', exclusiveMinimum: 0, description: 'Menge in unit' },
              unit: {
                type: 'string',
                enum: UNITS,
                description: 'g/ml (Standard: Basiseinheit), piece = Stück, serving = Portion',
              },
              serving_label: { type: 'string', description: 'Portion bei unit=serving' },
              name: { type: 'string', maxLength: 120, description: 'Name (freies Item)' },
              grams: { type: 'number', exclusiveMinimum: 0, maximum: MAX_ITEM_GRAMS },
              base_unit: { type: 'string', enum: ['g', 'ml'] },
              nutrients_per_100: NUTRIENTS_PROP,
            },
            additionalProperties: false,
          },
        },
      },
      required: ['items'],
      additionalProperties: false,
    },
    annotations: WRITE,
    write: true,
    run(args, ctx) {
      return logEntries(args, ctx);
    },
  },
  {
    name: 'log_template',
    title: 'Vorlage eintragen',
    description: 'Trägt alle Zutaten einer Vorlage (list_templates) ein. Logs a meal template.',
    inputSchema: {
      type: 'object',
      properties: {
        template_id: { type: 'string' },
        date: DATE_PROP,
        time: TIME_PROP,
      },
      required: ['template_id'],
      additionalProperties: false,
    },
    annotations: WRITE,
    write: true,
    run(args, ctx) {
      const id = String(args.template_id || '');
      const template = ctx.load.templates().filter((t) => !t.deleted && String(t.id) === id)[0];
      if (!template) fail('Vorlage nicht gefunden. Nutze eine id aus list_templates.');
      if (!(template.items || []).length) fail('Die Vorlage ist leer.');
      const when = whenArgs(args, ctx);
      const drafts = entriesFromTemplate(template, when);
      const saved = ctx.transaction((w) => drafts.map((d) => w.saveEntry(newRecord(d, ctx))));
      return writeResult(when, saved, ctx);
    },
  },
  {
    name: 'update_entry',
    title: 'Eintrag ändern',
    description:
      'Ändert Menge (grams; Nährwerte skalieren mit), Name, Datum oder Uhrzeit eines Eintrags ' +
      '(id aus get_day/list_entries). Updates one entry.',
    inputSchema: {
      type: 'object',
      properties: {
        entry_id: { type: 'string' },
        grams: { type: 'number', exclusiveMinimum: 0, maximum: MAX_ITEM_GRAMS },
        name: { type: 'string', minLength: 1, maxLength: 120 },
        date: DATE_PROP,
        time: TIME_PROP,
      },
      required: ['entry_id'],
      additionalProperties: false,
    },
    annotations: Object.assign({}, WRITE, { idempotentHint: true }),
    write: true,
    run(args, ctx) {
      return updateEntry(args, ctx);
    },
  },
  {
    name: 'delete_entries',
    title: 'Einträge löschen',
    description:
      'Löscht Einträge (wie in der App: als gelöscht markiert, auf allen Geräten entfernt). ' +
      'Höchstens ' +
      MAX_DELETE_IDS +
      ' ids. Deletes entries.',
    inputSchema: {
      type: 'object',
      properties: {
        entry_ids: {
          type: 'array',
          minItems: 1,
          maxItems: MAX_DELETE_IDS,
          items: { type: 'string' },
        },
      },
      required: ['entry_ids'],
      additionalProperties: false,
    },
    annotations: Object.assign({}, WRITE, { destructiveHint: true, idempotentHint: true }),
    write: true,
    run(args, ctx) {
      const ids = Array.isArray(args.entry_ids) ? args.entry_ids.map(String) : [];
      if (ids.length === 0) fail('entry_ids fehlt.');
      if (ids.length > MAX_DELETE_IDS) fail('Höchstens ' + MAX_DELETE_IDS + ' ids auf einmal.');
      const deleted = [];
      const notFound = [];
      ctx.transaction((w) => {
        for (const id of ids) {
          const e = ctx.load.entryById(id);
          if (!e || e.deleted) {
            notFound.push(id);
            continue;
          }
          w.saveEntry(
            Object.assign({}, e, {
              deleted: true,
              modified_at: nextModifiedAt(e.modified_at, ctx.nowMs),
            }),
          );
          deleted.push({ id: id, date: e.date, name: e.name });
        }
      });
      return { deleted: deleted, not_found: notFound };
    },
  },
  {
    name: 'log_weight',
    title: 'Gewicht eintragen',
    description: 'Speichert eine Gewichtsmessung in kg (optional Körperfett %). Logs weight.',
    inputSchema: {
      type: 'object',
      properties: {
        weight_kg: { type: 'number', minimum: 20, maximum: 400 },
        body_fat_pct: { type: 'number', minimum: 0, maximum: 75 },
        date: DATE_PROP,
        time: TIME_PROP,
      },
      required: ['weight_kg'],
      additionalProperties: false,
    },
    annotations: WRITE,
    write: true,
    run(args, ctx) {
      const kg = args.weight_kg;
      if (typeof kg !== 'number' || !(kg >= 20 && kg <= 400)) {
        fail('weight_kg muss zwischen 20 und 400 liegen.');
      }
      let fat = 0;
      if (args.body_fat_pct !== undefined && args.body_fat_pct !== null) {
        fat = args.body_fat_pct;
        if (typeof fat !== 'number' || !(fat >= 0 && fat <= 75)) {
          fail('body_fat_pct muss zwischen 0 und 75 liegen.');
        }
      }
      const when = whenArgs(args, ctx);
      const record = newRecord(
        {
          measured_at: when.logged_at,
          weight_kg: Math.round(kg * 10) / 10,
          body_fat_pct: Math.round(fat * 10) / 10,
          muscle_mass_kg: 0,
          source: 'manual',
          external_id: '',
        },
        ctx,
      );
      const saved = ctx.transaction((w) => w.saveWeight(record));
      return {
        id: String(saved.id),
        date: when.date,
        time: when.time,
        weight_kg: saved.weight_kg,
        body_fat_pct: saved.body_fat_pct || null,
      };
    },
  },
  {
    name: 'set_targets',
    title: 'Ziele ändern',
    description:
      'Ändert Ziel, Tempo, Zielgewicht, Aktivität und/oder die allgemeinen Tagesziele (neue ' +
      'Version ab heute, wie in Einstellungen → Ziele). Nur angegebene Werte ändern sich. ' +
      'Changes goal settings and daily targets.',
    inputSchema: {
      type: 'object',
      properties: {
        goal: { type: 'string', enum: ['lose', 'maintain', 'gain', 'balanced'] },
        pace_kg_week: {
          type: 'number',
          minimum: 0.25,
          maximum: 1,
          description: 'kg pro Woche, nur bei goal lose/gain',
        },
        target_weight_kg: {
          type: 'number',
          minimum: 0,
          maximum: 350,
          description: 'Zielgewicht in kg (30–350), 0 = keins',
        },
        activity_level: {
          type: 'string',
          enum: ['sedentary', 'light', 'moderate', 'active', 'very_active'],
        },
        kcal: { type: 'number', minimum: 800, maximum: 6000 },
        protein_g: { type: 'number', minimum: 0, maximum: 1000 },
        carbs_g: { type: 'number', minimum: 0, maximum: 1000 },
        fat_g: { type: 'number', minimum: 0, maximum: 1000 },
        fibre_g: { type: 'number', minimum: 0, maximum: 200 },
      },
      additionalProperties: false,
    },
    annotations: WRITE,
    write: true,
    run: setTargets,
  },
  {
    name: 'search_recipes',
    title: 'Rezepte suchen (Mealie)',
    description:
      'Sucht Rezepte in Mealie (Name). Danach get_recipe für Zutaten und Nährwerte pro Portion ' +
      'oder log_recipe zum Eintragen. Searches recipes in Mealie.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', maxLength: 100, description: 'Suchbegriff, leer = alle' },
        page: { type: 'integer', minimum: 1, maximum: 1000 },
        limit: { type: 'integer', minimum: 1, maximum: MAX_SEARCH_RESULTS },
      },
      additionalProperties: false,
    },
    annotations: READ,
    requires: 'mealie',
    run(args, ctx) {
      const limit = args.limit === undefined ? 10 : args.limit;
      if (typeof limit !== 'number' || !(limit >= 1 && limit <= MAX_SEARCH_RESULTS)) {
        fail('limit muss zwischen 1 und ' + MAX_SEARCH_RESULTS + ' liegen.');
      }
      const result = mealieCall(ctx, (m) =>
        m.search({
          q: typeof args.query === 'string' ? args.query : '',
          page: args.page === undefined ? 1 : args.page,
          per_page: Math.floor(limit),
        }),
      );
      return {
        total: result.total,
        page: result.page,
        total_pages: result.total_pages,
        recipes: result.items.map((r) => ({
          slug: r.slug,
          name: r.name,
          description: r.description,
          servings: r.servings,
          yield: r.yield_text,
          total_time: r.total_time,
        })),
      };
    },
  },
  {
    name: 'get_recipe',
    title: 'Rezept ansehen (Mealie)',
    description:
      'Zutaten, Portionen und Nährwerte pro Portion eines Mealie-Rezepts (slug aus ' +
      'search_recipes). Nur Mealie oder vorhandene Schätzung. Neue KI-Schätzung nur auf ausdrücklichen Wunsch mit estimate=true.',
    inputSchema: {
      type: 'object',
      properties: {
        estimate: {
          type: 'boolean',
          default: false,
          description: 'Fehlende Nährwerte mit KI schätzen',
        },
        slug: { type: 'string', minLength: 1, maxLength: 200 },
        servings: {
          type: 'number',
          exclusiveMinimum: 0,
          maximum: 100,
          description: 'Wie viele Portionen das Rezept ergibt (Standard: Angabe in Mealie)',
        },
      },
      required: ['slug'],
      additionalProperties: false,
    },
    annotations: READ,
    requires: 'mealie',
    run(args, ctx) {
      return recipeOut(loadRecipe(args, ctx));
    },
  },
  {
    name: 'log_recipe',
    title: 'Rezept eintragen (Mealie)',
    description:
      'Trägt Portionen eines Mealie-Rezepts ein (ein Eintrag, Einheit Portion, Nährwerte pro ' +
      'Portion × portions). Fehlende Nährwerte werden beim Eintragen mit KI geschätzt.',
    inputSchema: {
      type: 'object',
      properties: {
        slug: { type: 'string', minLength: 1, maxLength: 200 },
        portions: {
          type: 'number',
          exclusiveMinimum: 0,
          maximum: MAX_PORTIONS,
          description: 'Gegessene Portionen, Standard 1',
        },
        servings: {
          type: 'number',
          exclusiveMinimum: 0,
          maximum: 100,
          description: 'Wie viele Portionen das Rezept ergibt (Standard: Angabe in Mealie)',
        },
        date: DATE_PROP,
        time: TIME_PROP,
      },
      required: ['slug'],
      additionalProperties: false,
    },
    annotations: WRITE,
    write: true,
    requires: 'mealie',
    run(args, ctx) {
      const portions = args.portions === undefined ? 1 : args.portions;
      positive(portions, MAX_PORTIONS, 'portions');
      const when = whenArgs(args, ctx);
      const recipe = loadRecipe({ ...args, estimate: true }, ctx);
      if (!recipe.nutrients_per_serving) {
        fail(recipe.estimate_error || 'Für dieses Rezept gibt es keine Nährwerte.');
      }
      const draft = portionEntry(
        { name: recipe.name, nutrients_per_serving: recipe.nutrients_per_serving },
        portions,
        when,
      );
      const saved = ctx.transaction((w) => [w.saveEntry(newRecord(draft, ctx))]);
      return Object.assign(writeResult(when, saved, ctx), {
        recipe: {
          slug: recipe.slug,
          name: recipe.name,
          servings: recipe.servings,
          nutrition_source: recipe.nutrition_source,
        },
      });
    },
  },
];

const TOOLS_BY_NAME = {};
for (const t of TOOLS) TOOLS_BY_NAME[t.name] = t;

/** Runs a Mealie call of the tool context; Mealie failures become tool errors. */
function mealieCall(ctx, fn) {
  if (!ctx.mealie || !ctx.mealie.enabled) fail('Mealie ist auf diesem Server nicht eingerichtet.');
  try {
    return fn(ctx.mealie);
  } catch (err) {
    if (err && err.mealieError) fail(String(err.message));
    throw err;
  }
}

function loadRecipe(args, ctx) {
  const slug = typeof args.slug === 'string' ? args.slug.trim() : '';
  if (!slug) fail('slug fehlt. Nutze einen slug aus search_recipes.');
  const options = { estimate: args.estimate === true };
  if (args.servings !== undefined) options.servings = positive(args.servings, 100, 'servings');
  return mealieCall(ctx, (m) => m.recipe(slug, options));
}

function recipeOut(r) {
  return {
    slug: r.slug,
    name: r.name,
    description: r.description,
    servings: r.servings,
    servings_source: r.servings_source,
    ingredients: r.ingredients,
    nutrients_per_serving: r.nutrients_per_serving,
    nutrition_source: r.nutrition_source,
    estimate_error: r.estimate_error,
    mealie_url: r.mealie_url,
  };
}

/**
 * portionEntry (packages/shared templates.ts): `portions` servings of a dish with per-serving
 * nutrients, unit "serving", input method "recipe" (ADR-0086/0088).
 */
function portionEntry(source, portions, target, inputMethod) {
  const grams = source.grams_per_serving;
  return {
    date: target.date,
    logged_at: target.logged_at,
    food: '',
    name: String(source.name).trim(),
    quantity: portions,
    unit: 'serving',
    grams: grams && grams > 0 ? grams * portions : 0,
    nutrients: multiplyNutrients(source.nutrients_per_serving, portions),
    input_method: inputMethod || 'recipe',
  };
}

/** Sync fields of a new record, as the web repository sets them (`put`). */
function newRecord(fields, ctx) {
  return Object.assign({}, fields, {
    id: ctx.newId(),
    owner: ctx.userId,
    deleted: false,
    modified_at: ctx.nowMs,
  });
}

function writeResult(when, saved, ctx) {
  const total = roundNutrients(sumNutrients(saved.map((e) => e.nutrients || {})));
  return {
    status: 'gespeichert',
    date: when.date,
    time: when.time,
    entries: saved.map((e) => entryOut(e, ctx)),
    total: total,
  };
}

function logEntries(args, ctx) {
  const items = args.items;
  if (!Array.isArray(items) || items.length === 0) fail('items fehlt.');
  if (items.length > MAX_LOG_ITEMS) fail('Höchstens ' + MAX_LOG_ITEMS + ' Items auf einmal.');
  const when = whenArgs(args, ctx);
  const context = { date: when.date, logged_at: when.logged_at, input_method: 'text' };
  // check everything before the first write
  const planned = items.map((raw, i) => {
    const label = 'items[' + i + ']';
    if (!isObject(raw)) fail(label + ' ist ungültig.');
    if (raw.food_id !== undefined && raw.food_id !== '') {
      const food = ctx.load.foodById(String(raw.food_id));
      if (!food || food.deleted || (food.owner && food.owner !== ctx.userId)) {
        fail(label + ': Lebensmittel nicht gefunden. Nutze eine id aus search_foods.');
      }
      const baseUnit = food.base_unit === 'ml' ? 'ml' : 'g';
      const unit = raw.unit === undefined ? baseUnit : raw.unit;
      if (UNITS.indexOf(unit) < 0) fail(label + '.unit ist ungültig.');
      let quantity = raw.quantity;
      if (quantity === undefined && raw.grams !== undefined && (unit === 'g' || unit === 'ml')) {
        quantity = raw.grams;
      }
      positive(quantity, unit === 'g' || unit === 'ml' ? MAX_ITEM_GRAMS : 100, label + '.quantity');
      const draft = buildFoodEntry(
        food,
        { quantity: quantity, unit: unit, servingLabel: raw.serving_label || undefined },
        context,
      );
      if (draft.grams > MAX_ITEM_GRAMS) fail(label + ': Menge zu groß.');
      return { draft: draft };
    }
    const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, 120) : '';
    if (!name) fail(label + ': food_id oder name fehlt.');
    const grams = positive(raw.grams, MAX_ITEM_GRAMS, label + '.grams');
    const baseUnit = raw.base_unit === 'ml' ? 'ml' : 'g';
    const per100 = nutrientsArg(raw.nutrients_per_100, label + '.nutrients_per_100');
    return { free: { name: name, grams: grams, base_unit: baseUnit, nutrients_per_100: per100 } };
  });
  const saved = ctx.transaction((w) => {
    const own = ctx.load.ownAiFoods();
    return planned.map((p) => {
      if (p.draft) return w.saveEntry(newRecord(p.draft, ctx));
      // like the app's AI review: an own "ai" food with the same name is reused and updated
      const key = aiFoodKey(p.free.name);
      const fields = aiFoodFields(p.free);
      let food = own.filter(
        (f) => f.source === 'ai' && !f.deleted && aiFoodKey(f.name_de) === key,
      )[0];
      if (food) {
        food = w.saveFood(
          Object.assign({}, food, {
            nutrients_per_100: fields.nutrients_per_100,
            base_unit: fields.base_unit,
            modified_at: nextModifiedAt(food.modified_at, ctx.nowMs),
          }),
        );
      } else {
        food = w.saveFood(newRecord(fields, ctx));
        own.push(food);
      }
      return w.saveEntry(newRecord(buildAiEntry(p.free, String(food.id), context), ctx));
    });
  });
  return writeResult(when, saved, ctx);
}

const WEIGHT_UNITS = { g: true, ml: true };

function updateEntry(args, ctx) {
  const id = String(args.entry_id || '');
  const entry = id ? ctx.load.entryById(id) : null;
  if (!entry || entry.deleted) fail('Eintrag nicht gefunden. Hol die ids mit get_day.');
  const patch = {};
  if (args.grams !== undefined) {
    const grams = Math.round(positive(args.grams, MAX_ITEM_GRAMS, 'grams') * 10) / 10;
    if (!(num(entry.grams) > 0)) fail('Dieser Eintrag hat keine Grammangabe (Schnelleintrag).');
    // like the chat's update proposals: grams, quantity and nutrients scale by one factor
    const factor = grams / entry.grams;
    patch.grams = grams;
    patch.quantity = WEIGHT_UNITS[entry.unit]
      ? grams
      : Math.round(num(entry.quantity) * factor * 100) / 100;
    patch.nutrients = roundNutrients(multiplyNutrients(entry.nutrients || {}, factor));
  }
  if (args.name !== undefined) {
    const name = typeof args.name === 'string' ? args.name.trim().slice(0, 120) : '';
    if (!name) fail('name darf nicht leer sein.');
    patch.name = name;
  }
  if (args.date !== undefined || args.time !== undefined) {
    const when = whenArgs(
      {
        date: args.date !== undefined ? args.date : entry.date,
        time: args.time !== undefined ? args.time : ctx.localTime(num(entry.logged_at)),
      },
      ctx,
    );
    patch.date = when.date;
    patch.logged_at = when.logged_at;
  }
  if (Object.keys(patch).length === 0)
    fail('Nichts zu ändern: grams, name, date oder time angeben.');
  patch.modified_at = nextModifiedAt(entry.modified_at, ctx.nowMs);
  const saved = ctx.transaction((w) => w.saveEntry(Object.assign({}, entry, patch)));
  return { status: 'gespeichert', entry: entryOut(saved, ctx) };
}

const TARGET_KEYS = ['kcal', 'protein_g', 'carbs_g', 'fat_g', 'fibre_g'];

/**
 * set_targets: the same checks as the chat's propose_targets, written like the app does it
 * (new general `targets` version valid from today, profile fields updated, ADR-NNNN).
 */
function setTargets(args, ctx) {
  for (const k of Object.keys(args)) {
    const v = args[k];
    if (
      v !== null &&
      v !== undefined &&
      TARGET_KEYS.concat(['pace_kg_week', 'target_weight_kg']).indexOf(k) >= 0
    ) {
      if (typeof v !== 'number' || !isFinite(v)) fail(k + ' muss eine Zahl sein.');
    }
  }
  const checked = lib('chat.js').checkTargetsChange(args, ctx);
  if (checked.error) fail(checked.error + '.');
  const profile = ctx.load.profile();
  const profilePatch = checked.profile;
  const changesProfile = Object.keys(profilePatch).length > 0;
  if (changesProfile && !(profile && profile.id)) {
    fail('Kein Profil gefunden. Richte Sumlife zuerst in der App ein.');
  }
  const before = checked.before;
  const values = {};
  for (const k of TARGET_KEYS) {
    values[k] = checked.targets[k] !== undefined ? checked.targets[k] : before[k];
  }
  const changesTargets = Object.keys(checked.targets).length > 0;
  const saved = ctx.transaction((w) => {
    const out = {};
    if (changesTargets) {
      out.target = w.saveTarget(
        newRecord(
          {
            valid_from: ctx.today,
            kcal: values.kcal,
            protein_g: values.protein_g,
            carbs_g: values.carbs_g,
            fat_g: values.fat_g,
            fibre_g: values.fibre_g,
            day_type: 'all',
          },
          ctx,
        ),
      );
    }
    if (changesProfile) {
      out.profile = w.saveProfile(
        Object.assign({}, profile, profilePatch, {
          modified_at: nextModifiedAt(profile.modified_at, ctx.nowMs),
        }),
      );
    }
    return out;
  });
  // reported with the tool's argument names (activity_level, like get_profile)
  const changed = Object.assign({}, profilePatch, checked.targets);
  const shownBefore = Object.assign({}, before, { activity_level: before.activity || null });
  if (changed.activity !== undefined) changed.activity_level = changed.activity;
  delete changed.activity;
  delete shownBefore.activity;
  const result = { status: 'gespeichert', changed: changed, before: shownBefore };
  if (saved.profile) {
    result.profile = {
      goal: saved.profile.goal || '',
      pace_kg_week: num(saved.profile.pace_kg_week),
      target_weight_kg: num(saved.profile.target_weight_kg) || null,
      activity_level: saved.profile.activity || null,
    };
  }
  if (saved.target) {
    result.targets = { all: Object.assign({ valid_from: saved.target.valid_from }, values) };
  }
  return result;
}

// ---------------------------------------------------------------- JSON-RPC

function rpcError(id, code, message, data) {
  const error = { code: code, message: message };
  if (data !== undefined) error.data = data;
  return { jsonrpc: '2.0', id: id === undefined ? null : id, error: error };
}

function rpcResult(id, result) {
  return { jsonrpc: '2.0', id: id, result: result };
}

function negotiateVersion(requested) {
  return PROTOCOL_VERSIONS.indexOf(requested) >= 0 ? requested : LATEST_PROTOCOL_VERSION;
}

/**
 * Tools visible to a token scope ("read" tokens never see write tools). Tools that need an
 * optional integration (`requires`, e.g. Mealie) are listed only when `features` has it on.
 */
function toolsFor(scope, features) {
  return TOOLS.filter((t) => scope === 'write' || !t.write)
    .filter((t) => !t.requires || !!(features && features[t.requires]))
    .map((t) => ({
      name: t.name,
      title: t.title,
      description: t.description,
      inputSchema: t.inputSchema,
      annotations: Object.assign({ title: t.title }, t.annotations),
    }));
}

function toolResult(value, isError) {
  const result = {
    content: [{ type: 'text', text: JSON.stringify(value) }],
    structuredContent: value,
  };
  if (isError) result.isError = true;
  return result;
}

/**
 * Runs a tool. `session.context()` builds the tool context lazily (only tools/call needs data).
 * Unknown tools are protocol errors; everything else becomes a tool result.
 */
function callTool(params, session) {
  const name = params && typeof params.name === 'string' ? params.name : '';
  const tool = Object.prototype.hasOwnProperty.call(TOOLS_BY_NAME, name)
    ? TOOLS_BY_NAME[name]
    : null;
  if (!tool) return { error: { code: INVALID_PARAMS, message: 'Unknown tool: ' + name } };
  const args = params.arguments === undefined || params.arguments === null ? {} : params.arguments;
  if (!isObject(args))
    return { result: toolResult({ error: 'arguments muss ein Objekt sein.' }, true) };
  if (tool.requires && !(session.features && session.features[tool.requires])) {
    return {
      result: toolResult({ error: 'Mealie ist auf diesem Server nicht eingerichtet.' }, true),
    };
  }
  if (tool.write && session.scope !== 'write') {
    return {
      result: toolResult(
        { error: 'Dieses Token darf nur lesen. Erstelle in Sumlife ein Token mit Schreibrecht.' },
        true,
      ),
    };
  }
  try {
    const ctx = session.context();
    return { result: toolResult(tool.run(args, ctx), false) };
  } catch (err) {
    if (err instanceof ToolError) return { result: toolResult({ error: err.message }, true) };
    if (session.log) session.log(name, err);
    return { result: toolResult({ error: 'Interner Fehler im Werkzeug ' + name + '.' }, true) };
  }
}

/**
 * Handles one parsed JSON-RPC message. Returns the response object, or null for notifications
 * and client responses (HTTP 202 without body).
 */
function handleMessage(msg, session) {
  if (Array.isArray(msg))
    return rpcError(null, INVALID_REQUEST, 'Batch requests are not supported');
  if (!isObject(msg) || msg.jsonrpc !== '2.0') {
    return rpcError(isObject(msg) ? msg.id : null, INVALID_REQUEST, 'Invalid Request');
  }
  const hasId = Object.prototype.hasOwnProperty.call(msg, 'id') && msg.id !== null;
  if (typeof msg.method !== 'string') {
    // a response from the client (we never send requests) or garbage without a method
    if (!hasId || 'result' in msg || 'error' in msg) return null;
    return rpcError(msg.id, INVALID_REQUEST, 'Invalid Request');
  }
  if (!hasId) return null; // notification (notifications/initialized, cancelled, …)
  if (typeof msg.id !== 'string' && typeof msg.id !== 'number') {
    return rpcError(null, INVALID_REQUEST, 'Invalid Request: id must be a string or number');
  }
  const params = msg.params === undefined ? {} : msg.params;
  if (!isObject(params)) return rpcError(msg.id, INVALID_PARAMS, 'params must be an object');
  switch (msg.method) {
    case 'initialize':
      return rpcResult(msg.id, {
        protocolVersion: negotiateVersion(params.protocolVersion),
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVER_INFO,
        instructions: INSTRUCTIONS,
      });
    case 'ping':
      return rpcResult(msg.id, {});
    case 'tools/list':
      return rpcResult(msg.id, { tools: toolsFor(session.scope, session.features) });
    case 'tools/call': {
      const out = callTool(params, session);
      return out.error
        ? rpcError(msg.id, out.error.code, out.error.message)
        : rpcResult(msg.id, out.result);
    }
    case 'resources/list':
      return rpcResult(msg.id, { resources: [] });
    case 'prompts/list':
      return rpcResult(msg.id, { prompts: [] });
    default:
      return rpcError(msg.id, METHOD_NOT_FOUND, 'Method not found: ' + msg.method);
  }
}

/**
 * Handles a raw POST body. Returns `{ status, body }` (body null = no content). Parse errors are
 * JSON-RPC errors with HTTP 400.
 */
function handleBody(raw, session) {
  let msg;
  try {
    msg = JSON.parse(String(raw || ''));
  } catch {
    return { status: 400, body: rpcError(null, PARSE_ERROR, 'Parse error') };
  }
  const response = handleMessage(msg, session);
  if (response === null) return { status: 202, body: null };
  const invalid = response.error && response.error.code === INVALID_REQUEST;
  return { status: invalid ? 400 : 200, body: response };
}

// ---------------------------------------------------------------- tokens and HTTP checks

/** The token from an `Authorization: Bearer …` header, or '' (any other scheme, empty, …). */
function bearerToken(header) {
  const m = /^Bearer\s+(\S+)\s*$/i.exec(String(header || ''));
  return m ? m[1] : '';
}

/** Only Sumlife access tokens are accepted (PocketBase auth tokens look different). */
function isTokenFormat(token) {
  return TOKEN_RE.test(String(token || ''));
}

function newToken(randomString) {
  return TOKEN_PREFIX + randomString(TOKEN_RANDOM_LENGTH, TOKEN_ALPHABET);
}

function tokenDisplayPrefix(token) {
  return token.slice(0, TOKEN_PREFIX.length + 4) + '…';
}

const TOKEN_ERRORS = {
  name: 'Bitte gib einen Namen ein (höchstens 60 Zeichen).',
  scope: 'Bitte wähle „Nur lesen“ oder „Lesen und schreiben“.',
  too_many: 'Du hast schon ' + MAX_TOKENS_PER_USER + ' Tokens. Widerrufe zuerst ein altes.',
};

/** Validates `{ name, scope, tz? }` of POST /api/sumlife/mcp-tokens. */
function validateTokenCreate(body) {
  if (!isObject(body)) return { ok: false, field: 'name', code: 'name' };
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (!name || name.length > 60) return { ok: false, field: 'name', code: 'name' };
  if (body.scope !== 'read' && body.scope !== 'write') {
    return { ok: false, field: 'scope', code: 'scope' };
  }
  const tz = typeof body.tz === 'string' && body.tz.length <= 100 ? body.tz : '';
  return { ok: true, value: { name: name, scope: body.scope, tz: tz } };
}

/** Origin of a URL ("https://host[:port]"), or '' when it is not an http(s) URL. */
function originOf(url) {
  const m = /^(https?):\/\/([^/?#]+)/i.exec(String(url || ''));
  return m ? m[1].toLowerCase() + '://' + m[2].toLowerCase() : '';
}

/**
 * Origin check (MCP transport spec, DNS rebinding): requests without Origin (CLI/agent clients)
 * pass; browser requests only from the app's own origin(s).
 */
function isAllowedOrigin(origin, allowed) {
  if (origin === undefined || origin === null || origin === '') return true;
  const o = originOf(origin);
  if (!o) return false;
  for (const a of allowed) if (a && originOf(a) === o) return true;
  return false;
}

/** Whether to store `last_used` again (at most once a minute, saves writes). */
function shouldTouch(lastUsedMs, nowMs) {
  return !(lastUsedMs > 0) || nowMs - lastUsedMs >= 60000;
}

module.exports = {
  PROTOCOL_VERSIONS,
  LATEST_PROTOCOL_VERSION,
  SERVER_INFO,
  INSTRUCTIONS,
  MAX_RANGE_DAYS,
  MAX_WEIGHT_DAYS,
  MAX_LIST_ENTRIES,
  MAX_LOG_ITEMS,
  MAX_DELETE_IDS,
  MAX_TOKENS_PER_USER,
  DEFAULT_RATE_LIMIT_PER_MINUTE,
  TOKEN_ERRORS,
  UNAUTHORIZED,
  RATE_LIMITED,
  TOOLS,
  toolsFor,
  handleMessage,
  handleBody,
  rpcError,
  bearerToken,
  isTokenFormat,
  newToken,
  tokenDisplayPrefix,
  validateTokenCreate,
  originOf,
  isAllowedOrigin,
  shouldTouch,
  localToMs,
  // record builders (parity with packages/shared, tested in server/tests/mcp.test.ts)
  buildFoodEntry,
  buildAiEntry,
  aiFoodFields,
  aiFoodKey,
  entriesFromTemplate,
  portionEntry,
  roundNutrients,
  multiplyNutrients,
  nextModifiedAt,
};
