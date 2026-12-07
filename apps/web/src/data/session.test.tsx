import { describe, expect, it, vi } from 'vitest';
import Dexie from 'dexie';
import { act, render, screen } from '@testing-library/react';
import { dbName } from './db';
import { SessionManager, createSession } from './session';
import { FakeRemote, FakeServer, logEntryInput } from './testing';
import { RemoteError } from './remote';
import { SyncStatusIndicator } from '../app/SyncStatusIndicator';

async function exists(name: string) {
  return (await Dexie.getDatabaseNames()).includes(name);
}

function manager(server = new FakeServer()) {
  return new SessionManager((userId) => createSession(userId, new FakeRemote(server, userId)));
}

describe('SessionManager', () => {
  it('opens the user database on sign-in and deletes it on an explicit sign-out', async () => {
    const m = manager();
    const listener = vi.fn();
    m.subscribe(listener);
    await m.setUser('sessionuser0001');
    const session = m.get()!;
    expect(session.userId).toBe('sessionuser0001');
    expect(session.db.name).toBe(dbName('sessionuser0001'));
    await session.repo('log_entries').put(logEntryInput());
    expect(await exists('sumlife-sessionuser0001')).toBe(true);
    expect(listener).toHaveBeenCalled();

    await m.purge();
    expect(m.get()).toBeNull();
    expect(await exists('sumlife-sessionuser0001')).toBe(false);
    expect(m.getStatus()).toMatchObject({ pending: 0, error: null });
  });

  it('keeps unsynced changes when the auth store is cleared (token rejected) and resumes them for the same user', async () => {
    const server = new FakeServer();
    const remote = new FakeRemote(server, 'sessionuser0005');
    remote.online = false; // pushes fail, as they do with a rejected token
    const m = new SessionManager((userId) => createSession(userId, remote));
    await m.setUser('sessionuser0005');
    const entry = await m.get()!.repo('log_entries').put(logEntryInput());
    await m.get()!.db.ai_queue.add({
      id: 'aiqueue00000001',
      kind: 'text',
      payload: { text: 'Apfel' },
      status: 'pending',
      attempts: 0,
      created_at: 1,
      updated_at: 1,
      next_attempt_at: Date.now() + 86_400_000, // the processor leaves it alone
    });
    expect(await m.unsyncedCount()).toBe(2);

    await m.setUser(null); // what pb.authStore.clear() after a 401 refresh does
    expect(m.get()).toBeNull();
    expect(await exists('sumlife-sessionuser0005')).toBe(true);
    expect(await m.unsyncedCount()).toBe(0); // nothing open

    // signing in again as the same user reopens the kept data and pushes it
    remote.online = true;
    await m.setUser('sessionuser0005');
    const local = await m.get()!.db.records('log_entries').get(entry.id);
    expect(local).toBeDefined();
    expect(await m.get()!.db.ai_queue.count()).toBe(1);
    await m.get()!.engine.syncNow();
    expect(server.data.get('log_entries')?.has(entry.id)).toBe(true);
    await m.purge();
  });

  it('pushes pending changes before sign-out so nothing is lost and no confirmation is needed', async () => {
    const server = new FakeServer();
    const m = manager(server);
    await m.setUser('sessionuser0006');
    const entry = await m.get()!.repo('log_entries').put(logEntryInput());
    expect(await m.unsyncedCount()).toBe(1);

    expect(await m.pushAndCountUnsynced()).toBe(0);
    expect(server.data.get('log_entries')?.has(entry.id)).toBe(true);
    await m.purge();
    expect(await m.pushAndCountUnsynced()).toBe(0); // nothing open
  });

  it('still reports unsynced changes when the pre-sign-out push fails or hangs', async () => {
    const server = new FakeServer();
    const remote = new FakeRemote(server, 'sessionuser0007');
    remote.online = false; // network error on every request
    const m = new SessionManager((userId) => createSession(userId, remote));
    await m.setUser('sessionuser0007');
    await m.get()!.repo('log_entries').put(logEntryInput());
    expect(await m.pushAndCountUnsynced()).toBe(1);

    // a push that never answers is bounded by the timeout
    remote.online = true;
    let fail!: (error: Error) => void;
    const hanging = new Promise<never>((_, reject) => {
      fail = reject;
    });
    vi.spyOn(remote, 'create').mockReturnValue(hanging);
    vi.spyOn(remote, 'update').mockReturnValue(hanging);
    expect(await m.pushAndCountUnsynced(50)).toBe(1);
    fail(new RemoteError('network', 'Failed to fetch')); // let the engine stop cleanly
    await m.purge();
  });

  it('pushes dirty records before an export and counts only records the server still lacks', async () => {
    const server = new FakeServer();
    const remote = new FakeRemote(server, 'sessionuser0008');
    const m = new SessionManager((userId) => createSession(userId, remote));
    await m.setUser('sessionuser0008');
    expect(await m.pushAndCountDirty()).toBe(0); // nothing to push
    await m.get()!.db.ai_queue.add({
      id: 'aiqueue00000002',
      kind: 'text',
      payload: { text: 'Apfel' },
      status: 'pending',
      attempts: 0,
      created_at: 1,
      updated_at: 1,
      next_attempt_at: Date.now() + 86_400_000,
    });
    // offline: nothing can be pushed, the export would lack the entry
    remote.online = false;
    const entry = await m.get()!.repo('log_entries').put(logEntryInput());
    expect(await m.dirtyCount()).toBe(1);
    expect(await m.pushAndCountDirty()).toBe(1);
    expect(server.data.get('log_entries')?.has(entry.id)).toBeFalsy();

    // online: the entry reaches the server first; the AI queue item is not a record yet
    remote.online = true;
    expect(await m.pushAndCountDirty()).toBe(0);
    expect(server.data.get('log_entries')?.has(entry.id)).toBe(true);
    await m.purge();
    expect(await m.pushAndCountDirty()).toBe(0); // nothing open
  });

  it('switching users clears the previous user and keeps the same user open', async () => {
    const m = manager();
    await m.setUser('sessionuser0002');
    const first = m.get();
    await m.setUser('sessionuser0002');
    expect(m.get()).toBe(first);
    await first!.repo('log_entries').put(logEntryInput());
    await m.setUser('sessionuser0003');
    expect(m.get()?.userId).toBe('sessionuser0003');
    expect(await exists('sumlife-sessionuser0002')).toBe(false);
    await m.purge();
  });

  it('deletes data kept from a rejected session when a different user signs in', async () => {
    const m = manager();
    await m.setUser('sessionuser0006');
    await m.get()!.repo('log_entries').put(logEntryInput());
    await m.setUser(null);
    expect(await exists('sumlife-sessionuser0006')).toBe(true);
    await m.setUser('sessionuser0007');
    expect(await exists('sumlife-sessionuser0006')).toBe(false);
    await m.get()!.repo('log_entries').put(logEntryInput());
    expect(await exists('sumlife-sessionuser0007')).toBe(true);
    await m.purge();
    expect(await exists('sumlife-sessionuser0007')).toBe(false);
  });

  it('removes leftover databases on an explicit sign-out, but not when the session just ends', async () => {
    const leftover = new Dexie('sumlife-leftover000001');
    leftover.version(1).stores({ x: 'id' });
    await leftover.open();
    leftover.close();
    expect(await exists('sumlife-leftover000001')).toBe(true);
    const m = manager();
    await m.setUser(null);
    expect(await exists('sumlife-leftover000001')).toBe(true);
    await m.purge();
    expect(await exists('sumlife-leftover000001')).toBe(false);
  });

  it('forwards the engine status (pending count) for the header indicator', async () => {
    const server = new FakeServer();
    const remote = new FakeRemote(server, 'sessionuser0004');
    remote.online = false; // server unreachable → stays pending
    const m = new SessionManager((userId) => createSession(userId, remote));
    await m.setUser('sessionuser0004');
    await m.get()!.repo('log_entries').put(logEntryInput());
    await vi.waitFor(() => expect(m.getStatus().pending).toBe(1));
    expect(m.getStatus().online).toBe(false);
    await m.purge();
  });
});

describe('SyncStatusIndicator', () => {
  it.each([
    [{ online: true, pending: 0, error: false }, 'Synchronisiert'],
    [{ online: false, pending: 2, error: false }, 'Offline'],
    [{ online: true, pending: 3, error: false }, '3 ausstehend'],
    [{ online: true, pending: 1, error: true, message: 'Kaputt' }, 'Fehler – Kaputt'],
  ])('shows %o as %s', async (status, label) => {
    await act(async () => {
      render(<SyncStatusIndicator status={status} />);
    });
    expect(screen.getByTestId('sync-status')).toHaveAccessibleName(
      `Synchronisierungsstatus: ${label}`,
    );
  });

  it('shows only a dot while everything is synced, the text otherwise', async () => {
    const { rerender } = render(
      <SyncStatusIndicator status={{ online: true, pending: 0, error: false }} />,
    );
    const status = screen.getByTestId('sync-status');
    expect(status.textContent).toBe('');
    expect(status).toHaveAttribute('title', 'Synchronisiert');
    rerender(<SyncStatusIndicator status={{ online: false, pending: 0, error: false }} />);
    expect(screen.getByTestId('sync-status').textContent).toBe('Offline');
  });
});
