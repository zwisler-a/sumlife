/**
 * Health Connect import (INT-1, INT-2, INT-3, INT-5, task T14). Pure mapping from the raw
 * payload the Android shell reads out of Health Connect to Sumlife records, plus dedupe.
 *
 * The same rules are implemented in Kotlin for the background worker
 * (`android/app/src/main/java/app/sumlife/health/HealthMapper.kt`). Both implementations are
 * tested against `__fixtures__/health-connect-vectors.json`; change both together.
 *
 * Decisions (ADR "Health Connect import"):
 * - Record ids are derived from (owner, collection, external_id), so the foreground import
 *   (WebView → repositories) and the background worker (native → PocketBase API) write the same
 *   record and never create duplicates.
 * - A type is imported only when `profiles.sources[type] === 'health_connect'` (INT-5). An
 *   optional `<type>_app` package name restricts it to one Health Connect app (e.g. only the
 *   Starfit app for weight even if Garmin also writes weight).
 * - A record the user deleted in Sumlife (soft delete) is never resurrected by a later import.
 */
import type {
  ActivityDayRecord,
  ProfileRecord,
  WeightEntryRecord,
  WorkoutRecord,
} from './schemas';

// ---------------------------------------------------------------- raw payload (native → JS)

/** One weight measurement (Health Connect `WeightRecord`). */
export type HcWeightSample = { id: string; time: number; kg: number; origin: string };
/** Body fat percentage (`BodyFatRecord`). */
export type HcBodyFatSample = { id: string; time: number; pct: number; origin: string };
/** Lean body mass / bone mass (`LeanBodyMassRecord`, `BoneMassRecord`). */
export type HcMassSample = { id: string; time: number; kg: number; origin: string };
/**
 * Daily aggregate in the device's local time zone. `null` = no data of that type that day.
 * Aggregates are already restricted to the chosen activity app by the native reader.
 */
export type HcDay = {
  date: string;
  steps: number | null;
  active_kcal: number | null;
  total_kcal: number | null;
};
/** Exercise session; `type` is a Sumlife workout key (see `WORKOUT_TYPES`). */
export type HcExercise = {
  id: string;
  start: number;
  end: number;
  type: string;
  kcal: number | null;
  distance_m: number | null;
  origin: string;
};

/** What `SumlifeHealth.read()` returns. */
export type HealthRawPayload = {
  /** Epoch ms when the read started; pass to `commit()` after a successful import. */
  read_at: number;
  days: HcDay[];
  weights: HcWeightSample[];
  body_fat: HcBodyFatSample[];
  lean_mass: HcMassSample[];
  bone_mass: HcMassSample[];
  exercises: HcExercise[];
};

/** Workout keys the native reader produces (T15 shows German labels for them). */
export const WORKOUT_TYPES = [
  'running',
  'walking',
  'hiking',
  'cycling',
  'swimming',
  'strength',
  'hiit',
  'yoga',
  'rowing',
  'elliptical',
  'team_sport',
  'racket_sport',
  'winter_sport',
  'other',
] as const;
export type WorkoutType = (typeof WORKOUT_TYPES)[number];

// ---------------------------------------------------------------- sources (INT-5)

export type HealthSources = NonNullable<ProfileRecord['sources']>;

/** True when the user chose Health Connect as the source of this data type. */
export function importsFromHealthConnect(
  sources: HealthSources | null | undefined,
  type: 'weight' | 'activity',
): boolean {
  return sources?.[type] === 'health_connect';
}

/** Package name a type is restricted to, or '' for every app. */
export function sourceApp(
  sources: HealthSources | null | undefined,
  type: 'weight' | 'activity',
): string {
  return (type === 'weight' ? sources?.weight_app : sources?.activity_app) ?? '';
}

// ---------------------------------------------------------------- record ids

const MASK64 = (1n << 64n) - 1n;
const FNV_OFFSET = 0xcbf29ce484222325n;
const FNV_PRIME = 0x100000001b3n;

