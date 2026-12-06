/**
 * Recipe import from a URL (DB-6, T16). The server fetches the page and returns the schema.org
 * Recipe as a draft (name, yield, ingredient lines). The client parses each ingredient line into
 * quantity, unit and name, searches a matching food and converts the amount to grams; the user
 * confirms every match before the recipe is saved.
 */
import { z } from 'zod';

export const recipeUrlImportResponseSchema = z.object({
  name: z.string(),
  yield_servings: z.number().int().positive(),
  ingredients: z.array(z.string()),
  source_url: z.string(),
  image_url: z.string().default(''),
});
export type RecipeUrlImportResponse = z.infer<typeof recipeUrlImportResponseSchema>;

/** Normalised unit keys. `null` = no unit (a count like "3 Eier"). */
export type IngredientUnit =
  | 'g'
  | 'kg'
  | 'mg'
  | 'ml'
  | 'cl'
  | 'dl'
  | 'l'
  | 'el'
  | 'tl'
  | 'prise'
  | 'msp'
  | 'tasse'
  | 'oz'
  | 'lb'
  | 'piece';

export type ParsedIngredient = {
  text: string;
  quantity: number | null;
  unit: IngredientUnit | null;
  /** The ingredient name without amount, unit and notes in brackets. */
  name: string;
};

/** Grams per unit for units with a fixed conversion (ml counted as g, i.e. density 1). */
export const UNIT_GRAMS: Partial<Record<IngredientUnit, number>> = {
  g: 1,
  kg: 1000,
  mg: 0.001,
  ml: 1,
  cl: 10,
  dl: 100,
  l: 1000,
  el: 15,
  tl: 5,
  prise: 0.5,
  msp: 0.5,
  tasse: 240,
  oz: 28.35,
  lb: 453.6,
};

/** Unit words (lowercase, without trailing dot) → unit key. Longest match wins. */
const UNIT_WORDS: Record<string, IngredientUnit> = {
  g: 'g',
  gr: 'g',
  gramm: 'g',
  gram: 'g',
  grams: 'g',
  kg: 'kg',
  kilo: 'kg',
  kilogramm: 'kg',
  mg: 'mg',
  ml: 'ml',
  milliliter: 'ml',
  cl: 'cl',
  dl: 'dl',
  l: 'l',
  liter: 'l',
  litre: 'l',
  el: 'el',
  esslöffel: 'el',
  essl: 'el',
  tbsp: 'el',
  tablespoon: 'el',
  tablespoons: 'el',
  tl: 'tl',
  teelöffel: 'tl',
  teel: 'tl',
  tsp: 'tl',
  teaspoon: 'tl',
  teaspoons: 'tl',
  prise: 'prise',
  prisen: 'prise',
  pinch: 'prise',
  msp: 'msp',
  messerspitze: 'msp',
  tasse: 'tasse',
  tassen: 'tasse',
  cup: 'tasse',
  cups: 'tasse',
  oz: 'oz',
  ounce: 'oz',
  ounces: 'oz',
  lb: 'lb',
  lbs: 'lb',
  pound: 'lb',
  pounds: 'lb',
  stück: 'piece',
  stk: 'piece',
  st: 'piece',
  zehe: 'piece',
  zehen: 'piece',
  scheibe: 'piece',
  scheiben: 'piece',
  dose: 'piece',
  dosen: 'piece',
  packung: 'piece',
  packungen: 'piece',
  pck: 'piece',
  pkg: 'piece',
  päckchen: 'piece',
  bund: 'piece',
  becher: 'piece',
  glas: 'piece',
  knolle: 'piece',
  kopf: 'piece',
  piece: 'piece',
  pieces: 'piece',
  clove: 'piece',
  cloves: 'piece',
  slice: 'piece',
  slices: 'piece',
};

const FRACTIONS: Record<string, number> = {
  '½': 0.5,
  '⅓': 1 / 3,
  '⅔': 2 / 3,
  '¼': 0.25,
  '¾': 0.75,
  '⅕': 0.2,
  '⅛': 0.125,
};

