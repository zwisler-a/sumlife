// T10: data export, account deletion and household member management (ACC-5, ACC-7).
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { toLocalDate } from '@sumlife/shared';
import {
  api,
  assignHousehold,
  createOnboardedUser,
  newId,
  signIn,
  superuserToken,
  type ListResult,
  type TestUser,
} from './fixtures';

/** Collections that hold a user's data (owner field), see server/pb_hooks/lib/account.js. */
const OWNED = [
  'profiles',
  'targets',
  'foods',
  'recipes',
  'meal_templates',
  'log_entries',
  'weight_entries',
  'water_entries',
  'reminders',
  'activity_days',
  'workouts',
  'push_subscriptions',
  'share_links',
];

const sync = (user: TestUser, extra: Record<string, unknown> = {}) => ({
  id: newId(),
  owner: user.id,
  modified_at: Date.now(),
  deleted: false,
  ...extra,
});

async function create(user: TestUser, collection: string, body: Record<string, unknown>) {
  const res = await api<{ id: string }>(`/api/collections/${collection}/records`, {
    token: user.token,
    body: sync(user, body),
  });
  if (res.status !== 200) throw new Error(`${collection}: ${JSON.stringify(res.body)}`);
  return res.body.id;
}

/** Puts data into many collections of the user; returns the unique log entry name. */
async function seedUserData(user: TestUser): Promise<{ entryName: string; foodName: string }> {
  const tag = newId().slice(0, 6);
  const foodName = `Omas Pflaumenkuchen ${tag}`;
  const entryName = `Käsebrot, "extra" ${tag}`;
  const food = await create(user, 'foods', {
    source: 'user',
    name_de: foodName,
    base_unit: 'g',
    nutrients_per_100: { kcal: 250, protein_g: 4, carbs_g: 35, fat_g: 10 },
    servings: [{ label: '1 Stück', grams: 120 }],
  });
  const recipe = await create(user, 'recipes', {
    name: `Linsensuppe ${tag}`,
    yield_servings: 4,
    items: [],
    nutrients_per_serving: { kcal: 320 },
  });
  await create(user, 'log_entries', {
    date: toLocalDate(),
    meal: 'breakfast',
    logged_at: Date.now(),
    name: entryName,
    quantity: 1,
    unit: 'piece',
    grams: 80,
    nutrients: { kcal: 210, protein_g: 9, carbs_g: 22, fat_g: 9 },
    input_method: 'quick_add',
  });
  await create(user, 'log_entries', {
    date: toLocalDate(),
    meal: 'lunch',
    logged_at: Date.now(),
    food,
    recipe,
    name: foodName,
    quantity: 120,
    unit: 'g',
    grams: 120,
    nutrients: { kcal: 300 },
    input_method: 'search',
  });
  await create(user, 'log_entries', {
    date: toLocalDate(),
    meal: 'snacks',
    name: `Gelöschter Eintrag ${tag}`,
    quantity: 1,
    unit: 'g',
    grams: 1,
    nutrients: { kcal: 1 },
    input_method: 'quick_add',
    deleted: true,
  });
  await create(user, 'meal_templates', { name: `Frühstück ${tag}`, meal: 'breakfast', items: [] });
  await create(user, 'weight_entries', {
    measured_at: new Date().toISOString(),
    weight_kg: 71.4,
    source: 'manual',
  });
  await create(user, 'water_entries', { date: toLocalDate(), ml: 500 });
  await create(user, 'reminders', { meal: 'lunch', local_time: '12:30', enabled: true });
  await create(user, 'activity_days', { date: toLocalDate(), active_kcal: 300, source: 'manual' });
  await create(user, 'workouts', {
    start: new Date().toISOString(),
    end: new Date().toISOString(),
    type: 'Laufen',
    kcal: 250,
    source: 'manual',
  });
  // hook-only collections: written as superuser
  const su = await superuserToken();
  for (const [collection, body] of [
    ['push_subscriptions', { endpoint: `https://push.invalid/${tag}`, keys: { auth: 'geheim' } }],
    [
      'share_links',
      {
        token: `tok${tag}`,
        expires_at: '2099-01-01 00:00:00.000Z',
        from_date: '2026-01-01',
        to_date: '2026-01-31',
      },
    ],
  ] as const) {
    const res = await api(`/api/collections/${collection}/records`, {
      token: su,
      body: { owner: user.id, ...body },
    });
    if (res.status !== 200) throw new Error(`${collection}: ${JSON.stringify(res.body)}`);
  }
  return { entryName, foodName };
}

