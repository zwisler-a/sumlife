import { describe, expect, it } from 'vitest';
import { encodeEan13, expandUpcE, gtinCheckDigit, isValidGtin, normalizeBarcode } from './gtin';

describe('gtinCheckDigit / isValidGtin', () => {
  it('computes GS1 check digits', () => {
    expect(gtinCheckDigit('400638133393')).toBe(1);
    expect(gtinCheckDigit('9638507')).toBe(4);
    expect(gtinCheckDigit('03600029145')).toBe(2);
  });

  it('validates lengths and check digits', () => {
    expect(isValidGtin('4006381333931')).toBe(true);
    expect(isValidGtin('4006381333932')).toBe(false);
    expect(isValidGtin('96385074')).toBe(true);
    expect(isValidGtin('036000291452')).toBe(true);
    expect(isValidGtin('12345')).toBe(false);
    expect(isValidGtin('40063813339a1')).toBe(false);
  });

  it('rejects non-digit bodies', () => {
    expect(() => gtinCheckDigit('12a')).toThrow();
  });
});

describe('expandUpcE', () => {
  it.each([
    ['01234565', '012345000065'],
    ['04252614', '042100005264'],
    ['01234133', '012300000413'],
    ['01234146', '012340000016'],
    ['01234502', '012000003452'],
  ])('%s → %s', (upcE, upcA) => {
    expect(expandUpcE(upcE)).toBe(upcA);
  });

  it('rejects malformed input', () => {
    expect(expandUpcE('21234565')).toBeNull();
    expect(expandUpcE('0123456')).toBeNull();
  });
});

describe('normalizeBarcode', () => {
  it('keeps EAN-13 and EAN-8', () => {
    expect(normalizeBarcode('4006381333931')).toEqual({ code: '4006381333931', format: 'ean_13' });
    expect(normalizeBarcode('96385074')).toEqual({ code: '96385074', format: 'ean_8' });
  });

  it('turns UPC-A into GTIN-13', () => {
    expect(normalizeBarcode('036000291452')).toEqual({ code: '0036000291452', format: 'upc_a' });
  });

  it('expands UPC-E to GTIN-13 when the decoder says so', () => {
    expect(normalizeBarcode('01234565', 'upc_e')).toEqual({
      code: '0012345000065',
      format: 'upc_e',
    });
  });

  it('falls back to UPC-E for 8 typed digits that are not a valid EAN-8', () => {
    expect(isValidGtin('04252614')).toBe(false);
    expect(normalizeBarcode('04252614')).toEqual({ code: '0042100005264', format: 'upc_e' });
    expect(normalizeBarcode('04252614', 'ean_8')).toBeNull();
  });

  it('ignores spaces and dashes', () => {
    expect(normalizeBarcode(' 4 006381-333931 ')?.code).toBe('4006381333931');
  });

  it('reduces GTIN-14 with indicator 0 to GTIN-13', () => {
    expect(normalizeBarcode('04006381333931')?.code).toBe('4006381333931');
    expect(normalizeBarcode('14006381333938')).toBeNull();
  });

  it('rejects wrong check digits, letters and other lengths', () => {
    expect(normalizeBarcode('4006381333932')).toBeNull();
    expect(normalizeBarcode('abc')).toBeNull();
    expect(normalizeBarcode('')).toBeNull();
    expect(normalizeBarcode('12345')).toBeNull();
    expect(normalizeBarcode('036000291453')).toBeNull();
  });
});

describe('encodeEan13', () => {
  it('produces 95 modules with guard patterns', () => {
    const modules = encodeEan13('4006381333931');
    expect(modules).toHaveLength(95);
    expect(modules.startsWith('101')).toBe(true);
    expect(modules.endsWith('101')).toBe(true);
    expect(modules.slice(45, 50)).toBe('01010');
  });

  it('encodes the known pattern of 5901234123457', () => {
    // reference pattern from the GS1 example barcode
    expect(encodeEan13('5901234123457')).toBe(
      '10100010110100111011001100100110111101001110101010110011011011001000010101110010011101000100101',
    );
  });

  it('rejects invalid codes', () => {
    expect(() => encodeEan13('4006381333932')).toThrow();
    expect(() => encodeEan13('96385074')).toThrow();
  });
});
