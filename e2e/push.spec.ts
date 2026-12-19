// T13 (ACC-8): Web Push — subscription stored from Einstellungen, reminders and the Monday summary
// delivered by the PocketBase cron to a mock push service (encrypted + VAPID-signed, decrypted
// here like a browser would), and notification clicks opening the right page.
import { expect, test } from '@playwright/test';
import {
  api,
  createOnboardedUser,
  createUser,
  decryptPush,
  externalBaseUrl,
  fakeSubscription,
  localNow,
  newId,
  signInContext,
  startMockPushService,
  superuserToken,
  verifyVapid,
  waitForSyncReady,
  type FakeSubscription,
  type ListResult,
  type MockPushService,
  type PushMessage,
  type TestUser,
} from './fixtures';

type Payload = { title: string; body: string; url: string; tag?: string };
type SubscriptionRow = {
  id: string;
  owner: string;
  endpoint: string;
  keys: { p256dh: string; auth: string };
  tz: string;
  last_sent: Record<string, string> | null;
};
type RunReport = { subscriptions: number; sent: { subscription: string; key: string }[] };

const TZ = 'Europe/Berlin';

async function create(user: TestUser, collection: string, body: Record<string, unknown>) {
  const id = newId();
  const res = await api(`/api/collections/${collection}/records`, {
    token: user.token,
    body: { id, owner: user.id, modified_at: Date.now(), deleted: false, ...body },
  });
  if (res.status !== 200) throw new Error(`${collection}: ${JSON.stringify(res.body)}`);
  return id;
}

async function subscriptionRow(endpoint: string): Promise<SubscriptionRow | undefined> {
  const filter = encodeURIComponent(`endpoint = "${endpoint}"`);
  const res = await api<ListResult<SubscriptionRow>>(
    `/api/collections/push_subscriptions/records?filter=${filter}`,
    { token: await superuserToken() },
  );
  return res.body.items?.[0];
}

async function subscribe(user: TestUser, sub: FakeSubscription, tz = TZ) {
  const res = await api('/api/sumlife/push/subscribe', {
    token: user.token,
    body: { endpoint: sub.endpoint, keys: sub.keys, tz },
  });
  expect(res.status, JSON.stringify(res.body)).toBe(204);
}

async function publicKey(user: TestUser): Promise<string> {
  const res = await api<{ enabled: boolean; public_key: string }>('/api/sumlife/push/config', {
    token: user.token,
  });
  expect(res.body.enabled).toBe(true);
  return res.body.public_key;
}

/** Messages for one subscription, decrypted. */
function payloadsFor(service: MockPushService, sub: FakeSubscription): Payload[] {
  const path = new URL(sub.endpoint).pathname;
  return service.messages.filter((m) => m.path === path).map((m) => decryptPush(m, sub) as Payload);
}

function messageFor(service: MockPushService, sub: FakeSubscription, tag: string): PushMessage {
  const path = new URL(sub.endpoint).pathname;
  const found = service.messages.find(
    (m) => m.path === path && (decryptPush(m, sub) as Payload).tag === tag,
  );
  if (!found) throw new Error(`no message with tag ${tag}`);
  return found;
}

/** The UTC instant of a local wall-clock time in Berlin (CET/CEST). */
function berlinInstant(date: string, time: string): number {
  for (const offset of ['+01:00', '+02:00']) {
    const ms = Date.parse(`${date}T${time}:00${offset}`);
    const local = localNow(TZ, ms);
    if (local.date === date && local.time === time) return ms;
  }
  throw new Error(`no instant for ${date} ${time}`);
}

