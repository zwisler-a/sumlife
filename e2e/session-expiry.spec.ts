import { expect, test, type Page } from '@playwright/test';
import { emptyNutrients } from '@sumlife/shared';
import { api, createOnboardedUser, signIn, waitForSyncReady } from './fixtures';

// ADR-0044: a rejected session token must not delete unsynced local data. The user signs in
// again and the kept changes are uploaded; only a confirmed sign-out deletes them.

type Entry = { id: string; name: string };

function putEntry(page: Page, name: string): Promise<Entry> {
  const nutrients = { ...emptyNutrients(), kcal: 186 };
  return page.evaluate(
    ([n, nutrients]) =>
      (
        window.__sumlife!.repo('log_entries') as unknown as {
          put(input: Record<string, unknown>): Promise<Entry>;
        }
      ).put({
        date: '2026-12-06',
        meal: 'breakfast',
        logged_at: Date.now(),
        food: '',
        recipe: '',
        name: n,
        quantity: 50,
        unit: 'g',
        grams: 50,
        nutrients,
        input_method: 'search',
      }),
    [name, nutrients] as const,
  );
}

const databases = (page: Page) =>
  page.evaluate(async () => (await indexedDB.databases()).map((d) => d.name ?? ''));

test('an offline entry survives a password change on another device', async ({ page, context }) => {
  const user = await createOnboardedUser({ name: 'Offline Olga' });
  await signIn(page, user);
  await page.goto('/');
  await waitForSyncReady(page, user.id);

  // the phone logs a meal offline
  await context.setOffline(true);
  const entry = await putEntry(page, 'Offline-Müsli');

  // meanwhile the password is changed on another device: PocketBase ends all sessions
  const newPassword = 'neues-passwort-456';
  const changed = await api(`/api/collections/users/records/${user.id}`, {
    method: 'PATCH',
    token: user.token,
    body: { oldPassword: user.password, password: newPassword, passwordConfirm: newPassword },
  });
  expect(changed.status).toBe(200);

  // next app start online: the token is rejected → sign in again, local data stays
  await context.setOffline(false);
  await page.reload();
  await expect(page).toHaveURL(/\/login/);
  await expect(page.getByText(/Deine Sitzung ist abgelaufen/)).toBeVisible();
  expect(await databases(page)).toContain(`sumlife-${user.id}`);

  await page.getByLabel('E-Mail-Adresse').fill(user.email);
  await page.getByLabel('Passwort').fill(newPassword);
  await page.getByRole('button', { name: 'Anmelden' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Heute' })).toBeVisible();

  // the kept entry is uploaded with the new session
  const login = await api<{ token: string }>('/api/collections/users/auth-with-password', {
    body: { identity: user.email, password: newPassword },
  });
  await expect
    .poll(
      async () =>
        (
          await api<Entry>(`/api/collections/log_entries/records/${entry.id}`, {
            token: login.body.token,
          })
        ).body.name,
      { timeout: 10_000 },
    )
    .toBe('Offline-Müsli');
});

test('signing out with unsynced changes asks first', async ({ page, context }) => {
  const user = await createOnboardedUser({ name: 'Abmelde Anna' });
  await signIn(page, user);
  await page.goto('/einstellungen');
  await waitForSyncReady(page, user.id);
  await context.setOffline(true);
  await putEntry(page, 'Ungesynct');

  await page.getByRole('button', { name: 'Abmelden' }).click();
  const dialog = page.getByRole('dialog', { name: 'Trotzdem abmelden?' });
  await expect(dialog).toContainText('noch nicht synchronisiert');
  await dialog.getByRole('button', { name: 'Abbrechen' }).click();
  await expect(page).toHaveURL(/\/einstellungen$/);
  expect(await databases(page)).toContain(`sumlife-${user.id}`);

  await page.getByRole('button', { name: 'Abmelden' }).click();
  await page.getByRole('button', { name: 'Abmelden und löschen' }).click();
  await expect(page).toHaveURL(/\/login$/);
  await expect.poll(() => databases(page)).not.toContain(`sumlife-${user.id}`);
  await context.setOffline(false);
});
