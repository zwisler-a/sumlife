/**
 * Food search normalisation and ranking (T04), shared by the web client (offline search over
 * cached foods) and mirrored by server/pb_hooks/lib/search.js, which the `/foods/search` route
 * uses. The two implementations are checked for identical output in search.test.ts.
 */

const FOLD: Record<string, string> = {
  ä: 'ae',
  ö: 'oe',
  ü: 'ue',
  ß: 'ss',
  à: 'a',
  á: 'a',
  â: 'a',
  ã: 'a',
  å: 'a',
  æ: 'ae',
  ç: 'c',
  è: 'e',
  é: 'e',
  ê: 'e',
  ë: 'e',
  ì: 'i',
  í: 'i',
  î: 'i',
  ï: 'i',
  ñ: 'n',
  ò: 'o',
  ó: 'o',
  ô: 'o',
  õ: 'o',
  ø: 'o',
  œ: 'oe',
  ù: 'u',
  ú: 'u',
  û: 'u',
  ý: 'y',
  ÿ: 'y',
};
const PLAIN: Record<string, string> = { ä: 'a', ö: 'o', ü: 'u' };

function foldWith(text: string, table: Record<string, string>): string {
  const lower = (text ?? '').toLowerCase();
  let out = '';
  for (const ch of lower) out += table[ch] ?? FOLD[ch] ?? ch;
  return out
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/^ +| +$/g, '')
    .replace(/ +/g, ' ');
}

/** Lowercase, umlauts → ae/oe/ue, ß → ss, other diacritics stripped, punctuation → space. */
export function foldSearchText(text: string): string {
  return foldWith(text, {});
}

/** Like foldSearchText() but ä/ö/ü → a/o/u. */
export function foldSearchTextPlain(text: string): string {
  return foldWith(text, PLAIN);
}

function tokens(text: string): string[] {
  return text ? text.split(' ').filter((t) => t.length > 0) : [];
}

function unique(list: readonly string[]): string[] {
  return [...new Set(list.filter((x) => x.length > 0))];
}

/** Normalised `foods.search_text`: name + brand + extra keywords in both umlaut spellings. */
export function buildSearchText(name: string, brand = '', extra = ''): string {
  const source = [name, brand, extra].join(' ');
  return unique([...tokens(foldSearchText(source)), ...tokens(foldSearchTextPlain(source))]).join(
    ' ',
  );
}

function dropTransliteration(text: string): string {
  return text.replace(/ae/g, 'a').replace(/oe/g, 'o').replace(/ue/g, 'u');
}

/** Normalised spellings of a query, most literal first ("Äpfel" → ["aepfel", "apfel"]). */
export function queryVariants(query: string): string[] {
  const folded = foldSearchText(query);
  if (!folded) return [];
  return unique([folded, foldSearchTextPlain(query), dropTransliteration(folded)]);
}

/** Distinct trigrams of all tokens with ≥ 3 characters (FTS5 candidate query). */
export function queryTrigrams(variants: readonly string[]): string[] {
  const grams: string[] = [];
  for (const variant of variants) {
    for (const token of tokens(variant)) {
      for (let i = 0; i + 3 <= token.length; i++) grams.push(token.slice(i, i + 3));
    }
  }
  return unique(grams);
}

/** Levenshtein distance; returns `max + 1` as soon as the distance exceeds `max`. */
export function editDistance(a: string, b: string, max: number): number {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev: number[] = [];
  for (let j = 0; j <= b.length; j++) prev.push(j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      const v = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + cost);
      cur.push(v);
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > max) return max + 1;
    prev = cur;
  }
  return prev[b.length]!;
}

/** How well one query token matches one document token (0..1). */
export function tokenScore(q: string, d: string): number {
  if (q === d) return 1;
  if (d.startsWith(q)) return 0.9;
  const max = q.length <= 3 ? 0 : q.length <= 5 ? 1 : 2;
  if (max > 0) {
    const full = editDistance(q, d, max);
    if (full <= max) return full === 1 ? 0.75 : 0.6;
  }
  if (q.length >= 3 && d.indexOf(q) > 0) return 0.6;
  if (max > 0 && d.length > q.length) {
    const prefix = editDistance(q, d.slice(0, q.length), max);
    if (prefix <= max) return prefix === 1 ? 0.55 : 0.45;
  }
  return 0;
}

/** Relevance of a food for a query; `variants` = queryVariants(query). 0 = no match. */
export function searchRelevance(
  variants: readonly string[],
  name: string,
  searchText: string,
): number {
  const docTokens = tokens(searchText ?? '');
  const nameVariants = unique([foldSearchText(name), foldSearchTextPlain(name)]);
  let best = 0;
  for (const variant of variants) {
    const qTokens = tokens(variant);
    if (qTokens.length === 0 || docTokens.length === 0) continue;
    let sum = 0;
    let missing = 0;
    for (const q of qTokens) {
      let top = 0;
      for (const d of docTokens) {
        const s = tokenScore(q, d);
        if (s > top) top = s;
        if (top === 1) break;
      }
      if (top === 0) missing++;
      sum += top;
    }
    let score = sum / qTokens.length;
    if (missing > 0) score *= Math.pow(0.5, missing);
    for (const n of nameVariants) {
      if (n === variant) score += 0.5;
      else if (n.startsWith(variant + ' ')) score += 0.2;
      else if (n.startsWith(variant)) score += 0.1;
    }
    if (score > best) best = score;
  }
  if (best === 0) return 0;
  return best - Math.min(0.1, (name ?? '').length * 0.002);
}

export const SEARCH_BOOST_OWN = 20;
export const SEARCH_BOOST_RECENT = 10;
/** Exact, prefix or one-typo matches; only these are ordered by tier. */
export const SEARCH_STRONG_RELEVANCE = 0.7;
export const SEARCH_MIN_RELEVANCE = 0.3;

/**
 * Ranking: strong matches ordered own custom → recently used → catalog, then by relevance;
 * weak (fuzzy/substring) matches of any tier follow by relevance only.
 */
export function searchRankScore(relevance: number, own: boolean, recent: boolean): number {
  if (relevance < SEARCH_STRONG_RELEVANCE) return relevance;
  return relevance + (own ? SEARCH_BOOST_OWN : recent ? SEARCH_BOOST_RECENT : 1);
}

/** Client-side ranking of foods already in memory (e.g. cached in Dexie while offline). */
export function rankFoods<T extends { name_de: string; brand?: string; search_text?: string }>(
  query: string,
  foods: readonly T[],
  options: { isOwn?: (food: T) => boolean; isRecent?: (food: T) => boolean; limit?: number } = {},
): T[] {
  const variants = queryVariants(query);
  if (variants.length === 0) return [];
  const scored: { food: T; score: number }[] = [];
  for (const food of foods) {
    const text = food.search_text || buildSearchText(food.name_de, food.brand ?? '');
    const rel = searchRelevance(variants, food.name_de, text);
    if (rel < SEARCH_MIN_RELEVANCE) continue;
    scored.push({
      food,
      score: searchRankScore(
        rel,
        options.isOwn?.(food) ?? false,
        options.isRecent?.(food) ?? false,
      ),
    });
  }
  scored.sort((a, b) => b.score - a.score || a.food.name_de.localeCompare(b.food.name_de, 'de'));
  return scored.slice(0, options.limit ?? 20).map((s) => s.food);
}
