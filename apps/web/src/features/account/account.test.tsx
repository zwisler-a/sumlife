import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { ClientResponseError } from 'pocketbase';
import { AppProviders } from '../../app/providers';
import { routeTree } from '../../app/router';
import { pb } from '../../api/pocketbase';
import * as api from '../../api/sumlife';
import { resetSession, signInForTest } from '../../test/auth';
import { sessionManager } from '../../data';
import { validatePasswordForm } from './accountApi';

function renderAt(path: string) {
  const router = createMemoryRouter(routeTree, { initialEntries: [path] });
  render(
    <AppProviders>
      <RouterProvider router={router} />
    </AppProviders>,
  );
  return router;
}

function badRequest(field: string, code: string) {
  return new ClientResponseError({
    status: 400,
    response: { status: 400, message: 'x', data: { [field]: { code, message: 'x' } } },
  });
}

const household = {
  household: { id: 'h1', name: 'Haushalt von Anna' },
  members: [
    { id: 'testuser0000001', name: 'Anna', email: 'anna@sumlife.invalid', role: 'admin' as const },
    { id: 'member000000001', name: 'Ben', email: 'ben@sumlife.invalid', role: 'member' as const },
  ],
  invites: [],
};

/** Answers the export request; every other request (auth refresh, sync) fails as offline. */
async function exportOnlyFetch(input: RequestInfo | URL): Promise<Response> {
  if (!String(input).includes('/api/sumlife/export')) throw new TypeError('offline');
  return new Response('{"format":"sumlife-export"}', { status: 200 });
}

beforeEach(() => {
  URL.createObjectURL = vi.fn(() => 'blob:export');
  URL.revokeObjectURL = vi.fn();
});

afterEach(() => {
  resetSession();
});

describe('helpers', () => {
  it('reads the filename from Content-Disposition', () => {
    expect(
      api.filenameFromDisposition('attachment; filename="sumlife-export-2026-12-06.zip"', 'x'),
    ).toBe('sumlife-export-2026-12-06.zip');
    expect(api.filenameFromDisposition(null, 'fallback.json')).toBe('fallback.json');
  });

  it('validates the password form like registration', () => {
    expect(validatePasswordForm({ current: '', next: 'kurz', repeat: 'kurz' })).toEqual({
      current: 'Bitte gib dein aktuelles Passwort ein.',
      next: 'Das neue Passwort muss mindestens 8 Zeichen lang sein.',
    });
    expect(validatePasswordForm({ current: 'a', next: 'langes-pw', repeat: 'anderes' })).toEqual({
      repeat: 'Die Passwörter stimmen nicht überein.',
    });
    expect(validatePasswordForm({ current: 'a', next: 'langes-pw', repeat: 'langes-pw' })).toEqual(
      {},
    );
  });
});

