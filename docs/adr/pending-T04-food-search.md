# ADR-NNNN: FTS5 trigram index with trigger maintenance and tiered re-ranking for food search

- Status: Accepted
- Date: 2026-12-06
- Task: T04
- Deciders: agent

## Context
LOG-1 needs typo-tolerant German food search under 300 ms p95 over ~2,000 seeded foods plus cached
Open Food Facts products and custom foods. The architecture asks for an FTS5 table `foods_fts`
"maintained by hooks" and ranking "own custom → recently used → catalog". The pinned PocketBase
(0.40.6, modernc SQLite) ships FTS5 with the `trigram` tokenizer. Hooks do not fire for every write
path (migrations, raw SQL), and plain tier ordering would put a barely matching custom food above
an exact catalog hit ("apfl" → "Apfelkuchen von Oma" before "Apfel").

## Decision
- `foods_fts` is an FTS5 table (`food_id UNINDEXED, text`, `tokenize='trigram'`) over
  `search_text || lower(name_de)`. It is kept in sync by **SQLite triggers** on `foods`
  (insert / update of `name_de`, `search_text` / delete), created by migration
  `1796600000_t04_foods_search_seed.js`, which also backfills it.
- `foods.search_text` is computed by `onRecordCreate`/`onRecordUpdate` hooks: folded tokens of name
  and brand in both umlaut spellings (`äpfel` → `aepfel apfel`, ß → ss, other diacritics stripped)
  plus seed keywords (synonyms such as "möhren" for Karotten). A rename without new keywords drops
  the old tokens.
- Query: the query is folded into up to three variants (`ä→ae`, `ä→a`, `ae→a`); their trigrams are
  OR-ed in an FTS5 MATCH (bm25, 400 candidates; 1–2 character queries use a LIKE prefix scan). The
  candidates are re-ranked in JS: per token exact (1) > prefix (0.9) > full-token edit distance 1/2
  (0.75/0.6) > substring (0.6) > prefix edit distance (0.55/0.45), plus bonuses when the folded name
  equals/starts with the query and a small length penalty.
- Tiers apply to **strong matches** (relevance ≥ 0.7 — exact, prefix or one typo): own custom foods
  first, then foods the user logged recently (last 200 distinct `log_entries.food`), then catalog.
  Weak matches of any tier follow by relevance. Relevance < 0.3 is dropped.
- The scoring lives in `server/pb_hooks/lib/search.js` (CommonJS, no PocketBase globals) and is
  mirrored in `packages/shared/src/search.ts` (`rankFoods()` for offline search over Dexie); a
  parity test fails when they diverge.

## Alternatives considered
- Maintaining `foods_fts` in record hooks — misses writes from migrations and raw SQL; triggers are
  atomic with the row change.
- External-content FTS keyed by `rowid` — PocketBase tables have text ids and `VACUUM` may
  renumber rowids.
- Trigram `MATCH` with the raw query — "apfl" contains no "pfl"-free substring of "apfel", so typos
  would not match; OR-ed trigrams plus re-ranking handle that.
- Strict tier ordering — weak fuzzy matches of own foods would hide exact catalog hits.

## Consequences
p95 ≈ 40 ms locally on the full seed (e2e perf test, limit 300 ms). Dropping or renaming the
columns `name_de`/`search_text` of `foods` requires recreating the triggers in the same migration.
Deleting a food scans `foods_fts` by `food_id` (fine for tens of thousands of rows).
