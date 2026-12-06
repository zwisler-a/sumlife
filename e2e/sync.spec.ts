import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { emptyNutrients } from '@sumlife/shared';
import {
  api,
  newId,
  createOnboardedUser,
  signInContext,
  waitForDataSession,
  waitForServiceWorker,
  waitForSyncReady,
  type TestUser,
} from './fixtures';

// Two-device sync (ACC-2, offline NFR): two browser contexts signed in as the same user.

type Entry = Record<string, unknown> & { id: string; quantity: number; deleted: boolean };
type Repo = {
  put(input: Record<string, unknown>): Promise<Entry>;
  update(id: string, patch: Record<string, unknown>): Promise<Entry>;
  softDelete(id: string): Promise<void>;
  get(id: string, options?: { includeDeleted?: boolean }): Promise<Entry | undefined>;
};

function entryInput(overrides: Record<string, unknown> = {}) {
  return {
    date: '2026-12-06',
    meal: 'breakfast',
    logged_at: Date.now(),
    food: '',
    recipe: '',
    name: 'Haferflocken',
    quantity: 50,
    unit: 'g',
    grams: 50,
    nutrients: { ...emptyNutrients(), kcal: 186 },
    input_method: 'search',
    ...overrides,
  };
}

function putEntry(page: Page, input: Record<string, unknown>): Promise<Entry> {
  return page.evaluate(
    (i) => (window.__sumlife!.repo('log_entries') as unknown as Repo).put(i),
    input,
  );
}

function updateEntry(page: Page, id: string, patch: Record<string, unknown>): Promise<Entry> {
  return page.evaluate(
    ([i, p]) => (window.__sumlife!.repo('log_entries') as unknown as Repo).update(i, p),
    [id, patch] as const,
  );
}

function getEntry(page: Page, id: string): Promise<Entry | null> {
  return page.evaluate(
    async (i) =>
      (await (window.__sumlife!.repo('log_entries') as unknown as Repo).get(i, {
        includeDeleted: true,
      })) ?? null,
    id,
  );
}

async function serverEntry(user: TestUser, id: string) {
  const res = await api<Entry>(`/api/collections/log_entries/records/${id}`, {
    token: user.token,
  });
  return res.status === 200 ? res.body : null;
}

async function openDevice(browser: Browser, user: TestUser) {
  const context = await browser.newContext();
  await signInContext(context, user);
  const page = await context.newPage();
  await page.goto('/');
  await waitForSyncReady(page, user.id);
  return { context, page };
}

const status = (page: Page) => page.getByTestId('sync-status');

test.describe('sync between two devices', () => {
  let user: TestUser;
  let a: { context: BrowserContext; page: Page };
  let b: { context: BrowserContext; page: Page };

  test.beforeEach(async ({ browser }) => {
    user = await createOnboardedUser();
    [a, b] = await Promise.all([openDevice(browser, user), openDevice(browser, user)]);
  });

  test.afterEach(async () => {
    await a.context.close();
    await b.context.close();
  });

  test('an entry created on A appears on B in under 5 s', async () => {
    await expect(status(a.page)).toHaveAccessibleName('Synchronisierungsstatus: Synchronisiert');
    const started = Date.now();
    const entry = await putEntry(a.page, entryInput({ name: 'Müsli' }));
    await expect
      .poll(async () => (await getEntry(b.page, entry.id))?.name, { timeout: 5_000 })
      .toBe('Müsli');
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(await serverEntry(user, entry.id)).toMatchObject({ name: 'Müsli', owner: user.id });
  });

  test('edits while B is offline resolve last-write-wins on both devices', async () => {
    const entry = await putEntry(a.page, entryInput());
    await expect.poll(() => getEntry(b.page, entry.id), { timeout: 5_000 }).not.toBeNull();

    // 1) B edits offline, A edits later online → A's (newer) edit wins after B reconnects
    await b.context.setOffline(true);
    await expect(status(b.page)).toHaveAccessibleName('Synchronisierungsstatus: Offline');
    await updateEntry(b.page, entry.id, { quantity: 111 });
    await b.page.waitForTimeout(20);
    await updateEntry(a.page, entry.id, { quantity: 222 });
    await expect.poll(async () => (await serverEntry(user, entry.id))?.quantity).toBe(222);
    await b.context.setOffline(false);
    for (const page of [a.page, b.page]) {
      await expect.poll(async () => (await getEntry(page, entry.id))?.quantity).toBe(222);
    }
    await expect(status(b.page)).toHaveAccessibleName('Synchronisierungsstatus: Synchronisiert');

    // 2) A edits online, B edits later while offline → B's (newer) edit wins after reconnect
    await b.context.setOffline(true);
    await expect(status(b.page)).toHaveAccessibleName('Synchronisierungsstatus: Offline');
    await updateEntry(a.page, entry.id, { quantity: 300 });
    await expect.poll(async () => (await serverEntry(user, entry.id))?.quantity).toBe(300);
    await a.page.waitForTimeout(20);
    await updateEntry(b.page, entry.id, { quantity: 333 });
    await b.context.setOffline(false);
    for (const page of [a.page, b.page]) {
      await expect
        .poll(async () => (await getEntry(page, entry.id))?.quantity, { timeout: 10_000 })
        .toBe(333);
    }
    expect((await serverEntry(user, entry.id))?.quantity).toBe(333);
    await expect(status(b.page)).toHaveAccessibleName('Synchronisierungsstatus: Synchronisiert');
  });

  test('a delete on A propagates to B', async () => {
    const entry = await putEntry(a.page, entryInput());
    await expect.poll(() => getEntry(b.page, entry.id), { timeout: 5_000 }).not.toBeNull();
    await a.page.evaluate(
      (id) => (window.__sumlife!.repo('log_entries') as unknown as Repo).softDelete(id),
      entry.id,
    );
    await expect
      .poll(async () => (await getEntry(b.page, entry.id))?.deleted, { timeout: 5_000 })
      .toBe(true);
    const hidden = await b.page.evaluate(
      async (id) =>
        (await (window.__sumlife!.repo('log_entries') as unknown as Repo).get(id)) ?? null,
      entry.id,
    );
    expect(hidden).toBeNull();
    expect((await serverEntry(user, entry.id))?.deleted).toBe(true);
  });
});

