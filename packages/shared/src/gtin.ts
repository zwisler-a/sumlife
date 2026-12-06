// Retail barcode (GTIN) helpers: check digits, UPC-E expansion, normalisation and an EAN-13
// module encoder (used to render test barcodes). Pure logic, no DOM.

/** Retail barcode symbologies the scanner reads (BarcodeDetector naming). */
export type RetailBarcodeFormat = 'ean_13' | 'ean_8' | 'upc_a' | 'upc_e';

export const RETAIL_BARCODE_FORMATS: readonly RetailBarcodeFormat[] = [
  'ean_13',
  'ean_8',
  'upc_a',
  'upc_e',
];

/** A normalised barcode: `code` is GTIN-13 for EAN-13/UPC-A/UPC-E and 8 digits for EAN-8. */
export type NormalizedBarcode = { code: string; format: RetailBarcodeFormat };

const DIGITS = /^\d+$/;

/** GS1 check digit for the given digits (without the check digit). */
export function gtinCheckDigit(body: string): number {
  if (!DIGITS.test(body)) throw new Error(`not a digit string: ${body}`);
  let sum = 0;
  for (let i = 0; i < body.length; i++) {
    // weights 3,1,3,1,… counted from the rightmost body digit
    const digit = body.charCodeAt(body.length - 1 - i) - 48;
    sum += digit * (i % 2 === 0 ? 3 : 1);
  }
  return (10 - (sum % 10)) % 10;
}

/** True if `code` is an 8/12/13/14-digit GTIN with a correct check digit. */
export function isValidGtin(code: string): boolean {
  if (!DIGITS.test(code) || ![8, 12, 13, 14].includes(code.length)) return false;
  return gtinCheckDigit(code.slice(0, -1)) === Number(code.at(-1));
}

/**
 * Expands an 8-digit UPC-E code (number system 0 or 1, six data digits, check digit) to its
 * 12-digit UPC-A form. Returns null for malformed input; the check digit is not validated.
 */
export function expandUpcE(upcE: string): string | null {
  if (!/^[01]\d{7}$/.test(upcE)) return null;
  const ns = upcE[0]!;
  const d = upcE.slice(1, 7);
  const check = upcE[7]!;
  const last = Number(d[5]);
  let body: string;
  if (last <= 2) body = `${d[0]}${d[1]}${d[5]}0000${d[2]}${d[3]}${d[4]}`;
  else if (last === 3) body = `${d[0]}${d[1]}${d[2]}00000${d[3]}${d[4]}`;
  else if (last === 4) body = `${d[0]}${d[1]}${d[2]}${d[3]}00000${d[4]}`;
  else body = `${d[0]}${d[1]}${d[2]}${d[3]}${d[4]}0000${d[5]}`;
  return `${ns}${body}${check}`;
}

/**
 * Normalises a decoded or typed barcode so the same product always yields the same code,
 * whichever decoder read it: UPC-A and UPC-E become GTIN-13 (leading 0, as Open Food Facts
 * stores them), EAN-13 and EAN-8 stay as they are. Whitespace and dashes are ignored.
 * Returns null if the input is not a retail barcode with a valid check digit.
 *
 * Without a `format` hint (manual entry) 8 digits are read as EAN-8 first, then as UPC-E.
 */
export function normalizeBarcode(
  raw: string,
  format?: RetailBarcodeFormat,
): NormalizedBarcode | null {
  const digits = raw.replace(/[\s-]/g, '');
  if (!DIGITS.test(digits)) return null;

  const asUpcE = (): NormalizedBarcode | null => {
    const upcA = expandUpcE(digits);
    return upcA && isValidGtin(upcA) ? { code: `0${upcA}`, format: 'upc_e' } : null;
  };

  switch (digits.length) {
    case 8:
      if (format === 'upc_e') return asUpcE();
      if (isValidGtin(digits)) return { code: digits, format: 'ean_8' };
      return format === undefined ? asUpcE() : null;
    case 12:
      return isValidGtin(digits) ? { code: `0${digits}`, format: 'upc_a' } : null;
    case 13:
      if (!isValidGtin(digits)) return null;
      return { code: digits, format: format ?? 'ean_13' };
    case 14:
      // GTIN-14 with indicator digit 0 is the same trade item as its GTIN-13
      return digits.startsWith('0') && isValidGtin(digits)
        ? normalizeBarcode(digits.slice(1), format)
        : null;
    default:
      return null;
  }
}

const EAN_L = [
  '0001101',
  '0011001',
  '0010011',
  '0111101',
  '0100011',
  '0110001',
  '0101111',
  '0111011',
  '0110111',
  '0001011',
];
const EAN_PARITY = [
  'LLLLLL',
  'LLGLGG',
  'LLGGLG',
  'LLGGGL',
  'LGLLGG',
  'LGGLLG',
  'LGGGLL',
  'LGLGLG',
  'LGLGGL',
  'LGGLGL',
];
const invert = (bits: string) => bits.replace(/[01]/g, (b) => (b === '0' ? '1' : '0'));

/**
 * Encodes a valid EAN-13 into its 95 modules ('1' = bar, '0' = space), without quiet zones.
 * Used to render synthetic barcodes for tests (fake camera feed, decoder fixtures).
 */
export function encodeEan13(code: string): string {
  if (code.length !== 13 || !isValidGtin(code)) throw new Error(`invalid EAN-13: ${code}`);
  const digits = [...code].map(Number);
  const parity = EAN_PARITY[digits[0]!]!;
  let left = '';
  for (let i = 1; i <= 6; i++) {
    const l = EAN_L[digits[i]!]!;
    left += parity[i - 1] === 'L' ? l : [...invert(l)].reverse().join('');
  }
  let right = '';
  for (let i = 7; i <= 12; i++) right += invert(EAN_L[digits[i]!]!);
  return `101${left}01010${right}101`;
}
