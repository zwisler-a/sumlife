import { describe, expect, it, vi } from 'vitest';
import Dexie from 'dexie';
import { act, render, screen } from '@testing-library/react';
import { dbName } from './db';
import { SessionManager, createSession } from './session';
import { FakeRemote, FakeServer, logEntryInput } from './testing';
import { SyncStatusIndicator } from '../app/SyncStatusIndicator';

async function exists(name: string) {
  return (await Dexie.getDatabaseNames()).includes(name);
}

function manager(server = new FakeServer()) {
  return new SessionManager((userId) => createSession(userId, new FakeRemote(server, userId)));
}

describe('SessionManager', () => {
  it('opens the user database on sign-in and deletes it on sign-out', async () => {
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

    await m.setUser(null);
    expect(m.get()).toBeNull();
    expect(await exists('sumlife-sessionuser0001')).toBe(false);
    expect(m.getStatus()).toMatchObject({ pending: 0, error: null });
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
    await m.setUser(null);
  });

  it('removes leftover databases when nobody is signed in', async () => {
    const leftover = new Dexie('sumlife-leftover000001');
    leftover.version(1).stores({ x: 'id' });
    await leftover.open();
    leftover.close();
    expect(await exists('sumlife-leftover000001')).toBe(true);
    const m = manager();
    await m.setUser('x00000000000000');
    await m.setUser(null);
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
    await m.setUser(null);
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
});
