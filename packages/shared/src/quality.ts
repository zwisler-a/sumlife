/**
 * Food-quality feedback for the "Keine Zahlen" mode (NUT-8, T12). Simple, explainable rules:
 * vegetables/fruit, protein and fibre are good; sugar and salt should stay low. Results carry a
 * level only — the UI phrases them without numbers.
 */
import { MICRO_REFERENCES } from './micros';
import { multiplyNutrients, sumNutrients } from './nutrition';
import type { NutrientSet } from './types';

export type QualityKind = 'veg' | 'protein' | 'fibre' | 'sugar' | 'salt';
export type QualityLevel = 'good' | 'ok' | 'improve';
export type QualityItem = { kind: QualityKind; level: QualityLevel };

/** Thresholds (per day). good/ok are lower bounds for veg/protein/fibre, upper bounds otherwise. */
export const QUALITY_RULES = {
  /** portions (entries) of vegetables or fruit */
  veg: { good: 3, ok: 1 },
  /** share of the protein target (or of the energy, when no target) */
  protein: { good: 0.8, ok: 0.5, energyShareGood: 0.18, energyShareOk: 0.12 },
  /** share of the fibre target (default 30 g) */
  fibre: { good: 0.8, ok: 0.5 },
  /** grams */
  sugar: { good: MICRO_REFERENCES.sugar_g.value, ok: MICRO_REFERENCES.sugar_g.value * 1.5 },
  salt: { good: MICRO_REFERENCES.salt_g.value, ok: MICRO_REFERENCES.salt_g.value * (4 / 3) },
} as const;

const VEG_WORDS = [
  'gemüse',
  'salat',
  'tomate',
  'gurke',
  'paprika',
  'brokkoli',
  'karotte',
  'möhre',
  'spinat',
  'zucchini',
  'kohl',
  'aubergine',
  'pilz',
  'champignon',
  'spargel',
  'lauch',
  'zwiebel',
  'kürbis',
  'rote bete',
  'radieschen',
  'sellerie',
  'fenchel',
  'rucola',
  'bohne',
  'linse',
  'erbse',
  'avocado',
  'obst',
  'apfel',
  'banane',
  'birne',
  'beere',
  'orange',
  'mandarine',
  'kiwi',
  'traube',
  'ananas',
  'mango',
  'pfirsich',
  'kirsche',
  'pflaume',
  'melone',
  'grapefruit',
];

/** Products that contain such a word but are no vegetable/fruit portion. */
const NOT_VEG_WORDS = [
  'saft',
  'schorle',
  'limo',
  'kuchen',
  'torte',
  'strudel',
  'chips',
  'gummi',
  'ketchup',
  'eis',
  'marmelade',
  'konfitüre',
  'kohlenhydrat',
];

/** Whether an entry name looks like a portion of vegetables or fruit. */
export function isVegOrFruit(name: string): boolean {
  const n = name.toLocaleLowerCase('de-DE');
  if (NOT_VEG_WORDS.some((w) => n.includes(w))) return false;
  return VEG_WORDS.some((w) => n.includes(w));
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
 * the logged days).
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

type QualityEntry = { name: string; nutrients: NutrientSet; deleted?: boolean; date?: string };

/** Feedback for one day's entries; empty when nothing is logged. */
export function dayQuality(
  entries: readonly QualityEntry[],
  target?: QualityTargets,
): QualityItem[] {
  const active = entries.filter((e) => !e.deleted);
  if (active.length === 0) return [];
  const totals = sumNutrients(active.map((e) => e.nutrients));
  const veg = active.filter((e) => isVegOrFruit(e.name)).length;
  return rateQuality(totals, veg, target);
}

/** Feedback for several days: daily averages over the days with entries. */
export function periodQuality(
  entries: readonly (QualityEntry & { date: string })[],
  target?: QualityTargets,
): QualityItem[] {
  const active = entries.filter((e) => !e.deleted);
  const days = new Set(active.map((e) => e.date)).size;
  if (days === 0) return [];
  const totals = sumNutrients(active.map((e) => e.nutrients));
  const perDay = multiplyNutrients(totals, 1 / days);
  const veg = active.filter((e) => isVegOrFruit(e.name)).length / days;
  return rateQuality(perDay, veg, target);
}