const NUM = String.raw`\d+(?:[.,]\d+)?`;
const FRAC_CHARS = Object.keys(FRACTIONS).join('');
/** "1 1/2", "1½", "1 ½", "1/2", "½", "1,5", "2-3", "2 – 3" */
const QUANTITY_RE = new RegExp(
  String.raw`^(?:(${NUM})\s*([${FRAC_CHARS}])|(${NUM})\s+(\d+)\s*/\s*(\d+)|(\d+)\s*/\s*(\d+)|([${FRAC_CHARS}])|(${NUM})(?:\s*[-–]\s*(${NUM}))?)`,
);

function num(value: string): number {
  return Number(value.replace(',', '.'));
}

function readQuantity(text: string): { quantity: number; rest: string } | null {
  const m = QUANTITY_RE.exec(text);
  if (!m) return null;
  let quantity: number;
  if (m[1] !== undefined) quantity = num(m[1]) + FRACTIONS[m[2]!]!;
  else if (m[3] !== undefined) quantity = num(m[3]) + Number(m[4]) / Number(m[5]);
  else if (m[6] !== undefined) quantity = Number(m[6]) / Number(m[7]);
  else if (m[8] !== undefined) quantity = FRACTIONS[m[8]]!;
  else if (m[10] !== undefined) quantity = (num(m[9]!) + num(m[10])) / 2;
  else quantity = num(m[9]!);
  if (!Number.isFinite(quantity) || quantity <= 0) return null;
  return { quantity, rest: text.slice(m[0].length).trim() };
}

function readUnit(text: string): { unit: IngredientUnit; rest: string } | null {
  const m = /^([a-zA-ZäöüÄÖÜß]+)\.?(?=\s|$|,)/.exec(text);
  if (!m) return null;
  const unit = UNIT_WORDS[m[1]!.toLowerCase()];
  if (!unit) return null;
  return { unit, rest: text.slice(m[0].length).trim() };
}

/** Cleans a name: notes in brackets and text after a comma removed ("Zwiebel, gewürfelt"). */
export function cleanIngredientName(name: string): string {
  return name
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\[[^\]]*\]/g, ' ')
    .split(/,|;| - /)[0]!
    .replace(/^(?:von|vom|of)\s+/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Parses an ingredient line such as "200 g Mehl", "1/2 TL Salz", "3 Eier", "Salz". */
export function parseIngredientLine(text: string): ParsedIngredient {
  const line = text.replace(/\s+/g, ' ').trim();
  // "200g Mehl" → "200 g Mehl"
  const spaced = line.replace(/^(\d+(?:[.,]\d+)?)([a-zA-Zä]+\.?)(?=\s)/, '$1 $2');
  const q = readQuantity(spaced);
  if (!q) return { text: line, quantity: null, unit: null, name: cleanIngredientName(line) };
  const u = readUnit(q.rest);
  const rest = u ? u.rest : q.rest;
  return {
    text: line,
    quantity: q.quantity,
    unit: u ? u.unit : null,
    name: cleanIngredientName(rest) || cleanIngredientName(line),
  };
}

/**
 * Grams of a parsed ingredient. Fixed units convert directly; counts and pieces use the food's
 * first serving (e.g. "1 Ei (60 g)"). null when the amount is unknown — the user enters it.
 */
export function ingredientGrams(
  parsed: Pick<ParsedIngredient, 'quantity' | 'unit'>,
  food?: { servings?: readonly { grams: number }[] | null } | null,
): number | null {
  if (parsed.quantity === null) return null;
  const fixed = parsed.unit ? UNIT_GRAMS[parsed.unit] : undefined;
  let grams: number | null = null;
  if (fixed !== undefined) grams = parsed.quantity * fixed;
  else {
    const serving = food?.servings?.find((s) => s.grams > 0);
    if (serving) grams = parsed.quantity * serving.grams;
  }
  if (grams === null || !(grams > 0)) return null;
  return grams < 10 ? Math.round(grams * 10) / 10 : Math.round(grams);
}
