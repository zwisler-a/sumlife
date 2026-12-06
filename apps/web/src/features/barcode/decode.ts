import {
  RETAIL_BARCODE_FORMATS,
  normalizeBarcode,
  type NormalizedBarcode,
  type RetailBarcodeFormat,
} from '@sumlife/shared';
import type * as ZXingReader from 'zxing-wasm/reader';
import type { ReaderOptions, ZXingModuleOverrides } from 'zxing-wasm/reader';

/** RGBA pixels of one camera frame (an `ImageData` or anything shaped like it). */
export type PixelFrame = { width: number; height: number; data: Uint8ClampedArray };

/** Anything the decoders accept: a frame, or an encoded image file (PNG/JPEG). */
export type DecodeInput = PixelFrame | Blob | Uint8Array;

export type DecoderKind = 'native' | 'zxing';

export interface BarcodeDecoder {
  readonly kind: DecoderKind;
  /** Returns the first valid retail barcode in the image, or null. */
  decode(input: PixelFrame): Promise<NormalizedBarcode | null>;
}

// ---------------------------------------------------------------------------------------------
// zxing-wasm fallback (Safari/iOS, Firefox, desktop Chromium on Linux/Windows)

const ZXING_FORMATS: Record<string, RetailBarcodeFormat> = {
  EAN13: 'ean_13',
  EAN8: 'ean_8',
  UPCA: 'upc_a',
  UPCE: 'upc_e',
};

const zxingOptions: ReaderOptions = {
  formats: ['EAN13', 'EAN8', 'UPCA', 'UPCE'],
  tryHarder: true,
  tryRotate: true,
  tryInvert: false,
  maxNumberOfSymbols: 1,
};

let zxingOverrides: ZXingModuleOverrides | undefined;
let zxingReady: Promise<typeof ZXingReader> | undefined;

/**
 * Overrides how the zxing WASM binary is loaded (tests pass `wasmBinary`). By default the
 * binary is bundled by Vite and served from our own origin, so scanning works offline and never
 * contacts a CDN.
 */
export function configureZxing(overrides: ZXingModuleOverrides): void {
  zxingOverrides = overrides;
  zxingReady = undefined;
}

function loadZxing(): Promise<typeof ZXingReader> {
  zxingReady ??= (async () => {
    const zxing = await import('zxing-wasm/reader');
    let overrides = zxingOverrides;
    if (!overrides) {
      const { default: wasmUrl } = await import('zxing-wasm/reader/zxing_reader.wasm?url');
      overrides = {
        locateFile: (path: string, prefix: string) =>
          path.endsWith('.wasm') ? wasmUrl : prefix + path,
      };
    }
    zxing.prepareZXingModule({ overrides, fireImmediately: false });
    return zxing;
  })();
  return zxingReady;
}

/** Decodes a retail barcode with zxing-wasm (works everywhere WebAssembly runs). */
export async function decodeWithZxing(input: DecodeInput): Promise<NormalizedBarcode | null> {
  const zxing = await loadZxing();
  // zxing duck-types ImageData (width/height/data), so a plain PixelFrame works too
  const results = await zxing.readBarcodes(input as ImageData | Blob | Uint8Array, zxingOptions);
  for (const result of results) {
    if (!result.isValid) continue;
    const format = ZXING_FORMATS[result.format];
    if (!format) continue;
    const normalized = normalizeBarcode(result.text, format);
    if (normalized) return normalized;
  }
  return null;
}

export const zxingDecoder: BarcodeDecoder = { kind: 'zxing', decode: decodeWithZxing };

// ---------------------------------------------------------------------------------------------
// Native BarcodeDetector (Chrome on Android/macOS/ChromeOS)

type DetectedBarcodeLike = { rawValue: string; format: string };
type BarcodeDetectorInstance = { detect(source: unknown): Promise<DetectedBarcodeLike[]> };
type BarcodeDetectorConstructor = {
  new (options?: { formats: string[] }): BarcodeDetectorInstance;
  getSupportedFormats?: () => Promise<string[]>;
};

function getBarcodeDetector(): BarcodeDetectorConstructor | undefined {
  return (globalThis as { BarcodeDetector?: BarcodeDetectorConstructor }).BarcodeDetector;
}

/** Builds a decoder on the native BarcodeDetector, or null if it lacks the retail formats. */
export async function createNativeDecoder(): Promise<BarcodeDecoder | null> {
  const Detector = getBarcodeDetector();
  if (!Detector) return null;
  try {
    const supported = (await Detector.getSupportedFormats?.()) ?? [];
    const formats = RETAIL_BARCODE_FORMATS.filter((f) => supported.includes(f));
    if (!formats.includes('ean_13')) return null;
    const detector = new Detector({ formats });
    return {
      kind: 'native',
      async decode(input) {
        const found = await detector.detect(input);
        for (const barcode of found) {
          const format = barcode.format as RetailBarcodeFormat;
          if (!RETAIL_BARCODE_FORMATS.includes(format)) continue;
          const normalized = normalizeBarcode(barcode.rawValue, format);
          if (normalized) return normalized;
        }
        return null;
      },
    };
  } catch {
    return null;
  }
}

/**
 * Picks the best decoder: the native BarcodeDetector when it supports EAN-13, otherwise
 * zxing-wasm. If the native detector fails at runtime (some platforms expose it but throw),
 * the returned decoder switches to zxing for good.
 */
export async function createDecoder(): Promise<BarcodeDecoder> {
  const native = await createNativeDecoder();
  if (!native) return zxingDecoder;
  let active: BarcodeDecoder = native;
  return {
    get kind() {
      return active.kind;
    },
    async decode(input) {
      if (active === native) {
        try {
          return await native.decode(input);
        } catch {
          active = zxingDecoder;
        }
      }
      return zxingDecoder.decode(input);
    },
  };
}
