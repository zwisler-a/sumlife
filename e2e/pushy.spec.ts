// Pushy reminder channel (ADR pending-pushy-channel): per-user opt-in in Einstellungen →
// Erinnerungen, test message and cron reminders delivered to a mock Pushy server next to Web Push.
import { expect, test } from '@playwright/test';
import {
  api,
  createOnboardedUser,
  createUser,
  externalBaseUrl,
  fakeSubscription,
  localNow,
  newId,
  pushyMessages,
  signInContext,
  startMockPushService,
  superuserToken,
  waitForSyncReady,
  type MockPushService,
  type TestUser,
} from './fixtures';

const TZ = 'Europe/Berlin';

type PushySettings = {
  available: boolean;
  enabled: boolean;
  topic: string;
  default_topic: string;
  tz: string;
};
type RunReport = {
  sent: { subscription: string; key: string }[];
  pushy: { enabled: boolean; sent: { user: string; key: string }[]; failed: unknown[] };
};

async function createReminder(user: TestUser, localTime: string, label = '') {
  const id = newId();
  const res = await api('/api/collections/reminders/records', {
    token: user.token,
    body: {
      id,
      owner: user.id,
      modified_at: Date.now(),
      deleted: false,
      label,
      local_time: localTime,
      enabled: true,
    },
  });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return id;
}

async function enablePushy(user: TestUser, topic: string) {
  const res = await api<PushySettings>('/api/sumlife/push/pushy', {
    token: user.token,
    body: { enabled: true, topic, tz: TZ },
  });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body;
}

