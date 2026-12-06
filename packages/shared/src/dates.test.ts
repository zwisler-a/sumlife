import { describe, expect, it } from 'vitest';
import {
  addDays,
  ageFromBirthYear,
  dateRange,
  diffDays,
  formatDateDe,
  formatDateLongDe,
  isLocalDate,
  isoWeekday,
  parseLocalDate,
  startOfWeek,
  toLocalDate,
  toLocalDateInZone,
  weekDates,
} from './dates';

describe('isLocalDate', () => {
  it('accepts real calendar dates only', () => {
    expect(isLocalDate('2026-12-06')).toBe(true);
    expect(isLocalDate('2024-02-29')).toBe(true);
    expect(isLocalDate('2026-02-29')).toBe(false);
    expect(isLocalDate('2026-13-01')).toBe(false);
    expect(isLocalDate('2026-1-01')).toBe(false);
  });
});

describe('toLocalDate', () => {
  it('formats the local calendar date', () => {
    expect(toLocalDate(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05');
    expect(toLocalDate(new Date(2026, 11, 6, 0, 1).getTime())).toBe('2026-12-06');
  });
  it('round-trips with parseLocalDate', () => {
    expect(toLocalDate(parseLocalDate('2026-03-29'))).toBe('2026-03-29');
  });
  it('resolves dates in a given time zone', () => {
    const instant = Date.UTC(2026, 5, 30, 22, 30); // 00:30 next day in Berlin (CEST)
    expect(toLocalDateInZone(instant, 'Europe/Berlin')).toBe('2026-07-01');
    expect(toLocalDateInZone(instant, 'UTC')).toBe('2026-06-30');
  });
});

describe('date arithmetic', () => {
  it('adds days across month/year boundaries and DST changes', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(addDays('2026-03-28', 1)).toBe('2026-03-29');
    expect(addDays('2026-03-29', 1)).toBe('2026-03-30');
  });
  it('diffs days', () => {
    expect(diffDays('2026-01-01', '2026-12-31')).toBe(364);
    expect(diffDays('2026-03-30', '2026-03-28')).toBe(-2);
  });
  it('throws on invalid input', () => {
    expect(() => addDays('2026-02-30', 1)).toThrow(RangeError);
  });
});

describe('weeks', () => {
  it('uses ISO weekdays (Mon=1, Sun=7)', () => {
    expect(isoWeekday('2026-12-07')).toBe(1);
    expect(isoWeekday('2026-12-06')).toBe(7);
  });
  it('starts weeks on Monday', () => {
    expect(startOfWeek('2026-12-06')).toBe('2026-11-30');
    expect(startOfWeek('2026-12-07')).toBe('2026-12-07');
  });
  it('lists week dates and ranges', () => {
    expect(weekDates('2026-12-09')).toEqual([
      '2026-12-07',
      '2026-12-08',
      '2026-12-09',
      '2026-12-10',
      '2026-12-11',
      '2026-12-12',
      '2026-12-13',
    ]);
    expect(dateRange('2026-12-02', '2026-12-01')).toEqual([]);
  });
});

describe('misc', () => {
  it('computes age from birth year', () => {
    expect(ageFromBirthYear(1990, '2026-12-06')).toBe(36);
    expect(ageFromBirthYear(1990, '2026-03-01')).toBe(35);
  });
  it('formats in German', () => {
    expect(formatDateDe('2026-12-06')).toBe('06.12.2026');
    expect(formatDateLongDe('2026-12-06')).toBe('Sonntag, 6. Dezember');
  });
});
