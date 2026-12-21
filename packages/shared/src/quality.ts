/**
 * Food-quality feedback for the "Keine Zahlen" mode (NUT-8, T12) and the Heute tips (ADR-0073).
 * Simple, explainable rules: vegetables/fruit, protein and fibre are good; sugar and salt should
 * stay low. Results carry a level only — the UI phrases them without numbers.
 *
 * Vegetables/fruit are counted by amount (ADR pending-veg-portions): 100 g of vegetables or fruit
 * are one portion; dishes that contain vegetables besides a main component count a third of their
 * weight.
 */
import { MICRO_REFERENCES } from './micros';
import { multiplyNutrients, sumNutrients } from './nutrition';
import type { NutrientSet, Unit } from './types';

export type QualityKind = 'veg' | 'protein' | 'fibre' | 'sugar' | 'salt';
export type QualityLevel = 'good' | 'ok' | 'improve';
export type QualityItem = { kind: QualityKind; level: QualityLevel };

/** Thresholds (per day). good/ok are lower bounds for veg/protein/fibre, upper bounds otherwise. */
export const QUALITY_RULES = {
  /**
   * Portions of vegetables or fruit (one portion = `portionGrams`); good = WHO's 400 g a day.
   * `mixedShare`: share of a mixed dish's weight that counts („Hähnchen mit Brokkoli und Reis“).
   * `drinkMaxPortions`: a drink (unit ml) such as a smoothie counts at most this much.
   */
  veg: { good: 4, ok: 2, portionGrams: 100, mixedShare: 1 / 3, drinkMaxPortions: 1 },
  /** share of the protein target (or of the energy, when no target) */
  protein: { good: 0.8, ok: 0.5, energyShareGood: 0.18, energyShareOk: 0.12 },
  /** share of the fibre target (default 30 g) */
  fibre: { good: 0.8, ok: 0.5 },
  /** grams of sugar, without the sugar of whole vegetables and fruit (WHO free sugars) */
  sugar: { good: MICRO_REFERENCES.sugar_g.value, ok: MICRO_REFERENCES.sugar_g.value * 1.5 },
  salt: { good: MICRO_REFERENCES.salt_g.value, ok: MICRO_REFERENCES.salt_g.value * (4 / 3) },
} as const;

/** Stems of vegetables and fruit; they match anywhere in a word („Blattsalat“, „Rosenkohl“). */
const VEG_STEMS = [
  'gemüse',
  'salat',
  'tomate',
  'gurke',
  'paprika',
  'brokkoli',
  'broccoli',
  'karotte',
  'möhre',
  'spinat',
  'zucchini',
  'kohl',
  'wirsing',
  'mangold',
  'aubergine',
  'pilz',
  'champignon',
  'spargel',
  'lauch',
  'porree',
  'zwiebel',
  'kürbis',
  'bete',
  'beete',
  'rübe',
  'pastinake',
  'rettich',
  'radieschen',
  'sellerie',
  'fenchel',
  'rucola',
  'chicorée',
  'endivie',
  'kresse',
  'artischocke',
  'okra',
  'pakchoi',
  'mais',
  'bohne',
  'linse',
  'erbse',
  'edamame',
  'süßkartoffel',
  'avocado',
  'olive',
  'obst',
  'apfel',
  'äpfel',
  'banane',
  'birne',
  'beere',
  'orange',
  'mandarine',
  'clementine',
  'zitrone',
  'limette',
  'limone',
  'kiwi',
  'traube',
  'ananas',
  'mango',
  'papaya',
  'pfirsich',
  'nektarine',
  'aprikose',
  'kirsche',
  'pflaume',
  'zwetschge',
  'melone',
  'grapefruit',
  'feige',
  'rhabarber',
  'physalis',
  'maracuja',
  'litschi',
  'quitte',
];

/** Dishes that are vegetables without naming one. */
const VEG_DISHES = ['ratatouille', 'gazpacho', 'minestrone', 'guacamole'];
/** Dishes with a good share of vegetables besides a main component. */
const MIXED_DISHES = ['chili con carne', 'chili sin carne', 'bolognese', 'shakshuka'];

/**
 * Endings („Köpfe“ of German compounds) that make a word a product rather than a portion of
 * vegetables or fruit: „Apfelsaft“, „Tomatenmark“, „Gemüsebrühe“, „Traubenzucker“. A plural or
 * linking ending (-n, -en, -e, -s) is allowed. Such a word counts as a main component, so
 * „Joghurt mit Erdbeeren“ is a mixed dish and „Erdbeerjoghurt“ no vegetable at all.
 */
