import { describe, expect, it } from 'vitest';
import vectors from './__fixtures__/health-connect-vectors.json';
import {
  activityDaySchema,
  weightEntrySchema,
  workoutSchema,
  profileSourcesSchema,
} from './schemas';
import {
  healthReadStart,
  healthRecordId,
  importsFromHealthConnect,
  mapHealthPayload,
  planHealthUpsert,
  sourceApp,
  type HealthRawPayload,
  type HealthSources,
} from './healthConnect';

const emptyPayload = (): HealthRawPayload => ({
  read_at: 0,
  days: [],
  weights: [],
  body_fat: [],
  lean_mass: [],
  bone_mass: [],
  exercises: [],
});

describe('healthRecordId', () => {
  it.each(vectors.ids)('$collection $external_id → $id', (v) => {
    expect(healthRecordId(v.owner, v.collection, v.external_id)).toBe(v.id);
  });

  it('produces valid PocketBase ids that differ per owner, collection and external id', () => {
    const ids = new Set([
      healthRecordId('aaaaaaaaaaaaaaa', 'weight_entries', 'hc:1'),
      healthRecordId('bbbbbbbbbbbbbbb', 'weight_entries', 'hc:1'),
      healthRecordId('aaaaaaaaaaaaaaa', 'workouts', 'hc:1'),
      healthRecordId('aaaaaaaaaaaaaaa', 'weight_entries', 'hc:2'),
    ]);
    expect(ids.size).toBe(4);
    for (const id of ids) expect(id).toMatch(/^[a-z0-9]{15}$/);
  });

  it('is stable for the same input (dedupe across foreground and background import)', () => {
    expect(healthRecordId('u', 'c', 'x')).toBe(healthRecordId('u', 'c', 'x'));
  });
});

describe('mapHealthPayload (shared vectors)', () => {
  it.each(vectors.mapping)('$name', (v) => {
    const result = mapHealthPayload(v.payload as HealthRawPayload, {
      owner: v.owner,
      sources: v.sources as HealthSources | null,
    });
    expect(result).toEqual(v.expected);
  });

  it('produces records that validate against the collection schemas', () => {
    for (const v of vectors.mapping) {
      const result = mapHealthPayload(v.payload as HealthRawPayload, {
        owner: v.owner,
        sources: v.sources as HealthSources | null,
      });
      const sync = { modified_at: 1, deleted: false };
      for (const w of result.weight_entries) weightEntrySchema.parse({ ...w, ...sync });
      for (const d of result.activity_days) activityDaySchema.parse({ ...d, ...sync });
      for (const w of result.workouts) workoutSchema.parse({ ...w, ...sync });
    }
  });
});

describe('mapHealthPayload rules', () => {
  const owner = 'user00000000001';

  it('ignores weights of other apps when an app is chosen (INT-5)', () => {
    const payload = emptyPayload();
    payload.weights = [
      { id: 'a', time: 1, kg: 80, origin: 'com.garmin' },
      { id: 'b', time: 2, kg: 81, origin: 'com.starfit' },
    ];
    const all = mapHealthPayload(payload, { owner, sources: { weight: 'health_connect' } });
    expect(all.weight_entries).toHaveLength(2);
    const starfit = mapHealthPayload(payload, {
      owner,
      sources: { weight: 'health_connect', weight_app: 'com.starfit' },
    });
    expect(starfit.weight_entries.map((w) => w.weight_kg)).toEqual([81]);
  });

  it('does not import weight when the weight source is manual', () => {
    const payload = emptyPayload();
    payload.weights = [{ id: 'a', time: 1, kg: 80, origin: 'x' }];
    expect(
      mapHealthPayload(payload, {
        owner,
        sources: { weight: 'manual', activity: 'health_connect' },
      }).weight_entries,
    ).toEqual([]);
  });

  it('uses lean mass as muscle mass when no bone mass exists', () => {
    const payload = emptyPayload();
    payload.weights = [{ id: 'a', time: 1000, kg: 80, origin: 'x' }];
    payload.lean_mass = [{ id: 'l', time: 1000, kg: 61.234, origin: 'x' }];
    const [w] = mapHealthPayload(payload, {
      owner,
      sources: { weight: 'health_connect' },
    }).weight_entries;
    expect(w?.muscle_mass_kg).toBe(61.23);
  });

  it('ignores implausible body fat values', () => {
    const payload = emptyPayload();
    payload.weights = [{ id: 'a', time: 1000, kg: 80, origin: 'x' }];
    payload.body_fat = [{ id: 'f', time: 1000, pct: 90, origin: 'x' }];
    const [w] = mapHealthPayload(payload, {
      owner,
      sources: { weight: 'health_connect' },
    }).weight_entries;
    expect(w?.body_fat_pct).toBe(0);
  });

  it('maps the same raw record to the same id on every import', () => {
    const payload = emptyPayload();
    payload.days = [{ date: '2026-12-01', steps: 100, active_kcal: 10, total_kcal: 1900 }];
    const a = mapHealthPayload(payload, { owner, sources: { activity: 'health_connect' } });
    payload.days[0]!.steps = 5000;
    const b = mapHealthPayload(payload, { owner, sources: { activity: 'health_connect' } });
    expect(a.activity_days[0]?.id).toBe(b.activity_days[0]?.id);
    expect(b.activity_days[0]?.steps).toBe(5000);
  });
});

describe('planHealthUpsert (shared vectors)', () => {
  it.each(vectors.upserts)('$name → $action', (v) => {
    expect(planHealthUpsert(v.existing, v.draft)).toBe(v.action);
  });
});

describe('sources', () => {
  it('reads source choice and app restriction', () => {
    const sources = profileSourcesSchema.parse({
      weight: 'health_connect',
      weight_app: 'com.starfit',
      activity: 'manual',
    });
    expect(importsFromHealthConnect(sources, 'weight')).toBe(true);
    expect(importsFromHealthConnect(sources, 'activity')).toBe(false);
    expect(importsFromHealthConnect(null, 'weight')).toBe(false);
    expect(sourceApp(sources, 'weight')).toBe('com.starfit');
    expect(sourceApp(sources, 'activity')).toBe('');
  });

  it('keeps older profiles without app fields valid', () => {
    expect(profileSourcesSchema.parse({ weight: 'manual' })).toEqual({ weight: 'manual' });
  });
});

describe('healthReadStart', () => {
  const now = new Date(2026, 11, 6, 15, 30).getTime();

  it('reads 30 days on the first sync', () => {
    expect(healthReadStart(null, now)).toBe(new Date(2026, 10, 6).getTime());
  });

  it('re-reads from midnight of the day before the last read', () => {
    const last = new Date(2026, 11, 6, 9, 0).getTime();
    expect(healthReadStart(last, now)).toBe(new Date(2026, 11, 5).getTime());
  });

  it('never reads more than 30 days back', () => {
    const last = new Date(2026, 5, 1).getTime();
    expect(healthReadStart(last, now)).toBe(new Date(2026, 10, 6).getTime());
  });
});
