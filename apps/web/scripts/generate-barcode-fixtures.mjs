// Regenerates the PNG barcode fixtures used by src/features/barcode/decode.test.ts.
// Usage: node apps/web/scripts/generate-barcode-fixtures.mjs
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { prepareZXingModule, writeBarcode } from 'zxing-wasm/writer';

const require = createRequire(import.meta.url);
const wasmPath = require.resolve('zxing-wasm/writer/zxing_writer.wasm');
prepareZXingModule({ overrides: { wasmBinary: readFileSync(wasmPath).buffer } });

const outDir = new URL('../src/features/barcode/__fixtures__/', import.meta.url).pathname;
mkdirSync(outDir, { recursive: true });

const fixtures = [
  ['ean13-4006381333931.png', 'EAN13', '4006381333931'],
  ['ean8-96385074.png', 'EAN8', '96385074'],
  ['upca-036000291452.png', 'UPCA', '036000291452'],
  ['upce-01234565.png', 'UPCE', '01234565'],
  ['qrcode-not-retail.png', 'QRCode', 'https://example.invalid/'],
];

for (const [file, format, text] of fixtures) {
  const result = await writeBarcode(text, { format, scale: 3 });
  if (result.error) throw new Error(`${file}: ${result.error}`);
  const target = join(outDir, file);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, new Uint8Array(await result.image.arrayBuffer()));
  console.log('wrote', file);
}