test.describe('Pushy channel with a mock Pushy server', () => {
  test.skip(!!externalBaseUrl, 'the container has no mock Pushy server');

  test('config, defaults and validation of the Pushy settings', async () => {
    const user = await createUser({ name: 'Jürgen Groß' });
    const config = await api<{ pushy: boolean }>('/api/sumlife/push/config', {
      token: user.token,
    });
    expect(config.body.pushy).toBe(true);

    const initial = await api<PushySettings>('/api/sumlife/push/pushy', { token: user.token });
    expect(initial.body).toEqual({
      available: true,
      enabled: false,
      topic: '/sumlife/juergen-gross',
      default_topic: '/sumlife/juergen-gross',
      tz: '',
    });

    for (const topic of ['ohne-slash', '/mit leerzeichen', '/wild/*', `/${'a'.repeat(255)}`]) {
      const res = await api<{ data: { code: { code: string } } }>('/api/sumlife/push/pushy', {
        token: user.token,
        body: { enabled: true, topic, tz: TZ },
      });
      expect(res.status, topic).toBe(400);
      expect(res.body.data.code.code).toBe('invalid_topic');
    }
    const badTz = await api('/api/sumlife/push/pushy', {
      token: user.token,
      body: { enabled: true, topic: '', tz: 'Mars/Olympus' },
    });
    expect(badTz.status).toBe(400);

    // the hidden fields are not writable through the records API and never returned
    await enablePushy(user, '');
    await api(`/api/collections/users/records/${user.id}`, {
      method: 'PATCH',
      token: user.token,
      body: { pushy_topic: '/fremd' },
    });
    const own = await api<Record<string, unknown>>(`/api/collections/users/records/${user.id}`, {
      token: user.token,
    });
    expect(own.body).not.toHaveProperty('pushy_topic');
    expect(Object.keys(own.body).some((k) => k.startsWith('pushy_'))).toBe(false);
    const after = await api<PushySettings>('/api/sumlife/push/pushy', { token: user.token });
    expect(after.body.topic).toBe('/sumlife/juergen-gross');
  });

  test('opting in from Einstellungen → Erinnerungen and sending a test message', async ({
    page,
    context,
  }) => {
    const user = await createOnboardedUser({ name: 'Pushy Petra' });
    const topic = `/e2e/ui-${user.id}`;
    await signInContext(context, user);
    await page.goto('/einstellungen/erinnerungen');
    await waitForSyncReady(page, user.id);

    const card = page.getByTestId('pushy-card');
    await expect(card).toBeVisible();
    const toggle = card.getByRole('switch', { name: 'Über Pushy senden' });
    await expect(toggle).not.toBeChecked();
    const input = card.getByLabel('Pushy-Thema');
    await expect(input).toHaveValue('/sumlife/pushy-petra');

    await input.fill('kein thema');
    await expect(card.getByText(/Ungültiges Thema/)).toBeVisible();
    await expect(card.getByRole('button', { name: 'Thema speichern' })).toBeDisabled();

    await input.fill(topic);
    await card.getByRole('button', { name: 'Thema speichern' }).click();
    await expect(page.getByText('Pushy-Thema gespeichert.')).toBeVisible();
    await toggle.click();
    await expect(page.getByText('Erinnerungen kommen jetzt auch über Pushy.')).toBeVisible();
    await expect(toggle).toBeChecked();

    const settings = await api<PushySettings>('/api/sumlife/push/pushy', { token: user.token });
    expect(settings.body).toMatchObject({ enabled: true, topic, tz: TZ });

    await card.getByRole('button', { name: 'Testmitteilung über Pushy senden' }).click();
    await expect(page.getByText('Testmitteilung über Pushy gesendet.')).toBeVisible();
    expect(await pushyMessages(topic)).toEqual([
      {
        topic,
        title: 'Sumlife',
        body: 'Mitteilungen funktionieren auf diesem Gerät.',
        tag: 'sumlife-test',
        ttl: 3600,
        priority: 'default',
        symbol: 'check',
        color: '#15803d',
        content_type: 'application/json',
      },
    ]);

    // after a reload the choice is still there
    await page.reload();
    await expect(page.getByTestId('pushy-card').getByLabel('Pushy-Thema')).toHaveValue(topic);
    await expect(
      page.getByTestId('pushy-card').getByRole('switch', { name: 'Über Pushy senden' }),
    ).toBeChecked();
  });

  test.describe('schedule', () => {
    let service: MockPushService;
    test.beforeAll(async () => {
      service = await startMockPushService();
    });
    test.afterAll(async () => {
      await service.close();
    });

    test('a due reminder goes to Web Push and Pushy, once; a failing topic does not block others', async () => {
      const user = await createUser({ name: 'Fan Out' });
      const topic = `/e2e/cron-${user.id}`;
      const sub = fakeSubscription(service);
      const subscribed = await api('/api/sumlife/push/subscribe', {
        token: user.token,
        body: { endpoint: sub.endpoint, keys: sub.keys, tz: TZ },
      });
      expect(subscribed.status).toBe(204);
      await enablePushy(user, topic);

      const failing = await createUser({ name: 'Fail Fritz' });
      await enablePushy(failing, `/e2e-fail/${failing.id}`);

      const now = localNow(TZ);
      const reminder = await createReminder(user, now.time, 'Pushy-Pause');
      await createReminder(failing, now.time);

      const token = await superuserToken();
      for (const u of [failing, user]) {
        const run = await api<RunReport>('/api/sumlife/admin/push/run', {
          token,
          body: { owner: u.id },
        });
        expect(run.status).toBe(200);
        expect(run.body.pushy.enabled).toBe(true);
      }
      // (the real per-minute cron may have sent it first; either way exactly once)
      await expect.poll(async () => (await pushyMessages(topic)).length).toBe(1);
      const [message] = await pushyMessages(topic);
      expect(message).toMatchObject({
        topic,
        title: 'Pushy-Pause',
        body: 'Tippe hier, um dein Essen zu erfassen.',
        tag: `sumlife-reminder-${reminder}`,
        priority: 'default',
        symbol: 'alarm',
      });
      // the same reminder also reached the Web Push subscription
      const path = new URL(sub.endpoint).pathname;
      await expect.poll(() => service.messages.filter((m) => m.path === path).length).toBe(1);

      // a second run sends nothing again
      const again = await api<RunReport>('/api/sumlife/admin/push/run', {
        token,
        body: { owner: user.id },
      });
      expect(again.body.pushy.sent).toEqual([]);
      expect(await pushyMessages(topic)).toHaveLength(1);

      // the failing topic was tried (mock answers 500) and is retried on later runs
      expect((await pushyMessages(`/e2e-fail/${failing.id}`)).length).toBeGreaterThan(0);
      const retry = await api<RunReport>('/api/sumlife/admin/push/run', {
        token,
        body: { owner: failing.id },
      });
      expect(retry.body.pushy.failed.length).toBeGreaterThan(0);
    });
  });
});