test.describe('Web Push with a mock push service', () => {
  test.skip(!!externalBaseUrl, 'the container cannot reach the local mock push service');

  let service: MockPushService;
  test.beforeAll(async () => {
    service = await startMockPushService();
  });
  test.afterAll(async () => {
    await service.close();
  });

  test('subscribing in Einstellungen stores the subscription; test push, reminders, unsubscribe', async ({
    page,
    context,
    baseURL,
  }) => {
    const user = await createOnboardedUser({ name: 'Push Paula' });
    const sub = fakeSubscription(service);
    await context.grantPermissions(['notifications'], { origin: baseURL });
    // Headless Chromium has no push service and always reports Notification.permission as
    // "denied": stand in for the permission prompt and PushManager with a fake subscription.
    await context.addInitScript(
      ({ endpoint, keys }) => {
        let permission: NotificationPermission = 'default';
        Object.defineProperty(Notification, 'permission', { get: () => permission });
        Notification.requestPermission = async () => {
          permission = 'granted';
          return permission;
        };
        let current: unknown = null;
        const w = window as unknown as { __pushKey?: string };
        PushManager.prototype.subscribe = async function (options?: PushSubscriptionOptionsInit) {
          const key = options?.applicationServerKey;
          if (key instanceof Uint8Array) {
            w.__pushKey = btoa(String.fromCharCode(...Array.from(key)))
              .replace(/\+/g, '-')
              .replace(/\//g, '_')
              .replace(/=+$/, '');
          }
          current = {
            endpoint,
            options: { applicationServerKey: null, userVisibleOnly: true },
            toJSON: () => ({ endpoint, expirationTime: null, keys }),
            unsubscribe: async () => {
              current = null;
              return true;
            },
          };
          return current as PushSubscription;
        };
        PushManager.prototype.getSubscription = async () => current as PushSubscription | null;
      },
      { endpoint: sub.endpoint, keys: sub.keys },
    );
    await signInContext(context, user);

    await page.goto('/einstellungen');
    await page.getByRole('link', { name: /Erinnerungen/ }).click();
    await expect(page).toHaveURL(/\/einstellungen\/erinnerungen$/);
    await waitForSyncReady(page, user.id);
    await expect(page.getByRole('heading', { name: 'Erinnerungen', level: 1 })).toBeVisible();
    await expect(page.getByRole('note')).toContainText('Home-Bildschirm');

    const status = page.getByTestId('push-status');
    await expect(status).toHaveAttribute('data-status', 'off');
    await page.getByRole('button', { name: 'Mitteilungen aktivieren' }).click();
    await expect(page.getByText('Mitteilungen aktiviert.')).toBeVisible();
    await expect(status).toHaveAttribute('data-status', 'on');

    // stored on the server with keys, owner and the browser's time zone
    await expect.poll(() => subscriptionRow(sub.endpoint).then((r) => r?.owner)).toBe(user.id);
    const row = (await subscriptionRow(sub.endpoint))!;
    expect(row.tz).toBe(TZ);
    expect(row.keys).toEqual(sub.keys);
    // subscribe() got the server's VAPID public key
    expect(await page.evaluate(() => (window as { __pushKey?: string }).__pushKey)).toBe(
      await publicKey(user),
    );

    // reminders at chosen times: add one, set time and label → synced reminders record
    await page.getByRole('button', { name: 'Erinnerung hinzufügen' }).click();
    const reminder = page.getByTestId('reminder');
    await expect(reminder.getByRole('switch', { name: 'Erinnerung 1 aktiv' })).toBeChecked();
    await reminder.getByLabel('Uhrzeit für Erinnerung 1').fill('16:15');
    await reminder.getByLabel('Bezeichnung für Erinnerung 1').fill('Kaffeepause');
    await reminder.getByLabel('Bezeichnung für Erinnerung 1').blur();
    await expect
      .poll(async () => {
        const res = await api<ListResult<{ label: string; local_time: string; enabled: boolean }>>(
          '/api/collections/reminders/records',
          { token: user.token },
        );
        return res.body.items.map((r) => `${r.local_time}/${r.label}/${r.enabled}/${'meal' in r}`);
      })
      .toEqual(['16:15/Kaffeepause/true/false']);

    // test notification arrives encrypted at the push service
    await page.getByRole('button', { name: 'Testmitteilung senden' }).click();
    await expect(page.getByText('Testmitteilung gesendet.')).toBeVisible();
    expect(payloadsFor(service, sub)).toContainEqual({
      title: 'Sumlife',
      body: 'Mitteilungen funktionieren auf diesem Gerät.',
      url: '/einstellungen/erinnerungen',
      tag: 'test',
    });

    // unsubscribe removes it on the server
    await page.getByRole('button', { name: 'Mitteilungen deaktivieren' }).click();
    await expect(status).toHaveAttribute('data-status', 'off');
    await expect.poll(() => subscriptionRow(sub.endpoint)).toBeUndefined();
  });

  test('the cron sends each due reminder once, titled by its label', async () => {
    const user = await createUser({ name: 'Cron Carla' });
    const sub = fakeSubscription(service);
    await subscribe(user, sub);
    const now = localNow(TZ);
    // logged before the reminders exist, so the real per-minute cron cannot race it
    await create(user, 'log_entries', {
      date: now.date,
      logged_at: Date.now(),
      food: '',
      recipe: '',
      name: 'Brot',
      quantity: 50,
      unit: 'g',
      grams: 50,
      nutrients: {
        kcal: 120,
        kj: 502,
        protein_g: 4,
        carbs_g: 22,
        sugar_g: 1,
        fat_g: 1,
        sat_fat_g: 0,
        fibre_g: 3,
        salt_g: 0.5,
      },
      input_method: 'search',
    });

    const plain = await create(user, 'reminders', {
      label: '',
      local_time: now.time,
      enabled: true,
    });
    const labelled = await create(user, 'reminders', {
      label: 'Nach dem Training',
      local_time: now.time,
      enabled: true,
    });
    const off = await create(user, 'reminders', {
      label: 'Aus',
      local_time: now.time,
      enabled: false,
    });
    // run the registered cron job (PocketBase's superuser API)
    const run = await api('/api/crons/sumlife_push', {
      method: 'POST',
      token: await superuserToken(),
    });
    expect(run.status).toBe(204);

    // an entry logged earlier no longer suppresses a reminder: reminders are plain times
    await expect
      .poll(() =>
        payloadsFor(service, sub)
          .filter((p) => p.tag?.startsWith('reminder-'))
          .sort((a, b) => a.title.localeCompare(b.title)),
      )
      .toEqual([
        {
          title: 'Nach dem Training',
          body: 'Tippe hier, um dein Essen zu erfassen.',
          url: '/',
          tag: `reminder-${labelled}`,
        },
        {
          title: 'Zeit zum Erfassen',
          body: 'Tippe hier, um dein Essen zu erfassen.',
          url: '/',
          tag: `reminder-${plain}`,
        },
      ]);

    // delivery format: aes128gcm, TTL, VAPID JWT for the endpoint origin signed with the key
    const message = messageFor(service, sub, `reminder-${plain}`);
    expect(message.headers['content-encoding']).toBe('aes128gcm');
    expect(Number(message.headers.ttl)).toBeGreaterThan(0);
    const claims = verifyVapid(message, await publicKey(user));
    expect(claims.aud).toBe(service.origin);
    expect(claims.sub).toMatch(/^mailto:/);
    expect(claims.exp * 1000).toBeGreaterThan(Date.now());

    // remembered per local date → a second run in the same minute sends nothing again
    await expect
      .poll(async () => (await subscriptionRow(sub.endpoint))?.last_sent?.[`reminder:${plain}`])
      .toBe(now.date);
    const again = await api<RunReport>('/api/sumlife/admin/push/run', {
      token: await superuserToken(),
      body: { owner: user.id },
    });
    expect(again.status).toBe(200);
    const row = (await subscriptionRow(sub.endpoint))!;
    expect(again.body.sent.filter((s) => s.subscription === row.id)).toEqual([]);
    expect(payloadsFor(service, sub).filter((p) => p.tag === `reminder-${plain}`)).toHaveLength(1);
    expect(payloadsFor(service, sub).filter((p) => p.tag === `reminder-${labelled}`)).toHaveLength(
      1,
    );
    expect(payloadsFor(service, sub).some((p) => p.tag === `reminder-${off}`)).toBe(false);
    expect(row.last_sent?.[`reminder:${off}`]).toBeUndefined();
  });

  test('Monday 08:00 sends "Deine Woche" with last week\'s numbers', async () => {
    const user = await createUser({ name: 'Wochen Wilma' });
    const sub = fakeSubscription(service);
    await subscribe(user, sub);
    await create(user, 'targets', {
      valid_from: '2026-01-01',
      kcal: 2000,
      protein_g: 120,
      carbs_g: 230,
      fat_g: 67,
      fibre_g: 30,
      day_type: 'all',
    });
    // week Mon 2 – Sun 8 Nov 2026: two logged days, 1800 + 2000 kcal
    for (const [date, kcal] of [
      ['2026-11-02', 1800],
      ['2026-11-08', 2000],
    ] as const) {
      await create(user, 'log_entries', {
        date,
        logged_at: Date.parse(`${date}T12:00:00+01:00`),
        food: '',
        recipe: '',
        name: 'Essen',
        quantity: 1,
        unit: 'serving',
        grams: 500,
        nutrients: {
          kcal,
          kj: Math.round(kcal * 4.184),
          protein_g: 80,
          carbs_g: 200,
          sugar_g: 10,
          fat_g: 70,
          sat_fat_g: 20,
          fibre_g: 25,
          salt_g: 5,
        },
        input_method: 'search',
      });
    }
    const token = await superuserToken();
    // runs with a fake "now" are limited to this user, so parallel tests get no stray messages

    // Sunday evening: nothing yet
    const sunday = await api<RunReport>('/api/sumlife/admin/push/run', {
      token,
      body: { now: berlinInstant('2026-11-08', '20:00'), owner: user.id },
    });
    const id = (await subscriptionRow(sub.endpoint))!.id;
    expect(sunday.body.sent.filter((s) => s.subscription === id)).toEqual([]);

    // Monday 9 Nov, 08:05 Berlin
    const monday = await api<RunReport>('/api/sumlife/admin/push/run', {
      token,
      body: { now: berlinInstant('2026-11-09', '08:05'), owner: user.id },
    });
    expect(monday.body.sent).toContainEqual({ subscription: id, key: 'weekly' });
    await expect
      .poll(() => payloadsFor(service, sub).filter((p) => p.tag === 'weekly-summary'))
      .toEqual([
        {
          title: 'Deine Woche',
          body: 'Ø 1.900 kcal pro Tag (Ziel 2.000). An 2 von 7 Tagen erfasst.',
          url: '/fortschritt',
          tag: 'weekly-summary',
        },
      ]);
  });

  test('"Deine Woche" compares against the per-day targets Heute shows (NUT-9, INT-4)', async () => {
    const user = await createUser({ name: 'Ziel Zora' });
    const sub = fakeSubscription(service);
    await subscribe(user, sub);
    await create(user, 'profiles', {
      birth_year: 1990,
      sex: 'female',
      height_cm: 170,
      activity: 'light',
      goal: 'maintain',
      pace_kg_week: 0,
      show_calories: true,
      no_numbers: false,
      activity_adjust: 'half',
      macro_mode: 'grams',
      sources: null,
      onboarded: true,
      target_weight_kg: 0,
      diet_prefs: null,
      training_days: true,
      day_type_overrides: null,
    });
    const target = (valid_from: string, kcal: number, day_type: string) =>
      create(user, 'targets', {
        valid_from,
        kcal,
        protein_g: 120,
        carbs_g: 230,
        fat_g: 67,
        fibre_g: 30,
        day_type,
      });
    await target('2026-01-01', 2000, 'all');
    await target('2026-11-05', 2200, 'all'); // changed on Thursday of the summarised week
    await target('2026-01-01', 2600, 'training');
    // workout at 00:30 Berlin on Monday (still Sunday in UTC) → Monday is a training day
    const start = Date.parse('2026-11-01T23:30:00Z');
    await create(user, 'workouts', {
      start,
      end: start + 45 * 60_000,
      type: 'running',
      kcal: 300,
      distance_m: 5000,
      source: 'health_connect',
      external_id: 'hc:run-push-week',
    });
    for (const [date, active_kcal] of [
      ['2026-11-02', 400],
      ['2026-11-06', 300],
    ] as const) {
      await create(user, 'activity_days', {
        date,
        active_kcal,
        total_kcal: 2500,
        steps: 9000,
        source: 'health_connect',
        external_id: `hc:day:${date}`,
      });
    }
    for (const [date, kcal] of [
      ['2026-11-02', 2400],
      ['2026-11-03', 2000],
      ['2026-11-06', 2350],
    ] as const) {
      await create(user, 'log_entries', {
        date,
        logged_at: Date.parse(`${date}T12:00:00+01:00`),
        food: '',
        recipe: '',
        name: 'Essen',
        quantity: 1,
        unit: 'serving',
        grams: 500,
        nutrients: {
          kcal,
          kj: Math.round(kcal * 4.184),
          protein_g: 80,
          carbs_g: 200,
          sugar_g: 10,
          fat_g: 70,
          sat_fat_g: 20,
          fibre_g: 25,
          salt_g: 5,
        },
        input_method: 'search',
      });
    }
    const monday = await api<RunReport>('/api/sumlife/admin/push/run', {
      token: await superuserToken(),
      body: { now: berlinInstant('2026-11-09', '08:05'), owner: user.id },
    });
    const id = (await subscriptionRow(sub.endpoint))!.id;
    expect(monday.body.sent).toContainEqual({ subscription: id, key: 'weekly' });
    // Mon training 2600 + 200 (50 % of 400), Tue general 2000, Fri general 2200 + 150
    // → Ø target (2800 + 2000 + 2350) / 3 = 2383; Ø eaten (2400 + 2000 + 2350) / 3 = 2250
    await expect
      .poll(() => payloadsFor(service, sub).filter((p) => p.tag === 'weekly-summary'))
      .toEqual([
        {
          title: 'Deine Woche',
          body: 'Ø 2.250 kcal pro Tag (Ziel 2.383). An 3 von 7 Tagen erfasst.',
          url: '/fortschritt',
          tag: 'weekly-summary',
        },
      ]);
  });

  test('subscriptions the push service reports as gone are removed', async () => {
    const user = await createUser({ name: 'Weg Wanda' });
    const gone = await startMockPushService();
    try {
      gone.status = 410;
      const sub = fakeSubscription(gone);
      await subscribe(user, sub);
      const res = await api<{ sent: number; failed: number }>('/api/sumlife/push/test', {
        token: user.token,
        body: {},
      });
      // e2e runs with a mock Pushy server; this user has not opted in to Pushy
      expect(res.body).toEqual({ sent: 0, failed: 1, pushy: 'off' });
      expect(gone.messages).toHaveLength(1);
      await expect.poll(() => subscriptionRow(sub.endpoint)).toBeUndefined();
    } finally {
      await gone.close();
    }
  });

  test('subscribe validates endpoint, keys and time zone', async () => {
    const user = await createUser();
    const sub = fakeSubscription(service);
    const post = (body: unknown) => api('/api/sumlife/push/subscribe', { token: user.token, body });
    expect((await post({ ...sub, keys: sub.keys, endpoint: 'not a url', tz: TZ })).status).toBe(
      400,
    );
    expect(
      (
        await post({
          endpoint: sub.endpoint,
          keys: { p256dh: 'AAAA', auth: sub.keys.auth },
          tz: TZ,
        })
      ).status,
    ).toBe(400);
    expect(
      (await post({ endpoint: sub.endpoint, keys: sub.keys, tz: 'Mars/Olympus' })).status,
    ).toBe(400);
    const anonymous = await api('/api/sumlife/push/subscribe', {
      body: { endpoint: sub.endpoint, keys: sub.keys, tz: TZ },
    });
    expect(anonymous.status).toBe(401);
    // nobody can read another user's subscription
    await subscribe(user, sub);
    const other = await createUser();
    const list = await api<ListResult>('/api/collections/push_subscriptions/records', {
      token: other.token,
    });
    expect(list.body.items).toEqual([]);
  });
});
