// Unit tests for server/pb_hooks/lib/legacyRecipes.js (ADR-0086): what a client that still
// syncs the removed recipes collection gets back.
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

type LegacyLib = {
  MAX_PER_PAGE: number;
  emptyPage: (perPage: unknown) => {
    page: number;
    perPage: number;
    totalItems: number;
    totalPages: number;
    items: unknown[];
  };
  discardedRecord: (
    body: unknown,
    id: string,
    userId: string,
    now: Date,
  ) => Record<string, unknown>;
};

const require = createRequire(import.meta.url);
const legacy = require('../pb_hooks/lib/legacyRecipes.js') as LegacyLib;
const sync = require('../pb_hooks/lib/sync.js') as { SYNCED_COLLECTIONS: string[] };
const account = require('../pb_hooks/lib/account.js') as {
  OWNED_COLLECTIONS: { name: string }[];
};

describe('removed recipes (ADR-0086)', () => {
  it('are neither synced, purged, exported nor deleted with the account', () => {
    expect(sync.SYNCED_COLLECTIONS).not.toContain('recipes');
    expect(account.OWNED_COLLECTIONS.map((c) => c.name)).not.toContain('recipes');
  });

  it('answers an old client’s pull with an empty page', () => {
    expect(legacy.emptyPage('200')).toEqual({
      page: 1,
      perPage: 200,
      totalItems: -1,
      totalPages: -1,
      items: [],
    });
    expect(legacy.emptyPage(undefined).perPage).toBe(30);
    expect(legacy.emptyPage('abc').perPage).toBe(30);
    expect(legacy.emptyPage('999999').perPage).toBe(legacy.MAX_PER_PAGE);
  });

  it('echoes an old client’s push as saved, owned by the caller', () => {
    const now = new Date('2026-12-20T10:00:00.000Z');
    const created = legacy.discardedRecord(
      { id: 'r1', owner: 'someone-else', name: 'Curry', modified_at: 5 },
      '',
      'u1',
      now,
    );
    expect(created).toEqual({
      id: 'r1',
      owner: 'u1',
      name: 'Curry',
      modified_at: 5,
      collectionName: 'recipes',
      created: '2026-12-20 10:00:00.000Z',
      updated: '2026-12-20 10:00:00.000Z',
    });
    const updated = legacy.discardedRecord({ id: 'other', modified_at: 6 }, 'r1', 'u1', now);
    expect(updated).toMatchObject({ id: 'r1', owner: 'u1', modified_at: 6 });
    expect(legacy.discardedRecord(null, 'r2', 'u1', now)).toMatchObject({ id: 'r2', owner: 'u1' });
  });
});
