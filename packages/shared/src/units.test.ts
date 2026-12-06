import { describe, expect, it } from 'vitest';
import {
  UnitConversionError,
  availableUnits,
  findPieceServing,
  parseDecimalDe,
  toBaseAmount,
} from './units';

const egg = {
  base_unit: 'g' as const,
  servings: [
    { label: '1 Stück (M)', grams: 58 },
    { label: '1 Portion', grams: 116 },
  ],
};
const milk = {
  base_unit: 'ml' as const,
  servings: [{ label: '1 Glas', grams: 200 }],
  density_g_per_ml: 1.03,
};

describe('toBaseAmount', () => {
  it('passes through the base unit', () => {
    expect(toBaseAmount(120, 'g', egg)).toBe(120);
    expect(toBaseAmount(250, 'ml', milk)).toBe(250);
  });
  it('converts across g/ml using density (default 1)', () => {
    expect(toBaseAmount(100, 'ml', egg)).toBe(100);
    expect(toBaseAmount(103, 'g', milk)).toBeCloseTo(100);
    expect(toBaseAmount(100, 'ml', { ...egg, density_g_per_ml: 0.9 })).toBeCloseTo(90);
  });
  it('uses the piece serving for pieces', () => {
    expect(toBaseAmount(2, 'piece', egg)).toBe(116);
  });
  it('uses the named or first serving for servings', () => {
    expect(toBaseAmount(1.5, 'serving', milk)).toBe(300);
    expect(toBaseAmount(1, 'serving', egg, '1 Portion')).toBe(116);
  });
  it('throws when no fitting serving exists or quantity is invalid', () => {
    expect(() => toBaseAmount(1, 'piece', milk)).toThrow(UnitConversionError);
    expect(() => toBaseAmount(1, 'serving', { base_unit: 'g' })).toThrow(UnitConversionError);
    expect(() => toBaseAmount(1, 'serving', egg, 'nope')).toThrow(UnitConversionError);
    expect(() => toBaseAmount(-1, 'g', egg)).toThrow(UnitConversionError);
  });
});

describe('findPieceServing / availableUnits', () => {
  it('detects German piece labels', () => {
    expect(findPieceServing([{ label: 'Stück', grams: 10 }])?.grams).toBe(10);
    expect(findPieceServing([{ label: '1 Stk.', grams: 12 }])?.grams).toBe(12);
    expect(findPieceServing([{ label: '1 Scheibe', grams: 40 }])).toBeNull();
    expect(findPieceServing(null)).toBeNull();
  });
  it('lists units by what the food supports', () => {
    expect(availableUnits(egg)).toEqual(['g', 'ml', 'piece', 'serving']);
    expect(availableUnits(milk)).toEqual(['ml', 'g', 'serving']);
    expect(availableUnits({ base_unit: 'g' })).toEqual(['g', 'ml']);
  });
});

describe('parseDecimalDe', () => {
  it.each([
    ['1,5', 1.5],
    ['2', 2],
    ['1.234,5', 1234.5],
    [' 0,25 ', 0.25],
    ['3.5', 3.5],
  ])('parses %s', (input, expected) => {
    expect(parseDecimalDe(input)).toBe(expected);
  });
  it.each(['', 'abc', '1,2,3', '1e5'])('rejects %s', (input) => {
    expect(parseDecimalDe(input)).toBeNull();
  });
});
