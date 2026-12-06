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

describe('German wording', () => {
  // ADR 0052: messages address the user in du-form ("Bitte gib einen Namen ein."),
  // never as an impersonal infinitive ("Bitte einen Namen eingeben."). Button labels
  // without a full stop ("Zutat hinzufügen") stay infinitive.
  const INFINITIVES =
    '(eingeben|hinzufügen|versuchen|ausfüllen|angeben|zuordnen|prüfen|wählen|hochladen|geben|auswählen|eintragen|antippen|kopieren|ergänzen|reduzieren)';
  const bitteInfinitive = new RegExp(`\\bbitte\\b[^.!?–]*\\b${INFINITIVES}\\b`, 'i');
  const infinitiveSentence = new RegExp(`(?<!\\bzu )\\b${INFINITIVES}[.!]`, 'i');

  it('uses du-form instead of impersonal infinitives in messages', () => {
    const offenders = collectLeaves(de)
      .map((key) => [key, t(key as MessageKey)] as const)
      .filter(([, text]) => bitteInfinitive.test(text) || infinitiveSentence.test(text));
    expect(offenders).toEqual([]);
  });

  it('phrases validation messages in du-form', () => {
    expect(t('onboarding.body.rangeError', { min: 14, max: 110 })).toBe(
      'Bitte gib einen Wert zwischen 14 und 110 ein.',
    );
    expect(t('aiLogging.review.errorName')).toBe('Bitte gib einen Namen ein.');
    expect(t('aiLogging.review.errorGrams')).toBe('Bitte gib eine Menge zwischen 1 und 5.000 ein.');
    expect(t('aiLogging.review.errorEmpty')).toBe('Bitte füge mindestens ein Lebensmittel hinzu.');
    expect(t('aiLogging.review.errorSave')).toBe(
      'Speichern fehlgeschlagen. Bitte versuche es erneut.',
    );
  });

  it('flags the old impersonal style', () => {
    expect(bitteInfinitive.test('Bitte einen Namen eingeben.')).toBe(true);
    expect(infinitiveSentence.test('Mindestens ein Lebensmittel hinzufügen.')).toBe(true);
    expect(bitteInfinitive.test('Bitte gib einen Namen ein.')).toBe(false);
    expect(infinitiveSentence.test('Zutat hinzufügen')).toBe(false);
    expect(infinitiveSentence.test('Hier gibt es nichts zu kopieren.')).toBe(false);
  });
});

describe('formatNumber', () => {
  it('uses German decimals', () => {
    expect(formatNumber(1234.5)).toBe('1.234,5');
  });
});