async function countOwned(userId: string, collection: string): Promise<number> {
  const filter = encodeURIComponent(`owner = "${userId}"`);
  const res = await api<ListResult>(
    `/api/collections/${collection}/records?filter=${filter}&perPage=1`,
    { token: await superuserToken() },
  );
  expect(res.status).toBe(200);
  return res.body.totalItems;
}

/** Minimal reader for the stored (uncompressed) ZIP the server writes. */
function readZip(bytes: Buffer): Map<string, string> {
  const files = new Map<string, string>();
  const eocd = bytes.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const count = bytes.readUInt16LE(eocd + 10);
  let p = bytes.readUInt32LE(eocd + 16);
  for (let i = 0; i < count; i++) {
    const size = bytes.readUInt32LE(p + 20);
    const nameLen = bytes.readUInt16LE(p + 28);
    const offset = bytes.readUInt32LE(p + 42);
    const name = bytes.subarray(p + 46, p + 46 + nameLen).toString('utf8');
    const start = offset + 30 + bytes.readUInt16LE(offset + 26) + bytes.readUInt16LE(offset + 28);
    files.set(name, bytes.subarray(start, start + size).toString('utf8'));
    p += 46 + nameLen;
  }
  return files;
}

async function downloadFrom(page: Page, button: string | RegExp): Promise<Buffer> {
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: button }).click();
  const download = await downloadPromise;
  return readFileSync((await download.path())!);
}

type ExportDoc = {
  format: string;
  version: number;
  user: { id: string; email: string; name: string };
  collections: Record<string, Record<string, unknown>[]>;
};

