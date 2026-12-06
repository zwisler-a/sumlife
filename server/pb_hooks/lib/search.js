// Food search normalisation and ranking (T04). Plain CommonJS without PocketBase globals so the
// same file runs in the JSVM (hooks, migrations), in Node (server/scripts/import-usda.mjs) and in
// the parity test of packages/shared/src/search.test.ts. Keep in sync with
// packages/shared/src/search.ts (the parity test fails when they diverge).
//
// Load inside handlers with: const search = require(`${__hooks}/lib/search.js`);

/** Characters folded before tokenising. Umlauts use the German transliteration (ä → ae). */
const FOLD = {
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

/** Same as FOLD but umlauts lose their dots (ä → a), the way people often type them. */
const PLAIN = { ä: 'a', ö: 'o', ü: 'u' };

function foldWith(text, table) {
  const lower = String(text || '').toLowerCase();
  let out = '';
  for (let i = 0; i < lower.length; i++) {
    const ch = lower[i];
    const mapped = table[ch] !== undefined ? table[ch] : FOLD[ch];
    out += mapped !== undefined ? mapped : ch;
  }
  return out
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/^ +| +$/g, '')
    .replace(/ +/g, ' ');
}

/** Lowercase, umlauts → ae/oe/ue, ß → ss, other diacritics stripped, punctuation → space. */
function fold(text) {
  return foldWith(text, {});
}

/** Like fold() but ä/ö/ü → a/o/u. */
function foldPlain(text) {
  return foldWith(text, PLAIN);
}

function tokens(text) {
  return text ? text.split(' ').filter((t) => t.length > 0) : [];
}

function unique(list) {
  const seen = {};
  const out = [];
  for (const item of list) {
    if (!item || seen[item]) continue;
    seen[item] = true;
    out.push(item);
  }
  return out;
}

/**
 * Normalised search text stored in `foods.search_text` (and indexed by foods_fts): tokens of
 * name and brand in both umlaut spellings, plus extra keywords (synonyms), deduplicated.
 */
function buildSearchText(name, brand, extra) {
  const source = [name || '', brand || '', extra || ''].join(' ');
  return unique(tokens(fold(source)).concat(tokens(foldPlain(source)))).join(' ');
}

/** Replaces ae/oe/ue by a/o/u ("aepfel" → "apfel"), so a transliterated query finds "Äpfel". */
function dropTransliteration(text) {
  return text.replace(/ae/g, 'a').replace(/oe/g, 'o').replace(/ue/g, 'u');
}

/** Normalised spellings of a query, most literal first. */
function queryVariants(query) {
  const folded = fold(query);
  if (!folded) return [];
  return unique([folded, foldPlain(query), dropTransliteration(folded)]);
}

/** Distinct trigrams of all tokens with ≥ 3 characters of all variants (FTS5 candidate query). */
function queryTrigrams(variants) {
  const grams = [];
  for (const variant of variants) {
    for (const token of tokens(variant)) {
      for (let i = 0; i + 3 <= token.length; i++) grams.push(token.slice(i, i + 3));
    }
  }
  return unique(grams);
}

/** Levenshtein distance with an early exit once it exceeds `max`. */
function editDistance(a, b, max) {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = [];
  for (let j = 0; j <= b.length; j++) prev.push(j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      const v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      cur.push(v);
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}

/** How well one query token matches one document token (0..1). */
function tokenScore(q, d) {
  if (q === d) return 1;
  if (d.indexOf(q) === 0) return 0.9;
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

/**
 * Relevance (0..~1.6) of a food for a query: token matches against the search text, bonuses
 * when the (folded) name equals or starts with the query, a small penalty for long names.
 * `variants` = queryVariants(query).
 */
function relevance(variants, name, searchText) {
  const docTokens = tokens(searchText || '');
  const nameVariants = unique([fold(name), foldPlain(name)]);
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
      else if (n.indexOf(variant + ' ') === 0) score += 0.2;
      else if (n.indexOf(variant) === 0) score += 0.1;
    }
    if (score > best) best = score;
  }
  if (best === 0) return 0;
  return best - Math.min(0.1, String(name || '').length * 0.002);
}

/** Tier offsets: own custom foods first, then foods the user logged recently, then catalog. */
const BOOST_OWN = 20;
const BOOST_RECENT = 10;
/** Matches at least this relevant are "strong" (exact, prefix, one typo) and ranked by tier. */
const STRONG_RELEVANCE = 0.7;
/** Candidates below this relevance are dropped. */
const MIN_RELEVANCE = 0.3;

/**
 * Final ranking score. `own` = custom food of the requesting user, `recent` = logged by the user
 * recently. Strong matches are ordered by tier (own → recent → catalog), then relevance; weak
 * (fuzzy/substring) matches of any tier follow, ordered by relevance only.
 */
function rankScore(rel, own, recent) {
  if (rel < STRONG_RELEVANCE) return rel;
  return rel + (own ? BOOST_OWN : recent ? BOOST_RECENT : 1);
}

module.exports = {
  fold,
  foldPlain,
  buildSearchText,
  queryVariants,
  queryTrigrams,
  editDistance,
  tokenScore,
  relevance,
  rankScore,
  BOOST_OWN,
  BOOST_RECENT,
  MIN_RELEVANCE,
  STRONG_RELEVANCE,
};
