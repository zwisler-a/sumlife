import { describe, expect, it } from 'vitest';
import {
  buildSearchText,
  editDistance,
  foldSearchText,
  foldSearchTextPlain,
  queryTrigrams,
  queryVariants,
  rankFoods,
  searchRankScore,
  searchRelevance,
  tokenScore,
} from './search';

type ServerSearchLib = {
  fold: (s: string) => string;
  foldPlain: (s: string) => string;
  buildSearchText: (name: string, brand?: string, extra?: string) => string;
  queryVariants: (q: string) => string[];
  queryTrigrams: (v: string[]) => string[];
  editDistance: (a: string, b: string, max: number) => number;
  tokenScore: (q: string, d: string) => number;
  relevance: (v: string[], name: string, text: string) => number;
  rankScore: (rel: number, own: boolean, recent: boolean) => number;
};

async function loadServerLib(): Promise<ServerSearchLib> {
  // packages/shared has no DOM/Node typings; URL and import.meta.url exist at runtime (Vitest)
  const { URL: Url } = globalThis as unknown as {
    URL: new (path: string, base: string) => { href: string };
  };
  const base = (import.meta as unknown as { url: string }).url;
  const url = new Url('../../../server/pb_hooks/lib/search.js', base).href;
  const mod = (await import(/* @vite-ignore */ url)) as { default?: ServerSearchLib };
  return (mod.default ?? mod) as ServerSearchLib;
}

const CATALOG = [
  { name_de: 'Apfel' },
  { name_de: 'Apfel, getrocknet' },
  { name_de: 'Apfelsaft' },
  { name_de: 'Apfelmus, ungesüßt' },
  { name_de: 'Bratapfel' },
  { name_de: 'Pflaume' },
  { name_de: 'Ananas' },
  { name_de: 'Käse, Gouda' },
  { name_de: 'Hähnchenbrust, gebraten' },
  { name_de: 'Müsli' },
  { name_de: 'Weißbrot' },
  { name_de: 'Erdäpfel (Kartoffeln), gekocht' },
].map((f) => ({ ...f, search_text: buildSearchText(f.name_de) }));

describe('normalisation', () => {
  it('folds umlauts, ß, diacritics and punctuation', () => {
    expect(foldSearchText('Äpfel')).toBe('aepfel');
    expect(foldSearchText('Weißbrot, hell')).toBe('weissbrot hell');
    expect(foldSearchText('  Crème  Fraîche! ')).toBe('creme fraiche');
    expect(foldSearchTextPlain('Äpfel Müsli')).toBe('apfel musli');
  });

  it('builds search text with both umlaut spellings, deduplicated', () => {
    expect(buildSearchText('Käse', 'Käserei Müller', 'kaese')).toBe(
      'kaese kaeserei mueller kase kaserei muller',
    );
  });

  it('produces query variants for umlaut, transliterated and plain spellings', () => {
    expect(queryVariants('Äpfel')).toEqual(['aepfel', 'apfel']);
    expect(queryVariants('aepfel')).toEqual(['aepfel', 'apfel']);
    expect(queryVariants('apfel')).toEqual(['apfel']);
    expect(queryVariants('  ')).toEqual([]);
  });

  it('extracts trigrams', () => {
    expect(queryTrigrams(['apfl'])).toEqual(['apf', 'pfl']);
    expect(queryTrigrams(['ei'])).toEqual([]);
  });
});

