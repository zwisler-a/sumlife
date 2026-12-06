/**
 * Local calendar dates (`YYYY-MM-DD`). A log "date" is the user's local calendar date,
 * independent of UTC. All helpers work on plain strings to avoid time-zone drift.
 */
import type { LocalDate } from './types';

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isLocalDate(value: string): value is LocalDate {
  const m = DATE_RE.exec(value);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

function pad(n: number, width = 2): string {
  return String(n).padStart(width, '0');
}

/** Local calendar date of a Date (or epoch ms) in the runtime's time zone. */
export function toLocalDate(date: Date | number = new Date()): LocalDate {
  const d = typeof date === 'number' ? new Date(date) : date;
  return `${pad(d.getFullYear(), 4)}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Local calendar date of an instant in a specific IANA time zone (e.g. "Europe/Berlin"). */
export function toLocalDateInZone(date: Date | number, timeZone: string): LocalDate {
  const d = typeof date === 'number' ? new Date(date) : date;
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(d);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

function parseParts(date: LocalDate): [number, number, number] {
  if (!isLocalDate(date)) throw new RangeError(`invalid local date: ${date}`);
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return [y, m, d];
}

/** Midnight local time of the date, as a Date. */
export function parseLocalDate(date: LocalDate): Date {
  const [y, m, d] = parseParts(date);
  return new Date(y, m - 1, d);
}

/** Adds (or subtracts) whole calendar days. DST-safe because it uses UTC arithmetic. */
export function addDays(date: LocalDate, days: number): LocalDate {
  const [y, m, d] = parseParts(date);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return `${pad(dt.getUTCFullYear(), 4)}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}

/** Whole days from `a` to `b` (b - a). */
export function diffDays(a: LocalDate, b: LocalDate): number {
  const [ay, am, ad] = parseParts(a);
  const [by, bm, bd] = parseParts(b);
  return Math.round((Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / 86_400_000);
}

/** ISO weekday: 1 = Monday … 7 = Sunday. */
export function isoWeekday(date: LocalDate): number {
  const [y, m, d] = parseParts(date);
  const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return wd === 0 ? 7 : wd;
}

/** Monday of the week containing `date` (weeks run Monday–Sunday). */
export function startOfWeek(date: LocalDate): LocalDate {
  return addDays(date, 1 - isoWeekday(date));
}

/** All dates from `from` to `to` inclusive. */
export function dateRange(from: LocalDate, to: LocalDate): LocalDate[] {
  const n = diffDays(from, to);
  if (n < 0) return [];
  return Array.from({ length: n + 1 }, (_, i) => addDays(from, i));
}

/** The 7 dates (Mon–Sun) of the week containing `date`. */
export function weekDates(date: LocalDate): LocalDate[] {
  const start = startOfWeek(date);
  return dateRange(start, addDays(start, 6));
}

/** Age in full years on `onDate` for someone born in `birthYear` (birthday assumed 1 July). */
export function ageFromBirthYear(birthYear: number, onDate: LocalDate): number {
  const [y, m] = parseParts(onDate);
  return y - birthYear - (m < 7 ? 1 : 0);
}

const DE_DATE = new Intl.DateTimeFormat('de-DE', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
});
const DE_DATE_LONG = new Intl.DateTimeFormat('de-DE', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
});

/** "06.12.2026" */
export function formatDateDe(date: LocalDate): string {
  return DE_DATE.format(parseLocalDate(date));
}

/** "Sonntag, 6. Dezember" */
export function formatDateLongDe(date: LocalDate): string {
  return DE_DATE_LONG.format(parseLocalDate(date));
}
