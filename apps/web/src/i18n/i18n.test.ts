import { describe, expect, it } from 'vitest';
import { de, formatNumber, t, type MessageKey } from './index';

function collectLeaves(node: unknown, prefix = ''): string[] {
  if (typeof node === 'string') return [prefix];
  return Object.entries(node as Record<string, unknown>).flatMap(([k, v]) =>
    collectLeaves(v, prefix ? `${prefix}.${k}` : k),
  );
}

describe('t()', () => {
  it('returns German strings by key', () => {
    expect(t('nav.today')).toBe('Heute');
    expect(t('common.meals.breakfast')).toBe('Frühstück');
  });
  it('interpolates params with de-DE number formatting', () => {
    expect(t('sync.pending', { count: 3 })).toBe('3 ausstehend');
    expect(t('sync.pending', { count: 1234 })).toBe('1.234 ausstehend');
  });
  it('has singular variants for count strings', () => {
    expect(t('micros.weekHintOne')).toBe('Ø pro Tag an 1 eingetragenen Tag');
    expect(t('micros.weekHint', { count: 3 })).toBe('Ø pro Tag an 3 eingetragenen Tagen');
    expect(t('imports.weight.doneOne')).toBe('1 Gewichtseintrag importiert');
    expect(t('imports.weight.done', { count: 2 })).toBe('2 Gewichtseinträge importiert');
  });
  it('returns the key for unknown keys', () => {
    expect(t('does.not.exist' as MessageKey)).toBe('does.not.exist');
  });
  it('has no empty strings', () => {
    for (const key of collectLeaves(de)) expect(t(key as MessageKey)).not.toBe('');
  });
});

describe('formatNumber', () => {
  it('uses German decimals', () => {
    expect(formatNumber(1234.5)).toBe('1.234,5');
  });
});
