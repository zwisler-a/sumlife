# ADR-0016: Scan barcodes with BarcodeDetector, self-hosted zxing-wasm and GTIN-13 normalisation

- Status: Accepted
- Date: 2026-12-06
- Task: T06
- Deciders: agent

## Context
LOG-2 asks for camera barcode scanning in the browser with the native BarcodeDetector where it
exists and zxing-wasm otherwise. BarcodeDetector is available in Chrome on Android/macOS but not on
iOS Safari, Firefox or desktop Chromium on Linux/Windows. zxing-wasm loads its ~0.9 MB WASM binary
from the jsDelivr CDN by default, which breaks offline use and leaks usage to a third party. The two
decoders report UPC codes differently (BarcodeDetector: 12-digit UPC-A, 8-digit UPC-E; zxing:
13-digit EAN with a leading 0, UPC-E expanded), so the same product could produce different codes.

## Decision
- `zxing-wasm` 3.x (`zxing-wasm/reader`), imported lazily; its WASM file is bundled by Vite
  (`?url`) and served from our origin. `*.wasm` is added to the Workbox precache so scanning works
  offline on every platform.
- Decoder choice at runtime: BarcodeDetector if `getSupportedFormats()` includes `ean_13`, else
  zxing; if the native detector throws during detection the scanner switches to zxing for good.
  Only EAN-13, EAN-8, UPC-A and UPC-E are read.
- Every result (camera or manual entry) is normalised by `normalizeBarcode` in
  `packages/shared/src/gtin.ts`: valid check digit required; UPC-A and UPC-E become GTIN-13 with a
  leading 0 (as Open Food Facts stores them), EAN-8 stays 8 digits. Typed 8-digit codes are read as
  EAN-8 first, then as UPC-E.
- `<BarcodeScanner onDetected>` reports `{ code, format, source: 'camera' | 'manual' }` once and has
  already stopped the camera when it calls back. Until T07 wires the product lookup, the add sheet's
  Barcode tab (`features/logging/AddSheet.tsx`, a one-line additive change) shows
  `BarcodeScanPanel`, which displays the recognised code.
- e2e: Chromium's fake camera plays a generated Y4M video of an EAN-13 (`e2e/fixtures/barcode.ts`).
  Launch options are per spec file in Playwright, so the feature has two spec files:
  `barcode.spec.ts` (barcode in view) and `barcode-no-code.spec.ts` (default test pattern).

## Alternatives considered
- zxing-js (`@zxing/browser`) — pure JS, unmaintained, slower and weaker on blurry frames.
- Loading the WASM from the CDN or runtime-caching it — no offline scanning on first use, third-party
  request.
- Keeping decoder-specific code formats — the same product would be cached twice in `foods`.

## Consequences
The precache grows by ~0.9 MB. T07 replaces `BarcodeScanPanel` in the add sheet with the lookup
flow and should pass `result.code` to `GET /off/barcode/:code`; T04's lookup should accept GTIN-13
for UPC products. Real-device scanning is listed in `docs/human-verification.md`.