const PRODUCT_HEADS = [
  'saft',
  'schorle',
  'limo',
  'limonade',
  'kuchen',
  'torte',
  'strudel',
  'chips',
  'gummi',
  'ketchup',
  'marmelade',
  'konfitüre',
  'gelee',
  'zucker',
  'mark',
  'brühe',
  'fond',
  'essig',
  'öl',
  'sirup',
  'pulver',
  'aroma',
  'gewürz',
  'joghurt',
  'jogurt',
  'quark',
  'skyr',
  'pudding',
  'müsli',
  'riegel',
  'bonbon',
  'schokolade',
  'praline',
  'likör',
  'wein',
  'tee',
  'kern',
  'stärke',
  'mehl',
  'grieß',
  'flocke',
  'waffel',
  'keks',
  'cracker',
  'kaffee',
];
const PRODUCT_HEAD_RE = new RegExp(`(${PRODUCT_HEADS.join('|')})(n|en|e|s)?$`);

/** Words that contain a stem by accident and mean nothing countable („trübe“ has „rübe“). */
const IGNORED_WORDS = ['kohlenhydrat', 'obstler', 'popcorn', 'trüb'];

/** Main components (starch, meat, fish, egg, cheese, tofu) that make a dish mixed. */
const MAIN_PATTERNS = [
  /(^|[^pk])reis/, // not „Preiselbeeren“, „Kreis“
  /nudel/,
  /pasta/,
  /spaghetti/,
  /penne/,
  /tagliatelle/,
  /gnocchi/,
  /lasagne/,
  /pizza/,
  /burger/,
  /wrap/,
  /sandwich/,
  /brot/,
  /brötchen/,
  /toast/,
  /baguette/,
  /auflauf/,
  /gratin/,
  /risotto/,
  /quiche/,
  /couscous/,
  /bulgur/,
  /quinoa/,
  /(^|[^ß])kartoffel/, // not „Süßkartoffel“
  /pommes/,
  /fleisch/,
  /hähnchen/,
  /hühnchen/,
  /huhn/,
  /pute/,
  /geflügel/,
  /hack/,
  /rind/,
  /schwein/,
  /wurst/,
  /würst/,
  /schinken/,
  /speck/,
  /salami/,
  /fisch/,
  /lachs/,
  /garnele/,
  /shrimp/,
  /krabbe/,
  /^eier?$/,
  /rührei/,
  /spiegelei/,
  /omelett/,
  /käse/,
  /mozzarella/,
  /feta/,
  /halloumi/,
  /tofu/,
];

/** Ice cream („Erdbeereis“, „Eis“), but not rice („Milchreis“) or „Eisbergsalat“. */
function isIceCream(word: string): boolean {
  if (!word.endsWith('eis')) return false;
  return word === 'eis' || word.endsWith('beereis') || !word.endsWith('reis');
}

function isProduct(word: string): boolean {
  return isIceCream(word) || PRODUCT_HEAD_RE.test(word);
}

function isMain(word: string): boolean {
  return MAIN_PATTERNS.some((p) => p.test(word));
}

function normalizedWords(name: string): string[] {
  const words = name
    .toLocaleLowerCase('de-DE')
    .replace(/pak choi/g, 'pakchoi')
    .split(/[^a-zäöüßéè]+/)
    .filter(Boolean);
  // A product word written apart belongs to the word before: „Erdbeer Joghurt“, „Apfel Saft“.
  const merged: string[] = [];
  for (const word of words) {
    const last = merged.length - 1;
    if (last >= 0 && isProduct(word) && !isMain(word)) merged[last] += word;
    else merged.push(word);
  }
  return merged;
}

/**
 * How an entry name counts towards vegetables and fruit: `veg` (all of it), `mixed` (a dish with
 * vegetables besides a main component; a share of it counts) or `none`.
 */
export type VegKind = 'veg' | 'mixed' | 'none';

export function vegKind(name: string): VegKind {
  const phrase = name.toLocaleLowerCase('de-DE');
  if (MIXED_DISHES.some((d) => phrase.includes(d))) return 'mixed';
  let veg = VEG_DISHES.some((d) => phrase.includes(d));
  let main = false;
  for (const word of normalizedWords(name)) {
    if (IGNORED_WORDS.some((w) => word.includes(w))) continue;
    if (isProduct(word)) {
      main = true;
      continue;
    }
    const wordIsMain = isMain(word);
    const stems = VEG_STEMS.filter((s) => word.includes(s));
    // „Nudelsalat“, „Wurstsalat“: a salad of a main component is no vegetable salad
    const vegStems = wordIsMain ? stems.filter((s) => s !== 'salat') : stems;
    if (wordIsMain) main = true;
    if (vegStems.length > 0) veg = true;
  }
  if (!veg) return 'none';
  return main ? 'mixed' : 'veg';
}