test.describe('offline', () => {
  test('an entry created offline survives a reload and syncs later', async ({ browser }) => {
    const user = await createOnboardedUser();
    const { context, page } = await openDevice(browser, user);
    await waitForServiceWorker(page);

    await context.setOffline(true);
    await expect(status(page)).toHaveAccessibleName('Synchronisierungsstatus: Offline');
    const entry = await putEntry(page, entryInput({ name: 'Offline-Apfel' }));

    await page.reload();
    await waitForDataSession(page, user.id);
    await expect(status(page)).toHaveAccessibleName('Synchronisierungsstatus: Offline');
    expect((await getEntry(page, entry.id))?.name).toBe('Offline-Apfel');
    await expect
      .poll(() => page.evaluate(() => (window.__sumlife!.status() as { pending: number }).pending))
      .toBe(1);
    expect(await serverEntry(user, entry.id)).toBeNull();

    await context.setOffline(false);
    await expect.poll(async () => (await serverEntry(user, entry.id))?.name).toBe('Offline-Apfel');
    await expect(status(page)).toHaveAccessibleName('Synchronisierungsstatus: Synchronisiert');
    await context.close();
  });

  test('pending changes are shown in the header', async ({ browser }) => {
    const user = await createOnboardedUser();
    const { context, page } = await openDevice(browser, user);
    // hold requests to the server so the changes stay pending for a moment
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    await context.route('**/api/collections/log_entries/records**', async (route) => {
      await gate;
      await route.continue();
    });
    await putEntry(page, entryInput());
    await putEntry(page, entryInput());
    await expect(status(page)).toHaveAccessibleName('Synchronisierungsstatus: 2 ausstehend');
    release();
    await expect(status(page)).toHaveAccessibleName('Synchronisierungsstatus: Synchronisiert');
    await context.close();
  });

  test('signing out deletes the local database', async ({ browser }) => {
    const user = await createOnboardedUser();
    const { context, page } = await openDevice(browser, user);
    await putEntry(page, entryInput());
    const dbName = `sumlife-${user.id}`;
    const names = () =>
      page.evaluate(async () => (await indexedDB.databases()).map((d) => d.name ?? ''));
    expect(await names()).toContain(dbName);
    await page.evaluate(() => window.__sumlife!.signOut());
    await expect.poll(names).not.toContain(dbName);
    expect(await page.evaluate(() => window.__sumlife!.userId())).toBeNull();
    expect(await page.evaluate(() => localStorage.getItem('pocketbase_auth'))).toBeNull();
    await context.close();
  });
});

test.describe('server contract used by the sync engine', () => {
  test('creating an existing id fails with validation_not_unique, stale updates with 409', async () => {
    const user = await createOnboardedUser();
    const body = {
      ...entryInput(),
      id: newId(),
      owner: user.id,
      modified_at: 2000,
      deleted: false,
    };
    const first = await api('/api/collections/log_entries/records', { token: user.token, body });
    expect(first.status).toBe(200);
    const again = await api<{ data: Record<string, { code: string }> }>(
      '/api/collections/log_entries/records',
      { token: user.token, body },
    );
    expect(again.status).toBe(400);
    expect(again.body.data.id?.code).toBe('validation_not_unique');

    const stale = await api(`/api/collections/log_entries/records/${body.id}`, {
      method: 'PATCH',
      token: user.token,
      body: { ...body, modified_at: 1000 },
    });
    expect(stale.status).toBe(409);
  });
});
