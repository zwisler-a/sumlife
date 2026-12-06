/**
 * CSV weight import (ACC-9, T16): parse "date, weight, optional body fat" rows from a CSV file
 * (comma, semicolon or tab separated; German decimal commas; optional header), validate them and
 * mark rows that already exist so a re-import does not create duplicates.
 */
import { isLocalDate, toLocalDate } from './dates';
import { combineDateTime } from './logging';

export const CSV_WEIGHT_MIN_KG = 20;
export const CSV_WEIGHT_MAX_KG = 400;
export const CSV_BODY_FAT_MAX = 75;
/** Time used when a row has a date only (typical morning weigh-in). */
export const CSV_DEFAULT_TIME = '08:00';
/** Two weights closer than this (kg) on the same day count as the same measurement. */
export const CSV_DUPLICATE_TOLERANCE_KG = 0.05;
export const CSV_MAX_ROWS = 5000;

export type WeightCsvInvalidReason =
  'date' | 'future' | 'weight' | 'weight_range' | 'body_fat' | 'columns';

export type WeightCsvRow =
  | {
      line: number;
      status: 'new' | 'duplicate';
      /** duplicate: `existing` = already stored, `file` = earlier row of the same file. */
      duplicateOf?: 'existing' | 'file';
      date: string;
      time: string;
      measured_at: number;
      weight_kg: number;
      /** 0 = not given. */
      body_fat_pct: number;
      external_id: string;
    }
  | { line: number; status: 'invalid'; reason: WeightCsvInvalidReason; raw: string };

export type WeightCsvResult = {
  rows: WeightCsvRow[];
  hasHeader: boolean;
  delimiter: string;
  counts: { new: number; duplicate: number; invalid: number };
  /** True when the file had more data rows than CSV_MAX_ROWS (the rest is ignored). */
  truncated: boolean;
};

/** An existing weight entry (only the fields dedupe needs). */
export type ExistingWeight = {
  measured_at: number;
  weight_kg: number;
  external_id?: string;
  deleted?: boolean;
};

function detectDelimiter(firstLine: string): string {
  if (firstLine.includes(';')) return ';';
  if (firstLine.includes('\t')) return '\t';
  return ',';
}

/** Splits one CSV line (RFC 4180 quotes, doubled quotes inside). */
export function splitCsvLine(line: string, delimiter: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (quoted) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === delimiter) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

/**
 * Parses a date (and optional time) in the formats scales and spreadsheets export:
 * `2026-03-01`, `2026-03-01 07:30[:00]`, `2026-03-01T07:30:00[Z|±hh:mm]`, `01.03.2026`,
 * `1.3.26 07:30`. Returns the local date and time `HH:MM`; instants with a zone are converted to
 * the runtime's local time.
 */
export function parseCsvDateTime(value: string): { date: string; time: string | null } | null {
  const v = value.trim();
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ](\d{1,2}):(\d{2})(?::\d{2}(?:\.\d+)?)?)?$/.exec(
    v,
  );
  if (iso) {
    const date = `${iso[1]}-${pad(Number(iso[2]))}-${pad(Number(iso[3]))}`;
    if (!isLocalDate(date)) return null;
    return { date, time: iso[4] !== undefined ? timeOf(Number(iso[4]), Number(iso[5])) : null };
  }
  const zoned = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})$/.exec(
    v,
  );
  if (zoned) {
    const ms = Date.parse(v);
    if (Number.isNaN(ms)) return null;
    const d = new Date(ms);
    return { date: toLocalDate(d), time: timeOf(d.getHours(), d.getMinutes()) };
  }
  const de = /^(\d{1,2})\.(\d{1,2})\.(\d{2}|\d{4})(?:,?\s+(\d{1,2}):(\d{2})(?::\d{2})?)?$/.exec(v);
  if (de) {
    const year = de[3]!.length === 2 ? 2000 + Number(de[3]) : Number(de[3]);
    const date = `${year}-${pad(Number(de[2]))}-${pad(Number(de[1]))}`;
    if (!isLocalDate(date)) return null;
    return { date, time: de[4] !== undefined ? timeOf(Number(de[4]), Number(de[5])) : null };
  }
  return null;
}

function timeOf(h: number, m: number): string | null {
  if (h > 23 || m > 59) return null;
  return `${pad(h)}:${pad(m)}`;
}