/** Whether an entry name looks like (or contains) vegetables or fruit. */
export function isVegOrFruit(name: string): boolean {
  return vegKind(name) !== 'none';
}

type QualityEntry = {
  name: string;
  nutrients: NutrientSet;
  deleted?: boolean;
  date?: string;
  /** Weight of the entry; 0 or missing = unknown (e.g. a Schnell-Eintrag). */
  grams?: number;
  unit?: Unit;
};

/**
 * Portions of vegetables and fruit in one entry: grams / 100, a third of that for mixed dishes,
 * a drink at most one portion. An entry without a known weight counts as one portion.
 */
export function vegPortions(entry: Pick<QualityEntry, 'name' | 'grams' | 'unit'>): number {
  const kind = vegKind(entry.name);
  if (kind === 'none') return 0;
  const r = QUALITY_RULES.veg;
  const grams = entry.grams ?? 0;
  if (!(grams > 0)) return 1;
  const portions = (grams * (kind === 'mixed' ? r.mixedShare : 1)) / r.portionGrams;
  return entry.unit === 'ml' ? Math.min(portions, r.drinkMaxPortions) : portions;
}

/** Sugar of whole vegetables and fruit (not juices or smoothies) is no free sugar (WHO). */
function wholeFruitSugar(entry: QualityEntry): number {
  return entry.unit !== 'ml' && vegKind(entry.name) === 'veg' ? entry.nutrients.sugar_g : 0;
}

function atLeast(value: number, good: number, ok: number): QualityLevel {
  return value >= good ? 'good' : value >= ok ? 'ok' : 'improve';
}

function atMost(value: number, good: number, ok: number): QualityLevel {
  return value <= good ? 'good' : value <= ok ? 'ok' : 'improve';
}

export type QualityTargets = { protein_g?: number; fibre_g?: number };

/**
 * Rates per-day values. `vegPortions` and `totals` are per day (for a week: daily averages over
 * the logged days). `totals.sugar_g` is the free sugar (see `dayQuality`).
 */
export function rateQuality(
  totals: NutrientSet,
  vegPortions: number,
  target?: QualityTargets,
): QualityItem[] {
  const r = QUALITY_RULES;
  let protein: QualityLevel;
  if (target?.protein_g && target.protein_g > 0) {
    protein = atLeast(totals.protein_g / target.protein_g, r.protein.good, r.protein.ok);
  } else {
    const share = totals.kcal > 0 ? (totals.protein_g * 4) / totals.kcal : 0;
    protein = atLeast(share, r.protein.energyShareGood, r.protein.energyShareOk);
  }
  const fibreTarget =
    target?.fibre_g && target.fibre_g > 0 ? target.fibre_g : MICRO_REFERENCES.fibre_g.value;
  return [
    { kind: 'veg', level: atLeast(vegPortions, r.veg.good, r.veg.ok) },
    { kind: 'protein', level: protein },
    { kind: 'fibre', level: atLeast(totals.fibre_g / fibreTarget, r.fibre.good, r.fibre.ok) },
    { kind: 'sugar', level: atMost(totals.sugar_g, r.sugar.good, r.sugar.ok) },
    { kind: 'salt', level: atMost(totals.salt_g, r.salt.good, r.salt.ok) },
  ];
}

/** Rates entries as daily averages over `days`: free sugar, vegetable portions by amount. */
function rateEntries(
  active: readonly QualityEntry[],
  days: number,
  target?: QualityTargets,
): QualityItem[] {
  const totals = sumNutrients(active.map((e) => e.nutrients));
  const fruitSugar = active.reduce((sum, e) => sum + wholeFruitSugar(e), 0);
  const free = { ...totals, sugar_g: Math.max(0, totals.sugar_g - fruitSugar) };
  const perDay = days === 1 ? free : multiplyNutrients(free, 1 / days);
  const veg = active.reduce((sum, e) => sum + vegPortions(e), 0) / days;
  return rateQuality(perDay, veg, target);
}

/** Feedback for one day's entries; empty when nothing is logged. */
export function dayQuality(
  entries: readonly QualityEntry[],
  target?: QualityTargets,
): QualityItem[] {
  const active = entries.filter((e) => !e.deleted);
  if (active.length === 0) return [];
  return rateEntries(active, 1, target);
}

/** Feedback for several days: daily averages over the days with entries. */
export function periodQuality(
  entries: readonly (QualityEntry & { date: string })[],
  target?: QualityTargets,
): QualityItem[] {
  const active = entries.filter((e) => !e.deleted);
  const days = new Set(active.map((e) => e.date)).size;
  if (days === 0) return [];
  return rateEntries(active, days, target);
}
