#!/usr/bin/env node
// pnpm eval:photos — runs every food photo in eval/photos/ through the real Gemini photo flow
// (same prompt, schema and validation as POST /api/sumlife/ai/photo) and writes eval/report.md
// with items, grams, kcal and latency. Optional eval/photos/expected.json:
//   { "<file name>": { "kcal": 650, "items": [{ "name_de": "Reis", "grams": 180 }], "note": "…" } }
// Without GEMINI_API_KEY or without photos it explains what to do and exits 0 (ADR-0005).
// Env: GEMINI_API_KEY, GEMINI_MODEL, EVAL_DELAY_MS (pause between photos, default 4000),
//      EVAL_DIR (default <repo>/eval).
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { geminiRequest, geminiSettings, gemini } from './eval-photos-lib.mjs';
import { repoRoot } from './lib.mjs';

const evalDir = process.env.EVAL_DIR ?? join(repoRoot, 'eval');
const photosDir = join(evalDir, 'photos');
const reportPath = join(evalDir, 'report.md');
const delayMs = Number(process.env.EVAL_DELAY_MS ?? 4000);

const de = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 0 });
const pct = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 0, signDisplay: 'always' });

function explain(lines) {
  console.log(lines.join('\n'));
  process.exit(0);
}

const settings = await geminiSettings();
if (settings.mock) {
  explain([
    'eval:photos übersprungen: kein GEMINI_API_KEY gesetzt (oder GEMINI_MOCK=1).',
    '',
    'So geht es:',
    '  1. GEMINI_API_KEY=... in /Users/zwisler/workspace/sumlife/.env eintragen (oder exportieren).',
    '  2. Mahlzeitenfotos als eval/photos/*.jpg ablegen (optional eval/photos/expected.json).',
    '  3. pnpm eval:photos ausführen und eval/report.md prüfen.',
  ]);
}

const photos = existsSync(photosDir)
  ? readdirSync(photosDir)
      .filter((f) => /\.(jpe?g|png|webp)$/i.test(f))
      .sort()
  : [];
if (photos.length === 0) {
  explain([
    `eval:photos übersprungen: keine Fotos in ${photosDir}.`,
    'Lege Mahlzeitenfotos als eval/photos/*.jpg ab (optional eval/photos/expected.json mit',
    '{ "datei.jpg": { "kcal": 650, "items": [{ "name_de": "Reis", "grams": 180 }] } }).',
  ]);
}

const expectedPath = join(photosDir, 'expected.json');
const expected = existsSync(expectedPath) ? JSON.parse(readFileSync(expectedPath, 'utf8')) : {};

/** Total kcal of an AiFoodsResult. */
function totalKcal(items) {
  return items.reduce((sum, item) => sum + (item.grams * item.nutrients_per_100.kcal) / 100, 0);
}

const rows = [];
for (const [index, file] of photos.entries()) {
  if (index > 0 && delayMs > 0) await new Promise((r) => setTimeout(r, delayMs));
  const bytes = readFileSync(join(photosDir, file));
  const mimeType = gemini.sniffImageMime(bytes);
  if (!mimeType) {
    rows.push({ file, error: 'kein unterstütztes Bildformat' });
    continue;
  }
  if (bytes.length > gemini.MAX_IMAGE_BYTES) {
    rows.push({ file, error: `größer als ${gemini.MAX_IMAGE_BYTES / 1024 / 1024} MB` });
    continue;
  }
  process.stdout.write(`${file} … `);
  const result = await geminiRequest(
    'photo',
    { mimeType, imageBase64: bytes.toString('base64') },
    settings,
  );
  if (!result.ok) {
    console.log(`Fehler (${result.error.code})`);
    rows.push({ file, error: `${result.error.message} (${result.detail})`, ms: result.ms });
    continue;
  }
  const kcal = totalKcal(result.value.items);
  console.log(`${result.value.items.length} Positionen, ${de.format(kcal)} kcal, ${result.ms} ms`);
  rows.push({ file, result: result.value, kcal, ms: result.ms, attempts: result.attempts });
}

const lines = [
  '# Gemini photo evaluation',
  '',
  `- Date: ${new Date().toISOString()}`,
  `- Model: \`${settings.model}\``,
  `- Photos: ${photos.length}`,
  '',
  '## Summary',
  '',
  '| Photo | Items | kcal | Expected kcal | Deviation | Latency |',
  '| --- | --- | ---: | ---: | ---: | ---: |',
];
const deviations = [];
for (const row of rows) {
  const exp = expected[row.file];
  if (row.error) {
    lines.push(
      `| ${row.file} | Fehler: ${row.error} | – | ${exp?.kcal ?? '–'} | – | ${row.ms ?? '–'} ms |`,
    );
    continue;
  }
  let deviation = '–';
  if (exp?.kcal) {
    const d = ((row.kcal - exp.kcal) / exp.kcal) * 100;
    deviations.push(Math.abs(d));
    deviation = `${pct.format(d)} %`;
  }
  lines.push(
    `| ${row.file} | ${row.result.items.length} | ${de.format(row.kcal)} | ${exp?.kcal ? de.format(exp.kcal) : '–'} | ${deviation} | ${row.ms} ms |`,
  );
}
const latencies = rows.filter((r) => r.ms).map((r) => r.ms);
lines.push('');
if (latencies.length) {
  lines.push(
    `Mean latency: ${de.format(latencies.reduce((a, b) => a + b, 0) / latencies.length)} ms.`,
  );
}
if (deviations.length) {
  lines.push(
    `Mean absolute kcal deviation: ${de.format(deviations.reduce((a, b) => a + b, 0) / deviations.length)} % over ${deviations.length} photos with expectations.`,
  );
}
lines.push('', '## Details', '');
for (const row of rows) {
  lines.push(`### ${row.file}`, '');
  if (row.error) {
    lines.push(`Fehler: ${row.error}`, '');
    continue;
  }
  lines.push('| Item | Grams | kcal/100 g | kcal | Confidence | Expected grams |');
  lines.push('| --- | ---: | ---: | ---: | --- | ---: |');
  const expItems = expected[row.file]?.items ?? [];
  for (const item of row.result.items) {
    const match = expItems.find((e) => gemini.matchScore(item.name_de, e.name_de) >= 0.6);
    lines.push(
      `| ${item.name_de} | ${de.format(item.grams)} | ${de.format(item.nutrients_per_100.kcal)} | ${de.format((item.grams * item.nutrients_per_100.kcal) / 100)} | ${item.confidence} | ${match ? de.format(match.grams) : '–'} |`,
    );
  }
  if (row.result.notes) lines.push('', `Notes: ${row.result.notes}`);
  lines.push('');
}

mkdirSync(evalDir, { recursive: true });
writeFileSync(reportPath, lines.join('\n') + '\n');
console.log(`Bericht geschrieben: ${reportPath}`);