/** Parses a number with a decimal comma or point ("82,5", "82.5", "82,5 kg", "18 %"). */
export function parseCsvNumber(value: string): number | null {
  const v = value
    .trim()
    .replace(/\s*(kg|%)$/i, '')
    .replace(/\s/g, '');
  if (v === '') return null;
  if (!/^-?\d+(?:[.,]\d+)?$/.test(v)) return null;
  const n = Number(v.replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}

const HEADER_PATTERNS: Record<'date' | 'weight' | 'fat', RegExp> = {
  date: /^(datum|date|zeit|time|tag|day|zeitpunkt|messzeit|measured_at|timestamp)/i,
  weight: /(gewicht|weight|kg|masse)/i,
  fat: /(fett|fat|kfa)/i,
};

type Columns = { date: number; weight: number; fat: number | null };

function columnsFromHeader(cells: string[]): Columns | null {
  const find = (key: keyof typeof HEADER_PATTERNS, exclude: number[] = []) =>
    cells.findIndex((c, i) => !exclude.includes(i) && HEADER_PATTERNS[key].test(c));
  const date = find('date');
  // "Körperfett (%)" must not be taken as the weight column
  const fat = find('fat');
  const weight = find(
    'weight',
    [date, fat].filter((i) => i >= 0),
  );
  if (date < 0 || weight < 0) return null;
  return { date, weight, fat: fat >= 0 ? fat : null };
}

/** Stable id of an imported row, so re-importing the same file is recognised. */
export function csvWeightExternalId(date: string, time: string, weightKg: number): string {
  return `csv:${date}T${time}:${weightKg}`;
}

/**
 * Parses CSV text into preview rows. `existing` are the stored weight entries (any source);
 * a row is a duplicate when an entry has the same external id, or the same local date and a
 * weight within CSV_DUPLICATE_TOLERANCE_KG — or when an earlier row of the file is.
 */
export function parseWeightCsv(
  text: string,
  existing: readonly ExistingWeight[] = [],
  today: string = toLocalDate(),
): WeightCsvResult {
  const lines = text
    .replace(/^\uFEFF/, '')
    .split(/\r\n|\n|\r/)
    .map((l, i) => ({ text: l, line: i + 1 }))
    .filter((l) => l.text.trim() !== '');
  const delimiter = lines.length ? detectDelimiter(lines[0]!.text) : ',';
  let columns: Columns = { date: 0, weight: 1, fat: 2 };
  let hasHeader = false;
  if (lines.length) {
    const first = splitCsvLine(lines[0]!.text, delimiter);
    if (!parseCsvDateTime(first[0] ?? '')) {
      const fromHeader = columnsFromHeader(first);
      hasHeader = true;
      if (fromHeader) columns = fromHeader;
    }
  }
  const data = hasHeader ? lines.slice(1) : lines;
  const truncated = data.length > CSV_MAX_ROWS;

  const live = existing.filter((e) => !e.deleted);
  const existingIds = new Set(live.map((e) => e.external_id).filter((id): id is string => !!id));
  const byDate = new Map<string, number[]>();
  for (const e of live) {
    const d = toLocalDate(e.measured_at);
    byDate.set(d, [...(byDate.get(d) ?? []), e.weight_kg]);
  }
  const seenIds = new Set<string>();
  const seenByDate = new Map<string, number[]>();
  const near = (list: number[] | undefined, w: number) =>
    !!list?.some((x) => Math.abs(x - w) < CSV_DUPLICATE_TOLERANCE_KG);

  const rows: WeightCsvRow[] = [];
  for (const { text: raw, line } of data.slice(0, CSV_MAX_ROWS)) {
    const cells = splitCsvLine(raw, delimiter);
    const invalid = (reason: WeightCsvInvalidReason) =>
      rows.push({ line, status: 'invalid', reason, raw });
    if (cells.length <= Math.max(columns.date, columns.weight)) {
      invalid('columns');
      continue;
    }
    const when = parseCsvDateTime(cells[columns.date]!);
    if (!when || (when.time === null && /\d{1,2}:\d{2}/.test(cells[columns.date]!))) {
      invalid('date');
      continue;
    }
    if (when.date > today) {
      invalid('future');
      continue;
    }
    const weight = parseCsvNumber(cells[columns.weight]!);
    if (weight === null) {
      invalid('weight');
      continue;
    }
    if (weight < CSV_WEIGHT_MIN_KG || weight > CSV_WEIGHT_MAX_KG) {
      invalid('weight_range');
      continue;
    }
    let fat = 0;
    const fatCell = columns.fat !== null ? (cells[columns.fat] ?? '') : '';
    if (fatCell.trim() !== '') {
      const parsed = parseCsvNumber(fatCell);
      if (parsed === null || parsed < 0 || parsed > CSV_BODY_FAT_MAX) {
        invalid('body_fat');
        continue;
      }
      fat = parsed;
    }
    const time = when.time ?? CSV_DEFAULT_TIME;
    const weight_kg = Math.round(weight * 100) / 100;
    const body_fat_pct = Math.round(fat * 10) / 10;
    const external_id = csvWeightExternalId(when.date, time, weight_kg);
    let duplicateOf: 'existing' | 'file' | undefined;
    if (existingIds.has(external_id) || near(byDate.get(when.date), weight_kg)) {
      duplicateOf = 'existing';
    } else if (seenIds.has(external_id) || near(seenByDate.get(when.date), weight_kg)) {
      duplicateOf = 'file';
    }
    seenIds.add(external_id);
    seenByDate.set(when.date, [...(seenByDate.get(when.date) ?? []), weight_kg]);
    rows.push({
      line,
      status: duplicateOf ? 'duplicate' : 'new',
      ...(duplicateOf ? { duplicateOf } : {}),
      date: when.date,
      time,
      measured_at: combineDateTime(when.date, time),
      weight_kg,
      body_fat_pct,
      external_id,
    });
  }
  const counts = { new: 0, duplicate: 0, invalid: 0 };
  for (const r of rows) counts[r.status]++;
  return { rows, hasHeader, delimiter, counts, truncated };
}
