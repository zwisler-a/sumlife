#!/usr/bin/env node
// Records Open Food Facts responses as fixtures for network-free tests (OFF_MOCK=1).
// Writes server/pb_hooks/fixtures/off/product-<code>.json and search-<slug>.json.
//
//   node server/scripts/import-off-fixtures.mjs [code ...] [--search "query" ...]
//
// Without arguments it re-records the default set used by e2e/off.spec.ts.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'pb_hooks', 'fixtures', 'off');
const USER_AGENT = 'Sumlife/0.1 (private self-hosted)';

// Same field list as server/pb_hooks/lib/off.js
const offSource = readFileSync(join(root, 'pb_hooks', 'lib', 'off.js'), 'utf8');
const fieldsBlock = /const FIELDS = \[([\s\S]*?)\]\.join/.exec(offSource)?.[1] ?? '';
const FIELDS = [...fieldsBlock.matchAll(/'([^']+)'/g)].map((m) => m[1]).join(',');

const DEFAULT_CODES = ['4061462240133', '3017624010701'];
const DEFAULT_SEARCHES = ['haferdrink'];

function fold(text) {
  return text
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/ /g, '-');
}

async function getJson(url) {
  const res = await fetch(url, {
    headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
  });
  if (!res.ok && res.status !== 404) throw new Error(`${url} → HTTP ${res.status}`);
  return res.json();
}

const args = process.argv.slice(2);
const codes = [];
const searches = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--search') searches.push(args[++i]);
  else codes.push(args[i]);
}
if (codes.length === 0 && searches.length === 0) {
  codes.push(...DEFAULT_CODES);
  searches.push(...DEFAULT_SEARCHES);
}

mkdirSync(outDir, { recursive: true });
for (const code of codes) {
  const body = await getJson(
    `https://world.openfoodfacts.org/api/v2/product/${code}.json?lc=de&fields=${FIELDS}`,
  );
  writeFileSync(join(outDir, `product-${code}.json`), JSON.stringify(body, null, 2) + '\n');
  console.log(`product ${code}: status ${body.status}`);
}
for (const query of searches) {
  const body = await getJson(
    `https://search.openfoodfacts.org/search?q=${encodeURIComponent(query)}&langs=de&page_size=24&fields=${FIELDS}`,
  );
  const trimmed = { hits: body.hits ?? [], count: body.count, page_size: body.page_size };
  writeFileSync(
    join(outDir, `search-${fold(query)}.json`),
    JSON.stringify(trimmed, null, 2) + '\n',
  );
  console.log(`search "${query}": ${trimmed.hits.length} hits`);
}
