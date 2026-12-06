// Generates the PWA icons (SVG + PNG) into apps/web/public without external dependencies.
// Run: pnpm --filter @sumlife/web icons
// Motif: a plate (ring) with a leaf-green background — simple, legible at 16 px.
import { writeFileSync, mkdirSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'public');
mkdirSync(out, { recursive: true });

const GREEN = [21, 128, 61];
const LIGHT = [220, 252, 231];
const WHITE = [255, 255, 255];

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function encodePng(size, pixel) {
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const [r, g, b, a] = pixel(x + 0.5, y + 0.5);
      const o = y * (size * 4 + 1) + 1 + x * 4;
      raw[o] = r;
      raw[o + 1] = g;
      raw[o + 2] = b;
      raw[o + 3] = a;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** Coverage (0..1) of a pixel by a shape given a signed distance (negative = inside). */
const cover = (d) => Math.max(0, Math.min(1, 0.5 - d));
const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));

/**
 * @param size   icon size in px
 * @param scale  content scale (1 = regular, 0.8 = maskable safe zone)
 * @param rounded background corner radius ratio (0 = full bleed square)
 */
function icon(size, scale, rounded) {
  const c = size / 2;
  const radius = rounded * size;
  return encodePng(size, (x, y) => {
    // rounded-square background
    const qx = Math.abs(x - c) - (c - radius);
    const qy = Math.abs(y - c) - (c - radius);
    const outside =
      Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - radius;
    const bgA = rounded === 0 ? 1 : cover(outside);
    if (bgA <= 0) return [0, 0, 0, 0];
    const r = Math.hypot(x - c, y - c);
    const ringOuter = size * 0.34 * scale;
    const ringInner = size * 0.26 * scale;
    const dot = size * 0.13 * scale;
    let col = GREEN;
    col = mix(col, WHITE, cover(r - ringOuter) * (1 - cover(r - ringInner)));
    col = mix(col, LIGHT, cover(r - dot));
    return [...col, Math.round(bgA * 255)];
  });
}

writeFileSync(join(out, 'pwa-192.png'), icon(192, 1, 0.2));
writeFileSync(join(out, 'pwa-512.png'), icon(512, 1, 0.2));
writeFileSync(join(out, 'maskable-512.png'), icon(512, 0.8, 0));
writeFileSync(join(out, 'apple-touch-icon.png'), icon(180, 0.9, 0));

const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <rect width="512" height="512" rx="102" fill="#15803d"/>
  <circle cx="256" cy="256" r="153" fill="none" stroke="#ffffff" stroke-width="41"/>
  <circle cx="256" cy="256" r="67" fill="#dcfce7"/>
</svg>
`;
writeFileSync(join(out, 'favicon.svg'), svg);
console.log('Icons written to', out);
