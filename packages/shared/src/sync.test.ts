import { describe, expect, it } from 'vitest';
import {
  RECORD_ID_LENGTH,
  acceptsUpdate,
  canMarkPushed,
  isPurgeable,
  maxCursor,
  PULL_OVERLAP_MS,
  pullFrom,
  newRecordId,
  nextModifiedAt,
  resolveIncoming,
} from './sync';
import { recordIdSchema } from './schemas';

describe('newRecordId', () => {
  it('generates PocketBase-format ids', () => {
    for (let i = 0; i < 200; i++) {
      const id = newRecordId();
      expect(id).toHaveLength(RECORD_ID_LENGTH);
      expect(recordIdSchema.safeParse(id).success).toBe(true);
    }
  });

  it('is unique enough', () => {
    const ids = new Set(Array.from({ length: 2000 }, () => newRecordId()));
    expect(ids.size).toBe(2000);
  });

  it('skips biased bytes (rejection sampling)', () => {
    // 252..255 are rejected; 0 → 'a', 35 → '9'
    let call = 0;
    const id = newRecordId((n) => {
      call++;
      return new Uint8Array(n).map((_, i) => (call === 1 && i % 2 === 0 ? 255 : i % 2 ? 35 : 0));
    });
    expect(id).toMatch(/^[a9]{15}$/);
  });
});

describe('resolveIncoming (last-write-wins)', () => {
  it('takes the server version when there is no local copy', () => {
    expect(resolveIncoming(undefined, { modified_at: 1 })).toBe('take-remote');
  });

  it('takes the server version when the local copy is clean, even if older', () => {
    expect(resolveIncoming({ modified_at: 10, dirty: 0 }, { modified_at: 20 })).toBe('take-remote');
    // server is the truth for clean records (e.g. a server-side correction)
    expect(resolveIncoming({ modified_at: 30, dirty: 0 }, { modified_at: 20 })).toBe('take-remote');
  });

  it('keeps a dirty local copy that is newer', () => {
    expect(resolveIncoming({ modified_at: 30, dirty: 1 }, { modified_at: 20 })).toBe('keep-local');
  });

  it('replaces a dirty local copy that is older', () => {
    expect(resolveIncoming({ modified_at: 10, dirty: 1 }, { modified_at: 20 })).toBe('take-remote');
  });

  it('keeps the dirty local copy on a tie', () => {
    expect(resolveIncoming({ modified_at: 20, dirty: 1 }, { modified_at: 20 })).toBe('keep-local');
  });
});

describe('acceptsUpdate (server rule)', () => {
  it('rejects older and accepts equal or newer updates', () => {
    expect(acceptsUpdate({ modified_at: 20 }, { modified_at: 19 })).toBe(false);
    expect(acceptsUpdate({ modified_at: 20 }, { modified_at: 20 })).toBe(true);
    expect(acceptsUpdate({ modified_at: 20 }, { modified_at: 21 })).toBe(true);
  });
});

describe('canMarkPushed', () => {
  it('only when the local copy is still the version that was sent', () => {
    expect(canMarkPushed({ modified_at: 5 }, { modified_at: 5 })).toBe(true);
    expect(canMarkPushed({ modified_at: 6 }, { modified_at: 5 })).toBe(false);
    expect(canMarkPushed(undefined, { modified_at: 5 })).toBe(false);
  });
});

describe('nextModifiedAt', () => {
  it('uses the clock and stays strictly increasing', () => {
    expect(nextModifiedAt(undefined, 1000)).toBe(1000);
    expect(nextModifiedAt(500, 1000)).toBe(1000);
    expect(nextModifiedAt(1000, 1000)).toBe(1001);
    expect(nextModifiedAt(2000, 1000)).toBe(2001);
  });
});

describe('maxCursor', () => {
  it('compares PocketBase timestamps', () => {
    expect(maxCursor('', '2026-12-06 10:00:00.000Z')).toBe('2026-12-06 10:00:00.000Z');
    expect(maxCursor('2026-12-06 10:00:00.100Z', '2026-12-06 10:00:00.020Z')).toBe(
      '2026-12-06 10:00:00.100Z',
    );
  });
});

describe('pullFrom', () => {
  it('reaches PULL_OVERLAP_MS back from the cursor in PocketBase format', () => {
    expect(PULL_OVERLAP_MS).toBe(60_000);
    expect(pullFrom('2026-12-06 10:00:30.123Z')).toBe('2026-12-06 09:59:30.123Z');
    expect(pullFrom('2026-12-06 00:00:00.000Z', 1000)).toBe('2026-12-05 23:59:59.000Z');
  });

  it('keeps a full pull and an unparseable cursor unchanged', () => {
    expect(pullFrom('')).toBe('');
    expect(pullFrom('not a date')).toBe('not a date');
  });

  it('sorts below the cursor as a string, like the server compares it', () => {
    const cursor = '2026-12-06 10:00:00.000Z';
    expect(pullFrom(cursor) < cursor).toBe(true);
  });
});

describe('isPurgeable', () => {
  const now = Date.UTC(2026, 11, 6);
  const day = 86400000;
  it('purges clean soft-deleted records older than 30 days', () => {
    expect(isPurgeable({ deleted: true, dirty: 0, modified_at: now - 31 * day }, now)).toBe(true);
    expect(isPurgeable({ deleted: true, dirty: 0, modified_at: now - 29 * day }, now)).toBe(false);
    expect(isPurgeable({ deleted: true, dirty: 1, modified_at: now - 31 * day }, now)).toBe(false);
    expect(isPurgeable({ deleted: false, dirty: 0, modified_at: now - 31 * day }, now)).toBe(false);
  });
});