function utf8(text: string): number[] {
  const bytes: number[] = [];
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    if (cp < 0x80) bytes.push(cp);
    else if (cp < 0x800) bytes.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
    else if (cp < 0x10000)
      bytes.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
    else
      bytes.push(
        0xf0 | (cp >> 18),
        0x80 | ((cp >> 12) & 0x3f),
        0x80 | ((cp >> 6) & 0x3f),
        0x80 | (cp & 0x3f),
      );
  }
  return bytes;
}

/** 64-bit FNV-1a over the UTF-8 bytes of `text`. */
export function fnv1a64(text: string): bigint {
  let hash = FNV_OFFSET;
  for (const byte of utf8(text)) {
    hash ^= BigInt(byte);
    hash = (hash * FNV_PRIME) & MASK64;
  }
  return hash;
}

/**
 * Deterministic PocketBase record id (15 chars [a-z0-9]) for an imported record:
 * last 8 base-36 digits of FNV-1a("a|key") + last 7 of FNV-1a("b|key"),
 * key = `owner|collection|external_id`.
 */
export function healthRecordId(owner: string, collection: string, externalId: string): string {
  const key = `${owner}|${collection}|${externalId}`;
  const a = fnv1a64(`a|${key}`).toString(36).padStart(13, '0');
  const b = fnv1a64(`b|${key}`).toString(36).padStart(13, '0');
  return a.slice(-8) + b.slice(-7);
}

// ---------------------------------------------------------------- mapping

type Draft<T> = Omit<T, 'modified_at' | 'deleted' | 'created' | 'updated'>;
export type HealthWeightDraft = Draft<WeightEntryRecord>;
export type HealthActivityDayDraft = Draft<ActivityDayRecord>;
export type HealthWorkoutDraft = Draft<WorkoutRecord>;

export type HealthImport = {
  weight_entries: HealthWeightDraft[];
  activity_days: HealthActivityDayDraft[];
  workouts: HealthWorkoutDraft[];
};

/** Body composition samples count for a weight when measured within this window. */
export const BODY_COMPOSITION_WINDOW_MS = 10 * 60_000;

const round = (value: number, decimals: number): number => {
  const f = 10 ** decimals;
  return Math.round(value * f) / f;
};

function nearest<T extends { time: number; origin: string }>(
  samples: readonly T[],
  time: number,
  origin: string,
): T | undefined {
  let best: T | undefined;
  let bestDelta = Infinity;
  for (const s of samples) {
    if (s.origin !== origin) continue;
    const delta = Math.abs(s.time - time);
    if (delta <= BODY_COMPOSITION_WINDOW_MS && delta < bestDelta) {
      best = s;
      bestDelta = delta;
    }
  }
  return best;
}

const matchesApp = (app: string, origin: string): boolean => app === '' || app === origin;

/**
 * Maps a raw payload to Sumlife record drafts (without `modified_at`/`deleted`).
 *
 * - Weight: one entry per `WeightRecord` (plausible 20–400 kg). Body fat (1–75 %) and lean
 *   body mass from the same app within ±10 min are merged in; `muscle_mass_kg` = lean mass −
 *   bone mass when both exist, else lean mass, else 0.
 * - Activity: one `activity_days` record per day with any value > 0 (`external_id`
 *   `hc:day:<date>`), and one workout per exercise session (end ≥ start).
 * - Values are rounded: kg 2 decimals, % 1 decimal, kcal/steps/metres whole numbers.
 * - Output is sorted (weights by time, days by date, workouts by start) for stable comparison.
 */