describe('scoring', () => {
  it('computes bounded edit distance', () => {
    expect(editDistance('apfl', 'apfel', 2)).toBe(1);
    expect(editDistance('kitten', 'sitting', 3)).toBe(3);
    expect(editDistance('a', 'abcdef', 2)).toBe(3);
  });

  it('scores exact > prefix > typo > substring', () => {
    expect(tokenScore('apfel', 'apfel')).toBe(1);
    expect(tokenScore('apf', 'apfelsaft')).toBe(0.9);
    expect(tokenScore('apfl', 'apfel')).toBe(0.75);
    expect(tokenScore('apfel', 'bratapfel')).toBe(0.6);
    expect(tokenScore('xyz', 'apfel')).toBe(0);
  });

  it.each(['apfel', 'Apfel', 'äpfel', 'Äpfel', 'aepfel', 'apfl'])('"%s" ranks Apfel first', (q) => {
    expect(rankFoods(q, CATALOG)[0]?.name_de).toBe('Apfel');
  });

  it('finds compound words and typos', () => {
    expect(rankFoods('kase', CATALOG)[0]?.name_de).toBe('Käse, Gouda');
    expect(rankFoods('haenchen', CATALOG)[0]?.name_de).toBe('Hähnchenbrust, gebraten');
    expect(rankFoods('muesli', CATALOG)[0]?.name_de).toBe('Müsli');
    expect(rankFoods('weisbrot', CATALOG)[0]?.name_de).toBe('Weißbrot');
    expect(rankFoods('zzzz', CATALOG)).toEqual([]);
  });

  it('ranks own custom foods, then recently used, then catalog', () => {
    const foods = [
      { name_de: 'Apfel' },
      { name_de: 'Apfelkuchen von Oma' },
      { name_de: 'Apfelstrudel' },
    ];
    const ranked = rankFoods('apfel', foods, {
      isOwn: (f) => f.name_de === 'Apfelkuchen von Oma',
      isRecent: (f) => f.name_de === 'Apfelstrudel',
    });
    expect(ranked.map((f) => f.name_de)).toEqual(['Apfelkuchen von Oma', 'Apfelstrudel', 'Apfel']);
    expect(searchRankScore(1, true, false)).toBeGreaterThan(searchRankScore(1, false, true));
    // a strong recent match beats a strong catalog match regardless of relevance
    expect(searchRankScore(0.75, false, true)).toBeGreaterThan(searchRankScore(1.5, false, false));
  });

  it('does not let weak matches of own foods outrank strong catalog matches', () => {
    const foods = [{ name_de: 'Apfelkuchen von Oma' }, { name_de: 'Apfel' }];
    const ranked = rankFoods('apfl', foods, { isOwn: (f) => f.name_de !== 'Apfel' });
    expect(ranked.map((f) => f.name_de)).toEqual(['Apfel', 'Apfelkuchen von Oma']);
  });

  it('respects the limit', () => {
    expect(rankFoods('apfel', CATALOG, { limit: 2 })).toHaveLength(2);
  });
});

describe('parity with server/pb_hooks/lib/search.js', () => {
  const samples = [
    'Apfel',
    'Äpfel',
    'aepfel',
    'apfl',
    'Weißbrot, hell',
    'Crème fraîche',
    'Hähnchenbrust gebraten',
    'Käse Gouda 45 %',
    'Müsli',
    'ei',
    '',
  ];

  it('normalises identically', async () => {
    const server = await loadServerLib();
    for (const s of samples) {
      expect(server.fold(s)).toBe(foldSearchText(s));
      expect(server.foldPlain(s)).toBe(foldSearchTextPlain(s));
      expect(server.buildSearchText(s, 'Marke Ö', 'extra')).toBe(
        buildSearchText(s, 'Marke Ö', 'extra'),
      );
      expect(server.queryVariants(s)).toEqual(queryVariants(s));
      expect(server.queryTrigrams(queryVariants(s))).toEqual(queryTrigrams(queryVariants(s)));
    }
  });

  it('scores identically', async () => {
    const server = await loadServerLib();
    for (const q of samples) {
      const v = queryVariants(q);
      for (const food of CATALOG) {
        expect(server.relevance(v, food.name_de, food.search_text)).toBeCloseTo(
          searchRelevance(v, food.name_de, food.search_text),
          10,
        );
      }
    }
    expect(server.editDistance('kitten', 'sitting', 3)).toBe(editDistance('kitten', 'sitting', 3));
    expect(server.tokenScore('apfl', 'apfelsaft')).toBe(tokenScore('apfl', 'apfelsaft'));
    for (const rel of [0.5, 0.9, 1.4]) {
      expect(server.rankScore(rel, true, false)).toBe(searchRankScore(rel, true, false));
      expect(server.rankScore(rel, false, true)).toBe(searchRankScore(rel, false, true));
      expect(server.rankScore(rel, false, false)).toBe(searchRankScore(rel, false, false));
    }
  });
});