describe('Einstellungen → Konto & Daten', () => {
  it('is linked from the settings hub', async () => {
    signInForTest();
    renderAt('/einstellungen');
    const link = await screen.findByRole('link', { name: /Konto & Daten/ });
    expect(link).toHaveAttribute('href', '/einstellungen/konto');
  });

  it('downloads the JSON export with the server file name', async () => {
    signInForTest();
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response('{"format":"sumlife-export"}', {
        status: 200,
        headers: { 'Content-Disposition': 'attachment; filename="sumlife-export-2026-12-06.json"' },
      }),
    );
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    renderAt('/einstellungen/konto');
    await userEvent.click(await screen.findByRole('button', { name: 'Als JSON exportieren' }));
    expect(await screen.findByText('Export heruntergeladen.')).toBeInTheDocument();
    const [url, init] = fetchMock.mock.calls.find(([u]) => String(u).includes('/export'))!;
    expect(String(url)).toContain('/api/sumlife/export?format=json');
    expect((init?.headers as Record<string, string>).Authorization).toBe(pb.authStore.token);
    expect(click).toHaveBeenCalledTimes(1);
    const anchor = click.mock.contexts[0] as HTMLAnchorElement;
    expect(anchor.download).toBe('sumlife-export-2026-12-06.json');
  });

  it('pushes pending local changes before the server builds the export', async () => {
    signInForTest();
    const push = vi.spyOn(sessionManager(), 'pushAndCountDirty').mockResolvedValue(0);
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(exportOnlyFetch);
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    renderAt('/einstellungen/konto');
    await userEvent.click(await screen.findByRole('button', { name: 'Als JSON exportieren' }));
    expect(await screen.findByText('Export heruntergeladen.')).toBeInTheDocument();
    const exportCall = fetchMock.mock.calls.findIndex(([u]) => String(u).includes('/export'));
    expect(push).toHaveBeenCalledTimes(1);
    expect(push.mock.invocationCallOrder[0]).toBeLessThan(
      fetchMock.mock.invocationCallOrder[exportCall]!,
    );
    expect(screen.queryByTestId('export-missing')).not.toBeInTheDocument();
  });

  it('says which changes the export lacks when they could not be pushed in time', async () => {
    signInForTest();
    vi.spyOn(sessionManager(), 'pushAndCountDirty').mockResolvedValue(2);
    vi.spyOn(globalThis, 'fetch').mockImplementation(exportOnlyFetch);
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    renderAt('/einstellungen/konto');
    await userEvent.click(await screen.findByRole('button', { name: 'Als JSON exportieren' }));
    expect(await screen.findByTestId('export-missing')).toHaveTextContent(
      'Export heruntergeladen, aber 2 Änderungen ließen sich nicht synchronisieren und fehlen darin.',
    );
    expect(click).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Export heruntergeladen.')).not.toBeInTheDocument();
  });

  it('requests the CSV zip and explains a missing connection', async () => {
    signInForTest();
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('offline'));
    renderAt('/einstellungen/konto');
    await userEvent.click(await screen.findByRole('button', { name: /Als CSV exportieren/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Für den Export brauchst du eine Internetverbindung.',
    );
    const urls = fetchMock.mock.calls.map(([u]) => String(u));
    expect(urls).toContainEqual(expect.stringContaining('/api/sumlife/export?format=csv'));
  });

  it('deletes the account only with the right password and signs out', async () => {
    signInForTest();
    const del = vi
      .spyOn(api, 'deleteAccount')
      .mockRejectedValueOnce(badRequest('password', 'invalid_password'))
      .mockResolvedValueOnce();
    const router = renderAt('/einstellungen/konto');
    await userEvent.click(await screen.findByRole('button', { name: 'Konto löschen …' }));
    const dialog = await screen.findByRole('dialog', { name: 'Konto endgültig löschen?' });

    await userEvent.click(within(dialog).getByRole('button', { name: 'Endgültig löschen' }));
    expect(await within(dialog).findByText('Bitte gib dein Passwort ein.')).toBeInTheDocument();
    expect(del).not.toHaveBeenCalled();

    await userEvent.type(within(dialog).getByLabelText('Passwort'), 'falsch');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Endgültig löschen' }));
    expect(await within(dialog).findByText('Das Passwort ist falsch.')).toBeInTheDocument();
    expect(pb.authStore.token).not.toBe('');

    await userEvent.clear(within(dialog).getByLabelText('Passwort'));
    await userEvent.type(within(dialog).getByLabelText('Passwort'), 'richtig-123');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Endgültig löschen' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'));
    expect(del).toHaveBeenLastCalledWith('richtig-123');
    expect(pb.authStore.token).toBe('');
    expect(await screen.findByText('Dein Konto und alle Daten wurden gelöscht.')).toBeVisible();
  });

  it('changes the password and signs in again with the new one', async () => {
    signInForTest();
    const users = pb.collection('users');
    const update = vi
      .spyOn(users, 'update')
      .mockRejectedValueOnce(badRequest('oldPassword', 'validation_invalid_old_password'))
      .mockResolvedValueOnce({} as never);
    const auth = vi.spyOn(users, 'authWithPassword').mockResolvedValue({} as never);
    renderAt('/einstellungen/konto');
    await userEvent.type(await screen.findByLabelText('Aktuelles Passwort'), 'alt-falsch');
    await userEvent.type(screen.getByLabelText('Neues Passwort'), 'neues-passwort');
    await userEvent.type(screen.getByLabelText('Neues Passwort wiederholen'), 'neues-passwort');
    await userEvent.click(screen.getByRole('button', { name: 'Passwort ändern' }));
    expect(await screen.findByText('Das aktuelle Passwort ist falsch.')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Passwort ändern' }));
    expect(await screen.findByText('Passwort geändert.')).toBeInTheDocument();
    expect(update).toHaveBeenLastCalledWith('testuser0000001', {
      oldPassword: 'alt-falsch',
      password: 'neues-passwort',
      passwordConfirm: 'neues-passwort',
    });
    expect(auth).toHaveBeenCalledWith('test@sumlife.invalid', 'neues-passwort');
  });
});