export function mapHealthPayload(
  payload: HealthRawPayload,
  options: { owner: string; sources: HealthSources | null | undefined },
): HealthImport {
  const { owner, sources } = options;
  const result: HealthImport = { weight_entries: [], activity_days: [], workouts: [] };

  if (importsFromHealthConnect(sources, 'weight')) {
    const app = sourceApp(sources, 'weight');
    const bodyFat = payload.body_fat.filter((s) => s.pct >= 1 && s.pct <= 75);
    const lean = payload.lean_mass.filter((s) => s.kg > 0);
    const bone = payload.bone_mass.filter((s) => s.kg > 0);
    for (const w of payload.weights) {
      if (!matchesApp(app, w.origin) || !(w.kg >= 20 && w.kg <= 400) || w.time < 0) continue;
      const fat = nearest(bodyFat, w.time, w.origin);
      const leanKg = nearest(lean, w.time, w.origin)?.kg ?? 0;
      const boneKg = nearest(bone, w.time, w.origin)?.kg ?? 0;
      const muscle = leanKg > 0 && boneKg > 0 && leanKg > boneKg ? leanKg - boneKg : leanKg;
      const externalId = `hc:${w.id}`;
      result.weight_entries.push({
        id: healthRecordId(owner, 'weight_entries', externalId),
        owner,
        measured_at: Math.round(w.time),
        weight_kg: round(w.kg, 2),
        body_fat_pct: fat ? round(fat.pct, 1) : 0,
        muscle_mass_kg: round(muscle, 2),
        source: 'health_connect',
        external_id: externalId,
      });
    }
    result.weight_entries.sort((a, b) => a.measured_at - b.measured_at);
  }

  if (importsFromHealthConnect(sources, 'activity')) {
    const app = sourceApp(sources, 'activity');
    for (const d of payload.days) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d.date)) continue;
      const steps = Math.max(0, Math.round(d.steps ?? 0));
      const active = Math.max(0, Math.round(d.active_kcal ?? 0));
      const total = Math.max(0, Math.round(d.total_kcal ?? 0));
      if (steps === 0 && active === 0 && total === 0) continue;
      const externalId = `hc:day:${d.date}`;
      result.activity_days.push({
        id: healthRecordId(owner, 'activity_days', externalId),
        owner,
        date: d.date,
        active_kcal: active,
        total_kcal: total,
        steps,
        source: 'health_connect',
        external_id: externalId,
      });
    }
    result.activity_days.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

    for (const e of payload.exercises) {
      if (!matchesApp(app, e.origin) || e.start < 0 || e.end < e.start) continue;
      const externalId = `hc:${e.id}`;
      result.workouts.push({
        id: healthRecordId(owner, 'workouts', externalId),
        owner,
        start: Math.round(e.start),
        end: Math.round(e.end),
        type: (WORKOUT_TYPES as readonly string[]).includes(e.type) ? e.type : 'other',
        kcal: Math.max(0, Math.round(e.kcal ?? 0)),
        distance_m: Math.max(0, Math.round(e.distance_m ?? 0)),
        source: 'health_connect',
        external_id: externalId,
      });
    }
    result.workouts.sort((a, b) => a.start - b.start);
  }

  return result;
}

// ---------------------------------------------------------------- dedupe

export type UpsertAction = 'create' | 'update' | 'skip';

/**
 * What to do with an imported draft given the stored record with the same id:
 * none → create; soft-deleted by the user → skip (never resurrect); same values → skip;
 * otherwise update. Only the draft's own fields are compared (sync fields are ignored).
 */
export function planHealthUpsert(
  existing: (Record<string, unknown> & { deleted?: boolean }) | null | undefined,
  draft: Record<string, unknown>,
): UpsertAction {
  if (!existing) return 'create';
  if (existing.deleted) return 'skip';
  for (const [key, value] of Object.entries(draft)) {
    if (key === 'id' || key === 'owner') continue;
    if (existing[key] !== value) return 'update';
  }
  return 'skip';
}

// ---------------------------------------------------------------- read window

/** Days read on the very first sync. */
export const HEALTH_FIRST_SYNC_DAYS = 30;
/** Each later sync re-reads from the start of the day before the last read (late watch syncs). */
export const HEALTH_LOOKBACK_DAYS = 1;

/**
 * Start (epoch ms, local midnight) of the time range to read. `lastReadAt` null → 30 days
 * back from today's midnight; otherwise midnight of the day before the last read, but never
 * more than 30 days back.
 */
export function healthReadStart(lastReadAt: number | null, now: number): number {
  const midnight = (ms: number): Date => {
    const d = new Date(ms);
    d.setHours(0, 0, 0, 0);
    return d;
  };
  const earliest = midnight(now);
  earliest.setDate(earliest.getDate() - HEALTH_FIRST_SYNC_DAYS);
  if (lastReadAt === null) return earliest.getTime();
  const start = midnight(lastReadAt);
  start.setDate(start.getDate() - HEALTH_LOOKBACK_DAYS);
  return Math.max(start.getTime(), earliest.getTime());
}