test.describe('Datenexport', () => {
  test('JSON and CSV exports contain the created data and nothing of others', async ({ page }) => {
    const user = await createOnboardedUser({ name: 'Export Erika' });
    const other = await createOnboardedUser({ name: 'Fremd Fritz' });
    const { entryName, foodName } = await seedUserData(user);
    const foreign = await seedUserData(other);

    await signIn(page, user);
    await page.goto('/einstellungen');
    await page.getByRole('link', { name: /Konto & Daten/ }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Konto & Daten' })).toBeVisible();

    // JSON
    const json = await downloadFrom(page, 'Als JSON exportieren');
    await expect(page.getByText('Export heruntergeladen.')).toBeVisible();
    const doc = JSON.parse(json.toString('utf8')) as ExportDoc;
    expect(doc.format).toBe('sumlife-export');
    expect(doc.version).toBe(1);
    expect(doc.user).toMatchObject({ id: user.id, email: user.email, name: 'Export Erika' });
    for (const c of OWNED) expect(doc.collections[c], c).toBeDefined();
    const entries = doc.collections.log_entries!;
    expect(entries.map((e) => e.name).sort()).toEqual([entryName, foodName].sort());
    expect(entries.find((e) => e.name === entryName)).toMatchObject({
      grams: 80,
      nutrients: { kcal: 210, protein_g: 9, carbs_g: 22, fat_g: 9 },
    });
    expect(doc.collections.foods!.map((f) => f.name_de)).toEqual([foodName]);
    expect(doc.collections.weight_entries![0]).toMatchObject({ weight_kg: 71.4 });
    expect(doc.collections.targets!).toHaveLength(1);
    expect(doc.collections.profiles![0]).toMatchObject({ onboarded: true, height_cm: 170 });
    expect(doc.collections.workouts![0]).toMatchObject({ type: 'Laufen' });
    // secrets of push subscriptions and share tokens stay on the server
    expect(doc.collections.push_subscriptions![0]).not.toHaveProperty('keys');
    expect(doc.collections.share_links![0]).not.toHaveProperty('token');
    const text = json.toString('utf8');
    expect(text).not.toContain('Gelöschter Eintrag');
    expect(text).not.toContain(foreign.entryName);
    expect(text).not.toContain(other.id);

    // CSV (ZIP with one file per collection)
    const zip = readZip(await downloadFrom(page, /Als CSV exportieren/));
    expect([...zip.keys()].sort()).toEqual(
      ['account.csv', ...OWNED.map((c) => `${c}.csv`), 'invites.csv'].sort(),
    );
    const csv = zip.get('log_entries.csv')!;
    expect(csv.split('\r\n')[0]).toMatch(/^id,owner,modified_at,deleted,date,meal/);
    expect(csv).toContain(`"Käsebrot, ""extra"" `);
    expect(csv).toContain(foodName);
    expect(csv).not.toContain('Gelöschter Eintrag');
    expect(zip.get('account.csv')).toContain(user.email);
    expect(zip.get('weight_entries.csv')).toContain('71.4');
  });

  test('pushes a change still waiting for its upload before the server builds the export', async ({
    page,
  }) => {
    // ADR-0059: the export is generated on the server, so the app pushes pending changes first.
    const user = await createOnboardedUser({ name: 'Export Emil' });
    await signIn(page, user);
    // Hold the weight upload, as on a slow connection, so the change is still pending locally.
    let release!: () => void;
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route('**/api/collections/weight_entries/records**', async (route) => {
      if (route.request().method() === 'POST') await released;
      await route.continue();
    });

    await page.goto('/fortschritt/gewicht');
    await page.getByRole('button', { name: 'Gewicht eintragen' }).click();
    const dialog = page.getByRole('dialog', { name: 'Gewicht eintragen' });
    await dialog.getByLabel('Gewicht').fill('70,3');
    await dialog.getByRole('button', { name: 'Speichern' }).click();
    await expect(page.getByTestId('weight-entry')).toHaveCount(1);

    // client-side navigation keeps the held upload alive
    await page
      .getByRole('navigation', { name: 'Hauptnavigation' })
      .getByRole('link', {
        name: 'Einstellungen',
      })
      .click();
    await page.getByRole('link', { name: /Konto & Daten/ }).click();
    await expect(page.getByTestId('export-pending')).toBeVisible();

    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Als JSON exportieren' }).click();
    // The upload goes through only after the click; an export that does not wait for it
    // would already be on its way without the new weight.
    setTimeout(release, 1500);
    const download = await downloadPromise;
    const doc = JSON.parse(readFileSync((await download.path())!, 'utf8')) as ExportDoc;
    expect(doc.collections.weight_entries!.map((w) => w.weight_kg)).toEqual([70.3]);
    await expect(page.getByText('Export heruntergeladen.')).toBeVisible();
    await expect(page.getByTestId('export-pending')).toHaveCount(0);
  });

  test('the export route needs a session and a known format', async () => {
    const user = await createOnboardedUser();
    expect((await api('/api/sumlife/export?format=json')).status).toBe(401);
    const bad = await api<{ message: string }>('/api/sumlife/export?format=xml', {
      token: user.token,
    });
    expect(bad.status).toBe(400);
    expect(bad.body.message).toContain('Unbekanntes Exportformat');
  });
});

test.describe('Konto löschen', () => {
  test('needs the password and removes the user with all data (server check)', async ({ page }) => {
    const user = await createOnboardedUser({ name: 'Lösch Lotte' });
    const other = await createOnboardedUser({ name: 'Bleib Bernd' });
    await seedUserData(user);
    await seedUserData(other);
    for (const c of OWNED) expect(await countOwned(user.id, c), c).toBeGreaterThan(0);
    const otherCounts = await Promise.all(OWNED.map((c) => countOwned(other.id, c)));

    await signIn(page, user);
    await page.goto('/einstellungen/konto');
    await page.getByRole('button', { name: 'Konto löschen …' }).click();
    const dialog = page.getByRole('dialog', { name: 'Konto endgültig löschen?' });
    await dialog.getByLabel('Passwort', { exact: true }).fill('falsches-passwort');
    await dialog.getByRole('button', { name: 'Endgültig löschen' }).click();
    await expect(dialog.getByText('Das Passwort ist falsch.')).toBeVisible();
    expect(await countOwned(user.id, 'log_entries')).toBe(3);

    await dialog.getByLabel('Passwort', { exact: true }).fill(user.password);
    await dialog.getByRole('button', { name: 'Endgültig löschen' }).click();
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByText('Dein Konto und alle Daten wurden gelöscht.')).toBeVisible();

    // server: the user and every owned record are gone, including soft-deleted ones
    const su = await superuserToken();
    expect((await api(`/api/collections/users/records/${user.id}`, { token: su })).status).toBe(
      404,
    );
    for (const c of OWNED) expect(await countOwned(user.id, c), c).toBe(0);
    // the old session no longer works and the password cannot log in
    expect(
      (await api('/api/collections/users/auth-refresh', { method: 'POST', token: user.token }))
        .status,
    ).toBe(401);
    expect(
      (
        await api('/api/collections/users/auth-with-password', {
          body: { identity: user.email, password: user.password },
        })
      ).status,
    ).toBe(400);
    // local data on the device is removed with the session
    await expect
      .poll(() => page.evaluate(async () => (await indexedDB.databases()).map((d) => d.name ?? '')))
      .not.toContain(`sumlife-${user.id}`);
    // other users are untouched
    expect(await Promise.all(OWNED.map((c) => countOwned(other.id, c)))).toEqual(otherCounts);
  });

  test('when the admin leaves, the longest-standing member becomes admin', async () => {
    const admin = await createOnboardedUser({ name: 'Admin Anke', role: 'admin' });
    const first = await createOnboardedUser({ name: 'Erst Emil' });
    const second = await createOnboardedUser({ name: 'Zweit Zora' });
    const household = await assignHousehold(admin);
    const su = await superuserToken();
    for (const m of [first, second]) {
      await api(`/api/collections/users/records/${m.id}`, {
        method: 'PATCH',
        token: su,
        body: { household },
      });
    }
    const res = await api('/api/sumlife/account/delete', {
      token: admin.token,
      body: { password: admin.password },
    });
    expect(res.status).toBe(204);
    const role = async (u: TestUser) =>
      (await api<{ role: string }>(`/api/collections/users/records/${u.id}`, { token: su })).body
        .role;
    expect(await role(first)).toBe('admin');
    expect(await role(second)).toBe('member');
    expect(
      (await api(`/api/collections/households/records/${household}`, { token: su })).status,
    ).toBe(200);
  });

  test('the delete route rejects a missing or wrong password', async () => {
    const user = await createOnboardedUser();
    const missing = await api<{ data: Record<string, { code: string }> }>(
      '/api/sumlife/account/delete',
      { token: user.token, body: {} },
    );
    expect(missing.status).toBe(400);
    expect(missing.body.data.password!.code).toBe('required');
    const wrong = await api<{ data: Record<string, { code: string }> }>(
      '/api/sumlife/account/delete',
      { token: user.token, body: { password: 'nope-nope' } },
    );
    expect(wrong.status).toBe(400);
    expect(wrong.body.data.password!.code).toBe('invalid_password');
    expect((await api('/api/sumlife/account/delete', { body: { password: 'x' } })).status).toBe(
      401,
    );
  });
});

