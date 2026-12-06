// @vitest-environment node
/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { encodeEan13 } from '@sumlife/shared';
import {
  configureZxing,
  createDecoder,
  createNativeDecoder,
  decodeWithZxing,
  type PixelFrame,
} from './decode';

const require = createRequire(import.meta.url);
const fixture = (name: string) =>
  new Uint8Array(readFileSync(new URL(`./__fixtures__/${name}`, import.meta.url)));

/**
 * Renders an EAN-13 into an RGBA frame the way a camera would see it: off-centre on a grey
 * background, reduced contrast and pixel noise.
 */
function cameraFrame(code: string, width = 640, height = 480): PixelFrame {
  const modules = encodeEan13(code);
  const moduleWidth = Math.max(2, Math.floor((width * 0.55) / 95));
  const left = Math.round(width * 0.25);
  const top = Math.round(height * 0.3);
  const barHeight = Math.round(height * 0.35);
  const data = new Uint8ClampedArray(width * height * 4);
  let seed = 42;
  const noise = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return (seed % 41) - 20;
  };
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let value = 150; // grey surroundings
      const inLabel = x >= left - 40 && x < left + 95 * moduleWidth + 40;
      if (inLabel && y >= top - 20 && y < top + barHeight + 20) value = 225; // paper
      const module = Math.floor((x - left) / moduleWidth);
      if (y >= top && y < top + barHeight && module >= 0 && module < 95) {
        if (modules[module] === '1') value = 45;
      }
      const i = (y * width + x) * 4;
      const v = value + noise();
      data[i] = v;
      data[i + 1] = v;
      data[i + 2] = v;
      data[i + 3] = 255;
    }
  }
  return { width, height, data };
}

beforeAll(() => {
  configureZxing({
    wasmBinary: readFileSync(require.resolve('zxing-wasm/reader/zxing_reader.wasm')).buffer,
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('decodeWithZxing (image fixtures)', () => {
  it.each([
    ['ean13-4006381333931.png', { code: '4006381333931', format: 'ean_13' }],
    ['ean8-96385074.png', { code: '96385074', format: 'ean_8' }],
    // UPC-A is read as EAN-13 with a leading 0 — same GTIN-13 either way
    ['upca-036000291452.png', { code: '0036000291452' }],
    ['upce-01234565.png', { code: '0012345000065', format: 'upc_e' }],
  ])('decodes %s', async (file, expected) => {
    expect(await decodeWithZxing(fixture(file))).toMatchObject(expected);
  });

  it('decodes a noisy, off-centre camera frame', async () => {
    expect(await decodeWithZxing(cameraFrame('4006381333931'))).toEqual({
      code: '4006381333931',
      format: 'ean_13',
    });
  });

  it('ignores non-retail symbologies', async () => {
    expect(await decodeWithZxing(fixture('qrcode-not-retail.png'))).toBeNull();
  });

  it('returns null for a frame without a barcode', async () => {
    const blank: PixelFrame = {
      width: 320,
      height: 240,
      data: new Uint8ClampedArray(320 * 240 * 4).fill(200),
    };
    expect(await decodeWithZxing(blank)).toBeNull();
  });
});

describe('native BarcodeDetector', () => {
  function stubDetector(
    detect: (source: unknown) => Promise<{ rawValue: string; format: string }[]>,
    supported = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'qr_code'],
  ) {
    const ctor = vi.fn(function (this: { detect: typeof detect }) {
      this.detect = detect;
    });
    Object.assign(ctor, { getSupportedFormats: async () => supported });
    vi.stubGlobal('BarcodeDetector', ctor);
    return ctor;
  }

  const frame = cameraFrame('4006381333931', 320, 240);

  it('is not used when the API is missing', async () => {
    expect(await createNativeDecoder()).toBeNull();
    expect((await createDecoder()).kind).toBe('zxing');
  });

  it('is not used without EAN-13 support', async () => {
    stubDetector(async () => [], ['qr_code']);
    expect(await createNativeDecoder()).toBeNull();
  });

  it('requests only retail formats and normalises results', async () => {
    const ctor = stubDetector(async () => [
      { rawValue: 'https://x.invalid', format: 'qr_code' },
      { rawValue: '036000291452', format: 'upc_a' },
    ]);
    const decoder = await createDecoder();
    expect(decoder.kind).toBe('native');
    expect(ctor).toHaveBeenCalledWith({ formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e'] });
    expect(await decoder.decode(frame)).toEqual({ code: '0036000291452', format: 'upc_a' });
  });

  it('skips results with a wrong check digit', async () => {
    stubDetector(async () => [{ rawValue: '4006381333932', format: 'ean_13' }]);
    expect(await (await createDecoder()).decode(frame)).toBeNull();
  });

  it('falls back to zxing when the native detector throws', async () => {
    stubDetector(async () => {
      throw new DOMException('not supported', 'NotSupportedError');
    });
    const decoder = await createDecoder();
    expect(decoder.kind).toBe('native');
    expect(await decoder.decode(frame)).toEqual({ code: '4006381333931', format: 'ean_13' });
    expect(decoder.kind).toBe('zxing');
  });
});
