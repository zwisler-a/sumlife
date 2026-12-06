import {
  importsFromHealthConnect,
  mapHealthPayload,
  planHealthUpsert,
  type HealthRawPayload,
  type HealthSources,
} from '@sumlife/shared';
import type { DataSession, RecordInput, RepoFactory, Repository } from '../../data';
import type { HealthBridge } from './bridge';

export type ImportCounts = { created: number; updated: number; skipped: number };

/**
 * Writes a Health Connect payload through the sync repositories (Dexie first, then pushed by
 * the sync engine like any other change). Dedupe: deterministic ids + `planHealthUpsert`
 * (records the user deleted stay deleted).
 */
export async function importHealthPayload(
  repo: RepoFactory,
  owner: string,
  payload: HealthRawPayload,
  sources: HealthSources | null,
): Promise<ImportCounts> {
  const mapped = mapHealthPayload(payload, { owner, sources });
  const counts: ImportCounts = { created: 0, updated: 0, skipped: 0 };

  const apply = async <C extends 'weight_entries' | 'activity_days' | 'workouts'>(
    r: Repository<C>,
    drafts: readonly (RecordInput<C> & { id: string })[],
  ) => {
    for (const draft of drafts) {
      const existing = await r.get(draft.id, { includeDeleted: true });
      const action = planHealthUpsert(
        existing as Record<string, unknown> | undefined,
        draft as Record<string, unknown>,
      );
      if (action === 'skip') {
        counts.skipped += 1;
        continue;
      }
      await r.put(draft);
      counts[action === 'create' ? 'created' : 'updated'] += 1;
    }
  };

  await apply(repo('weight_entries'), mapped.weight_entries);
  await apply(repo('activity_days'), mapped.activity_days);
  await apply(repo('workouts'), mapped.workouts);
  return counts;
}

export type HealthSyncResult =
  | { kind: 'imported'; counts: ImportCounts; at: number }
  | { kind: 'no_sources' }
  | { kind: 'unavailable' }
  | { kind: 'no_permissions' };

export type HealthAuth = { serverUrl: string; token: string };

/** The signed-in user's `profiles.sources` from the local database. */
export async function loadSources(session: DataSession): Promise<HealthSources | null> {
  const profiles = await session.repo('profiles').query();
  return profiles.find((p) => p.owner === session.userId)?.sources ?? null;
}

/**
 * Foreground import on app open: hands the account to the native worker, reads everything
 * since the last import, writes it locally and marks the read as done.
 */
export async function syncHealthConnect(
  bridge: HealthBridge,
  session: DataSession,
  auth: HealthAuth,
): Promise<HealthSyncResult> {
  const sources = await loadSources(session);
  await bridge.configure({
    serverUrl: auth.serverUrl,
    userId: session.userId,
    token: auth.token,
    sources,
  });
  if (
    !importsFromHealthConnect(sources, 'weight') &&
    !importsFromHealthConnect(sources, 'activity')
  )
    return { kind: 'no_sources' };
  const status = await bridge.getStatus();
  if (status.availability !== 'available') return { kind: 'unavailable' };
  if (status.permissions.length === 0) return { kind: 'no_permissions' };
  const payload = await bridge.read({ sources });
  const counts = await importHealthPayload(session.repo, session.userId, payload, sources);
  await bridge.commit({ readAt: payload.read_at });
  return { kind: 'imported', counts, at: Date.now() };
}
