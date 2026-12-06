import PocketBase from 'pocketbase';
import { describe, expect, it, vi } from 'vitest';
import { PAGE_SIZE, PocketBaseRemote } from './remote';

function remoteWithSpy() {
  const pb = new PocketBase('http://127.0.0.1:1');
  const getList = vi.fn().mockResolvedValue({ items: [] });
  vi.spyOn(pb, 'collection').mockReturnValue({ getList } as never);
  return { remote: new PocketBaseRemote(pb, 'useraaaaaaaaaaa'), getList };
}

describe('PocketBaseRemote.list', () => {
  it('reads the first page with updated >= cursor, sorted by updated,id', async () => {
    const { remote, getList } = remoteWithSpy();
    await remote.list('log_entries', '2026-12-06 10:00:00.000Z');
    expect(getList).toHaveBeenCalledWith(1, PAGE_SIZE, {
      filter: 'updated >= "2026-12-06 10:00:00.000Z"',
      sort: 'updated,id',
      skipTotal: true,
    });
  });

  it('reads next pages by keyset after the last row, never by offset', async () => {
    const { remote, getList } = remoteWithSpy();
    await remote.list('foods', '2026-12-06 10:00:00.000Z', {
      updated: '2026-12-06 10:05:00.000Z',
      id: 'abcdefghijklmno',
    });
    expect(getList).toHaveBeenCalledWith(1, PAGE_SIZE, {
      filter:
        'owner = "useraaaaaaaaaaa" && (updated > "2026-12-06 10:05:00.000Z" || ' +
        '(updated = "2026-12-06 10:05:00.000Z" && id > "abcdefghijklmno"))',
      sort: 'updated,id',
      skipTotal: true,
    });
  });
});
