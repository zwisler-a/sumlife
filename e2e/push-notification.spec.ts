// T13 (ACC-8): the service worker's push handler shows notifications and a click on one opens
// the page from the payload. Pushes are delivered through the DevTools protocol
// (ServiceWorker.deliverPushMessage), a trusted push event like a real push service would cause.
import { expect, test, type BrowserContext, type Page, type Worker } from '@playwright/test';
import { createOnboardedUser, signInContext, waitForServiceWorker } from './fixtures';

// The default headless shell refuses notification permission inside service workers; the new
// headless mode of the full Chromium build (installed by `playwright install chromium`) has it.
test.use({ channel: 'chromium' });

type Payload = { title: string; body: string; url: string; tag?: string };
type Shown = { title: string; body: string; tag: string; data: unknown };

/** The bits of the service worker scope used here (e2e compiles without the WebWorker lib). */
type SwScope = {
  registration: { getNotifications: (filter?: { tag?: string }) => Promise<Shown[]> };
  dispatchEvent: (event: Event) => boolean;
};
type NotificationEventCtor = new (type: string, init: { notification: Shown }) => Event;

async function appWorker(context: BrowserContext): Promise<Worker> {
  return context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
}

async function deliverPush(page: Page, context: BrowserContext, origin: string, payload: Payload) {
  const cdp = await context.newCDPSession(page);
  const ids: string[] = [];
  cdp.on('ServiceWorker.workerRegistrationUpdated', (event) => {
    for (const r of event.registrations) if (!r.isDeleted) ids.push(r.registrationId);
  });
  await cdp.send('ServiceWorker.enable');
  await expect.poll(() => ids.length).toBeGreaterThan(0);
  await cdp.send('ServiceWorker.deliverPushMessage', {
    origin,
    registrationId: ids[0]!,
    data: JSON.stringify(payload),
  });
  await cdp.detach();
}

async function shownNotifications(worker: Worker) {
  return worker.evaluate(async () => {
    const sw = self as unknown as SwScope;
    const list = await sw.registration.getNotifications();
    return list.map((n) => ({ title: n.title, body: n.body, tag: n.tag, data: n.data }));
  });
}

async function clickNotification(worker: Worker, tag: string) {
  await worker.evaluate(async (wanted) => {
    const sw = self as unknown as SwScope;
    const [notification] = await sw.registration.getNotifications({ tag: wanted });
    if (!notification) throw new Error(`notification ${wanted} not shown`);
    const Ctor = (self as unknown as { NotificationEvent: NotificationEventCtor })
      .NotificationEvent;
    sw.dispatchEvent(new Ctor('notificationclick', { notification }));
  }, tag);
}

test.describe('Service worker push handler', () => {
  test('shows pushed notifications and a click opens the right page', async ({
    page,
    context,
    baseURL,
  }) => {
    const user = await createOnboardedUser({ name: 'Klick Klara' });
    const origin = new URL(baseURL!).origin;
    await context.grantPermissions(['notifications'], { origin: baseURL });
    await signInContext(context, user);
    await page.goto('/');
    await waitForServiceWorker(page);
    const worker = await appWorker(context);
    // unique tags: the platform notification store is shared by parallel browser instances
    const run = Math.random().toString(36).slice(2, 8);
    const weeklyTag = `weekly-summary-${run}`;
    const reminderTag = `reminder-${run}`;
    const foreignTag = `foreign-${run}`;

    // weekly summary → Fortschritt
    await deliverPush(page, context, origin, {
      title: 'Deine Woche',
      body: 'Ø 1.900 kcal pro Tag (Ziel 2.000). An 2 von 7 Tagen erfasst.',
      url: '/fortschritt',
      tag: weeklyTag,
    });
    await expect
      .poll(() => shownNotifications(worker))
      .toContainEqual({
        title: 'Deine Woche',
        body: 'Ø 1.900 kcal pro Tag (Ziel 2.000). An 2 von 7 Tagen erfasst.',
        tag: weeklyTag,
        data: { url: '/fortschritt' },
      });
    await clickNotification(worker, weeklyTag);
    await expect(page).toHaveURL(`${origin}/fortschritt`);
    await expect(page.getByRole('heading', { name: 'Fortschritt', level: 1 })).toBeVisible();
    // the clicked notification is closed
    await expect
      .poll(async () => (await shownNotifications(worker)).map((n) => n.tag))
      .not.toContain(weeklyTag);

    // reminder at a chosen time → Heute
    await deliverPush(page, context, origin, {
      title: 'Zeit zum Erfassen',
      body: 'Tippe hier, um dein Essen zu erfassen.',
      url: '/',
      tag: reminderTag,
    });
    await expect
      .poll(async () => (await shownNotifications(worker)).map((n) => n.tag))
      .toContain(reminderTag);
    await clickNotification(worker, reminderTag);
    await expect(page).toHaveURL(`${origin}/`);

    // foreign URLs in a payload are never followed
    await page.goto('/vorlagen');
    await deliverPush(page, context, origin, {
      title: 'Fremd',
      body: 'x',
      url: 'https://example.invalid/phish',
      tag: foreignTag,
    });
    // the navigation above may restart the service worker: look it up again on every poll, and
    // give a loaded machine more than the default 5 s to show the notification
    await expect
      .poll(
        async () =>
          (await shownNotifications(await appWorker(context))).find((n) => n.tag === foreignTag)
            ?.data,
        { timeout: 15_000 },
      )
      .toEqual({ url: '/' });
    await clickNotification(await appWorker(context), foreignTag);
    await expect(page).toHaveURL(`${origin}/`);
  });
});
