// A rejected token must not delete unsynced local data; only a confirmed sign-out does (ADR-0044).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Dexie from 'dexie';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { ClientResponseError } from 'pocketbase';
import { AppProviders } from '../../app/providers';
import { routeTree } from '../../app/router';
import { pb } from '../../api/pocketbase';
import { initDataSession, sessionManager } from '../../data/session';
import { logEntryInput } from '../../data/testing';
import { resetSession, signInForTest } from '../../test/auth';
import { wasSessionExpired } from './session';

const USER = 'expiryuser00001';

function renderAt(path: string) {
  const router = createMemoryRouter(routeTree, { initialEntries: [path] });
  render(
    <AppProviders>
      <RouterProvider router={router} />
    </AppProviders>,
  );
  return router;
}

async function dbExists(userId: string) {
  return (await Dexie.getDatabaseNames()).includes(`sumlife-${userId}`);
}

/** Signs in and stores one unsynced log entry (the server is unreachable in jsdom). */
async function signInWithUnsyncedEntry() {
  signInForTest({ id: USER });
  initDataSession(pb);
  await waitFor(() => expect(sessionManager().get()?.userId).toBe(USER));
  const entry = await sessionManager().get()!.repo('log_entries').put(logEntryInput());
  expect(await sessionManager().unsyncedCount()).toBe(1);
  return entry;
}

afterEach(async () => {
  resetSession();
  await sessionManager().purge();
});

describe('rejected session token', () => {
  it('asks to sign in again and keeps the unsynced local data', async () => {
    const entry = await signInWithUnsyncedEntry();
    const refresh = vi
      .spyOn(pb.collection('users'), 'authRefresh')
      .mockRejectedValue(new ClientResponseError({ status: 401, response: {} }));

    const router = renderAt('/');
    expect(await screen.findByText(/Deine Sitzung ist abgelaufen/)).toBeInTheDocument();
    expect(refresh).toHaveBeenCalled();
    expect(router.state.location.pathname).toBe('/login');
    expect(wasSessionExpired()).toBe(true);
    expect(pb.authStore.token).toBe('');

    // the local database and the unsynced entry are still there
    await waitFor(() => expect(sessionManager().get()).toBeNull());
    expect(await dbExists(USER)).toBe(true);

    // signing in again as the same user brings the entry back, still marked for upload
    refresh.mockResolvedValue({} as never);
    signInForTest({ id: USER });
    await waitFor(() => expect(sessionManager().get()?.userId).toBe(USER));
    const local = await sessionManager().get()!.db.records('log_entries').get(entry.id);
    expect(local?.dirty).toBe(1);
  });
});

describe('sign-out from the settings', () => {
  it('confirms before deleting unsynced changes, and cancelling keeps everything', async () => {
    const user = userEvent.setup();
    await signInWithUnsyncedEntry();
    const router = renderAt('/einstellungen');

    await user.click(await screen.findByRole('button', { name: 'Abmelden' }));
    const dialog = await screen.findByRole('dialog', { name: 'Trotzdem abmelden?' });
    expect(dialog).toHaveTextContent('eine Änderung, die noch nicht synchronisiert ist');

    await user.click(screen.getByRole('button', { name: 'Abbrechen' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(pb.authStore.token).not.toBe('');
    expect(await dbExists(USER)).toBe(true);

    await user.click(screen.getByRole('button', { name: 'Abmelden' }));
    await user.click(await screen.findByRole('button', { name: 'Abmelden und löschen' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'));
    expect(pb.authStore.token).toBe('');
    await waitFor(async () => expect(await dbExists(USER)).toBe(false));
  });

  it('pushes first and signs out without asking when the push uploads everything', async () => {
    const user = userEvent.setup();
    await signInWithUnsyncedEntry();
    const flush = vi.spyOn(sessionManager(), 'pushAndCountUnsynced').mockResolvedValue(0);
    const router = renderAt('/einstellungen');

    await user.click(await screen.findByRole('button', { name: 'Abmelden' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'));
    expect(flush).toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    flush.mockRestore();
  });

  it('signs out without asking when nothing is unsynced', async () => {
    const user = userEvent.setup();
    signInForTest({ id: USER });
    initDataSession(pb);
    await waitFor(() => expect(sessionManager().get()?.userId).toBe(USER));
    const router = renderAt('/einstellungen');

    await user.click(await screen.findByRole('button', { name: 'Abmelden' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(pb.authStore.token).toBe('');
  });
});
