import { expect, test } from '@playwright/test';
import { computeTargets, toLocalDate } from '@sumlife/shared';
import {
  api,
  assignHousehold,
  createOnboardedUser,
  createUser,
  externalBaseUrl,
  signIn,
  startIsolatedPocketBase,
  superuser,
  type IsolatedPocketBase,
  type ListResult,
} from './fixtures';

type AuthBody = {
  token: string;
  record: { id: string; role: string; household: string; email: string };
};
type ErrorBody = { message: string; data: Record<string, { code: string; message: string }> };

const password = 'sicheres-passwort-1';

test.describe('registration on an empty server (API)', () => {
  // Needs a server without any users, so it starts its own PocketBase (not possible when the
  // suite runs against an external container).
  test.skip(!!externalBaseUrl, 'needs a fresh PocketBase');
  test.describe.configure({ mode: 'serial' });

  let pb: IsolatedPocketBase;
  test.beforeAll(async () => {
    pb = await startIsolatedPocketBase(7);
  });
  test.afterAll(async () => {
    await pb?.stop();
  });

  test('first user becomes admin; later users need a valid invite', async () => {
    // first user → admin with a new household
    const first = await pb.api<AuthBody>('/api/sumlife/register', {
      body: { email: 'anna@sumlife.invalid', password, name: 'Anna' },
    });
    expect(first.status).toBe(200);
    expect(first.body.token).toBeTruthy();
    expect(first.body.record.role).toBe('admin');
    expect(first.body.record.household).toMatch(/^[a-z0-9]{15}$/);
    const admin = first.body;

    // second registration without invite fails (German message)
    const noInvite = await pb.api<ErrorBody>('/api/sumlife/register', {
      body: { email: 'ben@sumlife.invalid', password, name: 'Ben' },
    });
    expect(noInvite.status).toBe(400);
    expect(noInvite.body.data.invite_code?.message).toBe(
      'Für die Registrierung brauchst du einen Einladungscode.',
    );

    // wrong code fails
    const wrong = await pb.api<ErrorBody>('/api/sumlife/register', {
      body: { email: 'ben@sumlife.invalid', password, name: 'Ben', invite_code: 'FALSCH1234' },
    });
    expect(wrong.status).toBe(400);
    expect(wrong.body.data.invite_code?.code).toBe('invalid');

    // normal PocketBase self-registration is disabled
    const direct = await pb.api('/api/collections/users/records', {
      body: { email: 'eve@sumlife.invalid', password, passwordConfirm: password, name: 'Eve' },
    });
    expect([400, 403]).toContain(direct.status);

    // members cannot create invites, admins can (valid 7 days)
    const invite = await pb.api<{ code: string; url: string; expires_at: string }>(
      '/api/sumlife/invites',
      { method: 'POST', token: admin.token },
    );
    expect(invite.status).toBe(200);
    expect(invite.body.code).toMatch(/^[A-Z2-9]{10}$/);
    expect(invite.body.url).toContain(`/registrieren?code=${invite.body.code}`);
    const days = (Date.parse(invite.body.expires_at) - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(6.9);
    expect(days).toBeLessThanOrEqual(7);

    // with invite (lower case, with a dash) → member in the admin's household
    const typed = `${invite.body.code.slice(0, 5).toLowerCase()}-${invite.body.code.slice(5)}`;
    const second = await pb.api<AuthBody>('/api/sumlife/register', {
      body: { email: 'Ben@Sumlife.invalid', password, name: 'Ben', invite_code: typed },
    });
    expect(second.status).toBe(200);
    expect(second.body.record.role).toBe('member');
    expect(second.body.record.household).toBe(admin.record.household);
    expect(second.body.record.email).toBe('ben@sumlife.invalid');

    const memberInvite = await pb.api('/api/sumlife/invites', {
      method: 'POST',
      token: second.body.token,
    });
    expect(memberInvite.status).toBe(403);

    // used invite cannot be reused
    const reuse = await pb.api<ErrorBody>('/api/sumlife/register', {
      body: {
        email: 'cleo@sumlife.invalid',
        password,
        name: 'Cleo',
        invite_code: invite.body.code,
      },
    });
    expect(reuse.status).toBe(400);
    expect(reuse.body.data.invite_code?.code).toBe('used');

    // expired invite fails
    const login = await pb.api<{ token: string }>(
      '/api/collections/_superusers/auth-with-password',
      { body: { identity: superuser.email, password: superuser.password } },
    );
    const expiring = await pb.api<{ code: string }>('/api/sumlife/invites', {
      method: 'POST',
      token: admin.token,
    });
    const found = await pb.api<ListResult<{ id: string }>>(
      `/api/collections/invites/records?filter=${encodeURIComponent(`code="${expiring.body.code}"`)}`,
      { token: login.body.token },
    );
    await pb.api(`/api/collections/invites/records/${found.body.items[0]!.id}`, {
      method: 'PATCH',
      token: login.body.token,
      body: { expires_at: '2020-01-01 00:00:00.000Z' },
    });
    const expired = await pb.api<ErrorBody>('/api/sumlife/register', {
      body: {
        email: 'dora@sumlife.invalid',
        password,
        name: 'Dora',
        invite_code: expiring.body.code,
      },
    });
    expect(expired.status).toBe(400);
    expect(expired.body.data.invite_code?.message).toBe('Dieser Einladungscode ist abgelaufen.');

    // no account enumeration (ADR 0042): without a valid invite, a known and an unknown email
    // get the same answer; the invite is checked before the email
    const knownNoInvite = await pb.api<ErrorBody>('/api/sumlife/register', {
      body: { email: 'anna@sumlife.invalid', password, name: 'Anna 2' },
    });
    const unknownNoInvite = await pb.api<ErrorBody>('/api/sumlife/register', {
      body: { email: 'niemand@sumlife.invalid', password, name: 'Niemand' },
    });
    expect(knownNoInvite.status).toBe(400);
    expect(unknownNoInvite.status).toBe(400);
    expect(knownNoInvite.body).toEqual(unknownNoInvite.body);
    expect(knownNoInvite.body.data.invite_code?.code).toBe('required');
    expect(knownNoInvite.body.data.email).toBeUndefined();
    const knownWrong = await pb.api<ErrorBody>('/api/sumlife/register', {
      body: { email: 'anna@sumlife.invalid', password, name: 'Anna 2', invite_code: 'FALSCH1234' },
    });
    expect(knownWrong.status).toBe(400);
    expect(knownWrong.body.data.invite_code?.code).toBe('invalid');
    expect(knownWrong.body.data.email).toBeUndefined();

    // with a valid invite a duplicate email is rejected in German and the invite stays usable
    const dupInvite = await pb.api<{ code: string }>('/api/sumlife/invites', {
      method: 'POST',
      token: admin.token,
    });
    const dup = await pb.api<ErrorBody>('/api/sumlife/register', {
      body: {
        email: 'anna@sumlife.invalid',
        password,
        name: 'Anna 2',
        invite_code: dupInvite.body.code,
      },
    });
    expect(dup.status).toBe(400);
    expect(dup.body.data.email?.message).toBe('Diese E-Mail-Adresse ist bereits registriert.');
    const afterDup = await pb.api<AuthBody>('/api/sumlife/register', {
      body: {
        email: 'emil@sumlife.invalid',
        password,
        name: 'Emil',
        invite_code: dupInvite.body.code,
      },
    });
    expect(afterDup.status).toBe(200);
    expect(afterDup.body.record.household).toBe(admin.record.household);

    // short password is rejected in German
    const short = await pb.api<ErrorBody>('/api/sumlife/register', {
      body: { email: 'x@sumlife.invalid', password: 'kurz', name: 'X' },
    });
    expect(short.body.data.password?.message).toBe(
      'Das Passwort muss mindestens 8 Zeichen lang sein.',
    );

    // household overview lists both members
    const overview = await pb.api<{ members: { name: string; role: string }[] }>(
      '/api/sumlife/household',
      { token: admin.token },
    );
    expect(overview.body.members.map((m) => [m.name, m.role])).toEqual([
      ['Anna', 'admin'],
      ['Ben', 'member'],
      ['Emil', 'member'],
    ]);
  });
});

test.describe('auth and onboarding (UI)', () => {
  test('admin invites, invitee registers and completes onboarding in one pass', async ({
    browser,
  }) => {
    const admin = await createOnboardedUser({ name: 'Admin Anna', role: 'admin' });
    await assignHousehold(admin);

    // admin creates an invite in Einstellungen → Haushalt
    const adminContext = await browser.newContext();
    await signIn(adminContext, admin);
    const adminPage = await adminContext.newPage();
    await adminPage.goto('/einstellungen');
    await adminPage.getByRole('link', { name: /Haushalt/ }).click();
    await expect(adminPage.getByRole('heading', { level: 1, name: 'Haushalt' })).toBeVisible();
    await adminPage.getByRole('button', { name: 'Mitglied einladen' }).click();
    const invite = adminPage.getByTestId('invite').first();
    await expect(invite).toContainText('Code:');
    const link = await invite.getByLabel('Einladungslink').inputValue();
    expect(link).toMatch(/\/registrieren\?code=[A-Z2-9]{10}$/);
    await expect(invite).toContainText('Gültig bis');

    // registration without invite fails (users exist already)
    const page = await browser.newPage();
    await page.goto('/registrieren');
    await page.getByLabel('Name').fill('Ohne Code');
    await page.getByLabel('E-Mail-Adresse').fill(`ohne-${Date.now()}@sumlife.invalid`);
    await page.getByLabel('Passwort').fill(password);
    await page.getByRole('button', { name: 'Konto erstellen' }).click();
    await expect(
      page.getByText('Für die Registrierung brauchst du einen Einladungscode.'),
    ).toBeVisible();

    // with the invite link the code is pre-filled and registration succeeds
    const email = `eingeladen-${Date.now()}@sumlife.invalid`;
    await page.goto(new URL(link).pathname + new URL(link).search);
    await expect(page.getByText(/Du wurdest eingeladen/)).toBeVisible();
    await expect(page.getByLabel('Einladungscode')).toHaveValue(
      new URL(link).searchParams.get('code')!,
    );
    await page.getByLabel('Name').fill('Ben');
    await page.getByLabel('E-Mail-Adresse').fill(email);
    await page.getByLabel('Passwort').fill(password);
    const started = Date.now();
    await page.getByRole('button', { name: 'Konto erstellen' }).click();

    // onboarding: goal → body → targets → preferences → install
    await expect(page).toHaveURL(/\/onboarding$/);
    await page.getByRole('radio', { name: /Abnehmen/ }).check();
    await page.getByRole('button', { name: 'Weiter' }).click();
    await page.getByLabel('Alter').fill('35');
    await page.getByRole('radio', { name: 'Weiblich' }).check();
    await page.getByLabel('Größe').fill('168');
    await page.getByLabel('Aktuelles Gewicht').fill('72,5');
    await page.getByLabel('Aktivität im Alltag').selectOption('light');
    await page.getByLabel('Tempo').selectOption('0.5');
    await page.getByLabel('Zielgewicht (optional)').fill('65');
    await page.getByRole('button', { name: 'Weiter' }).click();

    const expected = computeTargets({
      sex: 'female',
      age: 35,
      heightCm: 168,
      weightKg: 72.5,
      activity: 'light',
      goal: 'lose',
      paceKgWeek: 0.5,
    });
    await expect(page.getByRole('heading', { name: 'Deine Tagesziele' })).toBeVisible();
    await expect(page.getByLabel('Kalorien')).toHaveValue(String(expected.kcal));
    await page.getByRole('button', { name: 'Weiter' }).click();
    await expect(page.getByRole('switch', { name: 'Erinnerungen zum Erfassen' })).toBeChecked();
    await page.getByRole('button', { name: 'Weiter' }).click();
    await expect(page.getByRole('heading', { name: 'Sumlife installieren' })).toBeVisible();
    await page.getByRole('button', { name: 'Los geht’s' }).click();

    // lands on Heute
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Heute' })).toBeVisible();
    expect(Date.now() - started).toBeLessThan(120_000); // ACC-4: under 2 minutes

    // server state: member in the admin's household, profile + computed targets
    const loginRes = await api<AuthBody>('/api/collections/users/auth-with-password', {
      body: { identity: email, password },
    });
    expect(loginRes.status).toBe(200);
    const member = loginRes.body;
    const adminRecord = await api<{ household: string }>(
      `/api/collections/users/records/${admin.id}`,
      { token: admin.token },
    );
    expect(member.record.role).toBe('member');
    expect(member.record.household).toBe(adminRecord.body.household);

    const targets = await api<ListResult<Record<string, unknown>>>(
      '/api/collections/targets/records',
      { token: member.token },
    );
    expect(targets.body.items).toHaveLength(1);
    expect(targets.body.items[0]).toMatchObject({
      valid_from: toLocalDate(),
      kcal: expected.kcal,
      protein_g: expected.protein_g,
      carbs_g: expected.carbs_g,
      fat_g: expected.fat_g,
      day_type: 'all',
    });
    const profiles = await api<ListResult<Record<string, unknown>>>(
      '/api/collections/profiles/records',
      { token: member.token },
    );
    expect(profiles.body.items[0]).toMatchObject({
      onboarded: true,
      goal: 'lose',
      sex: 'female',
      height_cm: 168,
      activity: 'light',
      pace_kg_week: 0.5,
      target_weight_kg: 65,
    });
    const weights = await api<ListResult<Record<string, unknown>>>(
      '/api/collections/weight_entries/records',
      { token: member.token },
    );
    expect(weights.body.items[0]).toMatchObject({ weight_kg: 72.5, source: 'manual' });
    const reminders = await api<ListResult<Record<string, unknown>>>(
      '/api/collections/reminders/records',
      { token: member.token },
    );
    expect(reminders.body.totalItems).toBe(3);
    // label-less reminders at chosen times (ADR-0070)
    expect(reminders.body.items.map((r) => [r.label, r.local_time]).sort()).toEqual([
      ['', '08:00'],
      ['', '12:30'],
      ['', '18:30'],
    ]);

    // the admin sees the new member
    await adminPage.reload();
    await expect(adminPage.getByTestId('members')).toContainText('Ben');
    await expect(adminPage.getByTestId('members')).toContainText('Mitglied');
    await adminContext.close();
  });

  test('login with German errors, persistent session, logout', async ({ page }) => {
    const user = await createOnboardedUser({ name: 'Login Lena' });
    await page.goto('/fortschritt');
    await expect(page).toHaveURL(/\/login\?next=%2Ffortschritt$/);

    await page.getByRole('button', { name: 'Anmelden' }).click();
    await expect(page.getByText('Bitte gib deine E-Mail-Adresse ein.')).toBeVisible();

    await page.getByLabel('E-Mail-Adresse').fill(user.email);
    await page.getByLabel('Passwort').fill('falsches-passwort');
    await page.getByRole('button', { name: 'Anmelden' }).click();
    await expect(page.getByText('E-Mail-Adresse oder Passwort ist falsch.')).toBeVisible();

    await page.getByLabel('Passwort').fill(user.password);
    await page.getByRole('button', { name: 'Anmelden' }).click();
    // onboarded on the server → straight to the requested page (second device case)
    await expect(page.getByRole('heading', { level: 1, name: 'Fortschritt' })).toBeVisible();

    // session survives a reload
    await page.reload();
    await expect(page.getByRole('heading', { level: 1, name: 'Fortschritt' })).toBeVisible();

    await page
      .getByRole('navigation', { name: 'Hauptnavigation' })
      .getByRole('link', {
        name: 'Einstellungen',
      })
      .click();
    await page.getByRole('button', { name: 'Abmelden' }).click();
    await expect(page).toHaveURL(/\/login$/);
    await page.goto('/');
    await expect(page).toHaveURL(/\/login$/);
  });

  test('a signed-in user without profile is sent to the onboarding', async ({ page }) => {
    const user = await createUser({ name: 'Neu Nora' });
    await signIn(page, user, { onboarded: false });
    await page.goto('/');
    await expect(page).toHaveURL(/\/onboarding$/);
    await expect(page.getByRole('heading', { name: 'Was ist dein Ziel?' })).toBeVisible();
  });

  test('members cannot create invites', async ({ page }) => {
    const member = await createOnboardedUser({ name: 'Mitglied Max' });
    const res = await api('/api/sumlife/invites', { method: 'POST', token: member.token });
    expect(res.status).toBe(403);
    await signIn(page, member);
    await page.goto('/einstellungen/haushalt');
    await expect(page.getByText('Nur Administratoren können Mitglieder einladen.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Mitglied einladen' })).toHaveCount(0);
    // invites are not visible to members
    const list = await api<ListResult>('/api/collections/invites/records', {
      token: member.token,
    });
    expect(list.status === 200 ? list.body.totalItems : 0).toBe(0);
  });
});