test.describe('Mitglieder verwalten', () => {
  async function household(): Promise<{ admin: TestUser; member: TestUser; id: string }> {
    const admin = await createOnboardedUser({ name: 'Haus Hanna', role: 'admin' });
    const member = await createOnboardedUser({ name: 'Mitglied Max' });
    const id = await assignHousehold(admin);
    await api(`/api/collections/users/records/${member.id}`, {
      method: 'PATCH',
      token: await superuserToken(),
      body: { household: id },
    });
    return { admin, member, id };
  }

  test('admin reset lets the member log in with the temporary password', async ({
    page,
    browser,
  }) => {
    const { admin, member } = await household();
    await signIn(page, admin);
    await page.goto('/einstellungen/haushalt');
    await page.getByRole('link', { name: 'Mitglieder verwalten' }).click();
    await expect(
      page.getByRole('heading', { level: 1, name: 'Mitglieder verwalten' }),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Passwort von Mitglied Max zurücksetzen' }).click();
    const dialog = page.getByRole('dialog', { name: 'Passwort zurücksetzen?' });
    await dialog.getByRole('button', { name: 'Zurücksetzen' }).click();
    const tempField = page.getByTestId('temp-password');
    await expect(tempField).toHaveValue(/^.{12}$/);
    const temp = await tempField.inputValue();
    await page.getByRole('button', { name: 'Fertig' }).click();
    await expect(tempField).toHaveCount(0);

    // the member's old password and old session stop working
    expect(
      (
        await api('/api/collections/users/auth-with-password', {
          body: { identity: member.email, password: member.password },
        })
      ).status,
    ).toBe(400);
    expect(
      (await api('/api/collections/users/auth-refresh', { method: 'POST', token: member.token }))
        .status,
    ).toBe(401);

    // the member logs in on a fresh device with the temporary password
    const context = await browser.newContext();
    const memberPage = await context.newPage();
    await memberPage.goto('/login');
    await memberPage.getByLabel('E-Mail-Adresse').fill(member.email);
    await memberPage.getByLabel('Passwort').fill(temp);
    await memberPage.getByRole('button', { name: 'Anmelden' }).click();
    await expect(memberPage.getByRole('heading', { level: 1, name: 'Heute' })).toBeVisible();

    // …and sets an own password right away
    await memberPage.goto('/einstellungen/konto');
    await memberPage.getByLabel('Aktuelles Passwort').fill(temp);
    await memberPage.getByLabel('Neues Passwort', { exact: true }).fill('mein-neues-passwort');
    await memberPage.getByLabel('Neues Passwort wiederholen').fill('mein-neues-passwort');
    await memberPage.getByRole('button', { name: 'Passwort ändern' }).click();
    await expect(memberPage.getByText('Passwort geändert.')).toBeVisible();
    // still signed in after the change (re-authenticated with the new password)
    await memberPage.reload();
    await expect(
      memberPage.getByRole('heading', { level: 1, name: 'Konto & Daten' }),
    ).toBeVisible();
    expect(
      (
        await api('/api/collections/users/auth-with-password', {
          body: { identity: member.email, password: 'mein-neues-passwort' },
        })
      ).status,
    ).toBe(200);
    await context.close();
  });

  test('admin removes a member with all their data', async ({ page }) => {
    const { admin, member } = await household();
    await seedUserData(member);
    await signIn(page, admin);
    await page.goto('/einstellungen/haushalt/mitglieder');
    await page.getByRole('button', { name: 'Mitglied Max entfernen' }).click();
    await page
      .getByRole('dialog', { name: 'Mitglied entfernen?' })
      .getByRole('button', { name: 'Endgültig entfernen' })
      .click();
    await expect(page.getByText('Mitglied Max wurde entfernt.')).toBeVisible();
    await expect(page.getByText(/Es gibt noch keine weiteren Mitglieder/)).toBeVisible();

    const su = await superuserToken();
    expect((await api(`/api/collections/users/records/${member.id}`, { token: su })).status).toBe(
      404,
    );
    for (const c of OWNED) expect(await countOwned(member.id, c), c).toBe(0);
    expect((await api(`/api/collections/users/records/${admin.id}`, { token: su })).status).toBe(
      200,
    );
  });

  test('only the admin may manage members of the own household', async () => {
    const { admin, member } = await household();
    const outsider = await createOnboardedUser({ name: 'Draußen Dora' });
    await assignHousehold(outsider, 'Anderer Haushalt');

    const reset = (actor: TestUser, target: TestUser) =>
      api<{ message: string }>(`/api/sumlife/household/members/${target.id}/reset-password`, {
        method: 'POST',
        token: actor.token,
      });
    const remove = (actor: TestUser, target: TestUser) =>
      api<{ message: string }>(`/api/sumlife/household/members/${target.id}`, {
        method: 'DELETE',
        token: actor.token,
      });

    const memberTries = await reset(member, admin);
    expect(memberTries.status).toBe(403);
    expect(memberTries.body.message).toBe('Nur Administratoren können Mitglieder verwalten.');
    expect((await remove(member, admin)).status).toBe(403);
    expect((await reset(admin, outsider)).status).toBe(404);
    expect((await remove(admin, outsider)).status).toBe(404);
    expect((await reset(admin, admin)).status).toBe(400);
    expect((await remove(admin, admin)).status).toBe(400);
    expect(
      (await api(`/api/sumlife/household/members/${member.id}`, { method: 'DELETE' })).status,
    ).toBe(401);

    // nothing changed
    const login = await api('/api/collections/users/auth-with-password', {
      body: { identity: outsider.email, password: outsider.password },
    });
    expect(login.status).toBe(200);
    const ok = await api<{ password: string }>(
      `/api/sumlife/household/members/${member.id}/reset-password`,
      { method: 'POST', token: admin.token },
    );
    expect(ok.status).toBe(200);
    expect(ok.body.password).toMatch(/^[A-HJ-NP-Za-km-z2-9]{12}$/);
    expect(ok.body.password).toMatch(/[2-9]/);
  });
});