describe('Mitglieder verwalten', () => {
  it('is admin only', async () => {
    signInForTest({ role: 'member' });
    renderAt('/einstellungen/haushalt/mitglieder');
    expect(
      await screen.findByText('Nur Administratoren können Mitglieder verwalten.'),
    ).toBeInTheDocument();
  });

  it('is linked from the household page for admins', async () => {
    signInForTest({ role: 'admin' });
    vi.spyOn(api, 'fetchHousehold').mockResolvedValue(household);
    renderAt('/einstellungen/haushalt');
    expect(await screen.findByRole('link', { name: 'Mitglieder verwalten' })).toHaveAttribute(
      'href',
      '/einstellungen/haushalt/mitglieder',
    );
  });

  it('resets a password and shows the temporary password once', async () => {
    signInForTest({ role: 'admin' });
    vi.spyOn(api, 'fetchHousehold').mockResolvedValue(household);
    const reset = vi
      .spyOn(api, 'resetMemberPassword')
      .mockResolvedValue({ password: 'Tmp4pass9Word' });
    renderAt('/einstellungen/haushalt/mitglieder');
    const list = await screen.findByTestId('manage-members');
    // the admin is not listed
    expect(within(list).queryByText('Anna')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Passwort von Ben zurücksetzen' }));
    const dialog = await screen.findByRole('dialog', { name: 'Passwort zurücksetzen?' });
    expect(reset).not.toHaveBeenCalled();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Zurücksetzen' }));
    const temp = await screen.findByTestId('temp-password');
    expect(temp).toHaveValue('Tmp4pass9Word');
    expect(reset).toHaveBeenCalledWith('member000000001');
    await userEvent.click(screen.getByRole('button', { name: 'Fertig' }));
    await waitFor(() => expect(screen.queryByTestId('temp-password')).not.toBeInTheDocument());
  });

  it('removes a member after confirmation and reloads the list', async () => {
    signInForTest({ role: 'admin' });
    const fetch = vi
      .spyOn(api, 'fetchHousehold')
      .mockResolvedValueOnce(household)
      .mockResolvedValue({ ...household, members: [household.members[0]!] });
    const remove = vi
      .spyOn(api, 'removeMember')
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValueOnce();
    renderAt('/einstellungen/haushalt/mitglieder');
    await userEvent.click(await screen.findByRole('button', { name: 'Ben entfernen' }));
    const dialog = await screen.findByRole('dialog', { name: 'Mitglied entfernen?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Endgültig entfernen' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Das hat nicht geklappt.');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Endgültig entfernen' }));
    expect(await screen.findByText('Ben wurde entfernt.')).toBeInTheDocument();
    expect(remove).toHaveBeenLastCalledWith('member000000001');
    expect(await screen.findByText(/Es gibt noch keine weiteren Mitglieder/)).toBeInTheDocument();
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});
