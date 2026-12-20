// Unit tests for the service worker push handlers (apps/web/public/push-sw.js), run against a
// fake ServiceWorkerGlobalScope.
import { describe, expect, it, vi } from 'vitest';
import source from '../../../public/push-sw.js?raw';

const ORIGIN = 'https://sumlife.example';

type Listener = (event: unknown) => void;
type FakeClient = {
  url: string;
  navigate: ReturnType<typeof vi.fn>;
  focus: ReturnType<typeof vi.fn>;
};

function loadWorker(clients: FakeClient[] = []) {
  const listeners: Record<string, Listener> = {};
  const scope = {
    location: { origin: ORIGIN },
    registration: { showNotification: vi.fn(() => Promise.resolve()) },
    clients: {
      matchAll: vi.fn(() => Promise.resolve(clients)),
      openWindow: vi.fn((url: string) => Promise.resolve({ url })),
    },
    addEventListener: (type: string, fn: Listener) => {
      listeners[type] = fn;
    },
    sumlifePush: undefined as unknown,
  };
  new Function('self', source)(scope);
  return { scope, listeners };
}

function client(url: string): FakeClient {
  const c: FakeClient = {
    url,
    navigate: vi.fn((target: string) => Promise.resolve({ ...c, url: target })),
    focus: vi.fn(() => Promise.resolve(c)),
  };
  return c;
}

/** A trusted-like event that records waitUntil promises. */
function extendable<T extends object>(props: T) {
  const pending: Promise<unknown>[] = [];
  return {
    event: { ...props, waitUntil: (p: Promise<unknown>) => pending.push(p) },
    settled: () => Promise.all(pending),
  };
}

const pushData = (value: unknown) => ({
  json: () => (typeof value === 'string' ? JSON.parse(value) : value),
  text: () => String(value),
});

describe('push event', () => {
  it('shows the notification from the JSON payload', async () => {
    const { scope, listeners } = loadWorker();
    const { event, settled } = extendable({
      data: pushData({
        title: 'Deine Woche',
        body: 'An 5 von 7 Tagen erfasst.',
        url: '/fortschritt',
        tag: 'weekly-summary',
      }),
    });
    listeners.push!(event);
    await settled();
    expect(scope.registration.showNotification).toHaveBeenCalledWith('Deine Woche', {
      body: 'An 5 von 7 Tagen erfasst.',
      icon: '/pwa-192.png',
      badge: '/pwa-192.png',
      lang: 'de',
      data: { url: '/fortschritt' },
      tag: 'weekly-summary',
      renotify: true,
    });
  });

  it('falls back to defaults for text or empty payloads', async () => {
    const { scope, listeners } = loadWorker();
    const text = extendable({
      data: {
        json: () => {
          throw new SyntaxError('not json');
        },
        text: () => 'Hallo',
      },
    });
    listeners.push!(text.event);
    const empty = extendable({ data: null });
    listeners.push!(empty.event);
    await Promise.all([text.settled(), empty.settled()]);
    expect(scope.registration.showNotification).toHaveBeenNthCalledWith(
      1,
      'Sumlife',
      expect.objectContaining({ body: 'Hallo', data: { url: '/' } }),
    );
    expect(scope.registration.showNotification).toHaveBeenNthCalledWith(
      2,
      'Sumlife',
      expect.objectContaining({ body: '', data: { url: '/' } }),
    );
  });

  it('works for synthetic events whose waitUntil throws', () => {
    const { scope, listeners } = loadWorker();
    listeners.push!({
      data: pushData({ title: 'X', body: '', url: '/' }),
      waitUntil: () => {
        throw new DOMException('untrusted', 'InvalidStateError');
      },
    });
    expect(scope.registration.showNotification).toHaveBeenCalledOnce();
  });
});

describe('safe URLs', () => {
  it('only follows same-origin paths', () => {
    const { scope } = loadWorker();
    const { safePath } = scope.sumlifePush as { safePath: (u: unknown) => string };
    expect(safePath('/fortschritt')).toBe('/fortschritt');
    expect(safePath('/einstellungen/erinnerungen?x=1')).toBe('/einstellungen/erinnerungen?x=1');
    expect(safePath('https://evil.example/')).toBe('/');
    expect(safePath('//evil.example/')).toBe('/');
    expect(safePath('/\\evil.example')).toBe('/');
    expect(safePath('javascript:alert(1)')).toBe('/');
    expect(safePath(undefined)).toBe('/');
  });
});

describe('notificationclick', () => {
  function clickEvent(url: unknown) {
    const close = vi.fn();
    return { close, ...extendable({ notification: { data: { url }, close } }) };
  }

  it('navigates and focuses an open app window', async () => {
    const open = client(`${ORIGIN}/`);
    const { scope, listeners } = loadWorker([open]);
    const { event, settled, close } = clickEvent('/fortschritt');
    listeners.notificationclick!(event);
    await settled();
    expect(close).toHaveBeenCalled();
    expect(open.navigate).toHaveBeenCalledWith(`${ORIGIN}/fortschritt`);
    expect(scope.clients.openWindow).not.toHaveBeenCalled();
  });

  it('only focuses when the window already shows the page', async () => {
    const open = client(`${ORIGIN}/fortschritt`);
    const { listeners } = loadWorker([open]);
    const { event, settled } = clickEvent('/fortschritt');
    listeners.notificationclick!(event);
    await settled();
    expect(open.navigate).not.toHaveBeenCalled();
    expect(open.focus).toHaveBeenCalled();
  });

  it('opens a new window when no app window exists (other origins ignored)', async () => {
    const foreign = client('https://other.example/');
    const { scope, listeners } = loadWorker([foreign]);
    const { event, settled } = clickEvent('/');
    listeners.notificationclick!(event);
    await settled();
    expect(foreign.navigate).not.toHaveBeenCalled();
    expect(scope.clients.openWindow).toHaveBeenCalledWith(`${ORIGIN}/`);
  });

  it('never opens foreign URLs and survives focus/navigate errors', async () => {
    const open = client(`${ORIGIN}/vorlagen`);
    open.focus.mockRejectedValue(new DOMException('no gesture', 'InvalidAccessError'));
    const { listeners } = loadWorker([open]);
    const { event, settled } = clickEvent('https://evil.example/phish');
    listeners.notificationclick!(event);
    await expect(settled()).resolves.toBeDefined();
    expect(open.navigate).toHaveBeenCalledWith(`${ORIGIN}/`);

    const broken = client(`${ORIGIN}/vorlagen`);
    broken.navigate.mockRejectedValue(new TypeError('not controlled'));
    const second = loadWorker([broken]);
    const click = clickEvent('/fortschritt');
    second.listeners.notificationclick!(click.event);
    await expect(click.settled()).resolves.toBeDefined();
    expect(broken.focus).toHaveBeenCalled();
  });
});
