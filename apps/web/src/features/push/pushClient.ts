/**
 * Browser side of Web Push (T13): feature detection, iOS hints, subscribe/unsubscribe through the
 * service worker's PushManager, and keeping the stored subscription (incl. time zone) fresh.
 */
import type { PushSubscribeRequest } from '@sumlife/shared';
import { deletePushSubscription, fetchPushConfig, savePushSubscription } from '../../api/sumlife';

export type PlatformInfo = { ios: boolean; standalone: boolean };

/** iOS / iPadOS (iPadOS 13+ reports itself as "Macintosh" but has touch). */
export function detectPlatform(
  nav: Pick<Navigator, 'userAgent' | 'maxTouchPoints'> & { standalone?: boolean } = navigator,
  matchMedia: ((q: string) => { matches: boolean }) | undefined = typeof window !== 'undefined'
    ? window.matchMedia?.bind(window)
    : undefined,
): PlatformInfo {
  const ua = nav.userAgent;
  const ios =
    /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && (nav.maxTouchPoints ?? 0) > 1);
  const standalone =
    nav.standalone === true || (matchMedia?.('(display-mode: standalone)').matches ?? false);
  return { ios, standalone };
}

/** Whether this browser exposes the APIs Web Push needs. */
export function pushApisAvailable(
  win: { PushManager?: unknown; Notification?: unknown } = window as never,
  nav: { serviceWorker?: unknown } = navigator,
): boolean {
  return !!nav.serviceWorker && 'PushManager' in win && 'Notification' in win;
}

/** VAPID public key (base64url) → bytes for `applicationServerKey`. */
export function urlBase64ToUint8Array(value: string): Uint8Array<ArrayBuffer> {
  const padded = value + '='.repeat((4 - (value.length % 4)) % 4);
  const raw = atob(padded.replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

/** The device's IANA time zone (reminder times are local to it). */
export function currentTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

/** Request body for /push/subscribe from a browser PushSubscription. */
export function subscriptionToRequest(
  subscription: Pick<PushSubscription, 'toJSON'>,
  tz: string,
): PushSubscribeRequest {
  const json = subscription.toJSON();
  return {
    endpoint: json.endpoint ?? '',
    keys: { p256dh: json.keys?.p256dh ?? '', auth: json.keys?.auth ?? '' },
    tz,
  };
}

const SW_TIMEOUT_MS = 10_000;

/** The active service worker registration (waits up to 10 s), or null. */
export async function serviceWorkerRegistration(): Promise<ServiceWorkerRegistration | null> {
  if (!('serviceWorker' in navigator)) return null;
  return Promise.race([
    navigator.serviceWorker.ready,
    new Promise<null>((resolve) => setTimeout(() => resolve(null), SW_TIMEOUT_MS)),
  ]);
}

/** This browser's current push subscription, or null. */
export async function currentSubscription(): Promise<PushSubscription | null> {
  if (!pushApisAvailable()) return null;
  const registration = await serviceWorkerRegistration();
  if (!registration) return null;
  return registration.pushManager.getSubscription();
}

export type EnableResult = 'enabled' | 'denied' | 'unsupported' | 'not_configured';

/**
 * Asks for permission, subscribes with the server's VAPID key and stores the subscription.
 * Throws on network/server errors.
 */
export async function enablePush(): Promise<EnableResult> {
  if (!pushApisAvailable()) return 'unsupported';
  const config = await fetchPushConfig();
  if (!config.enabled || !config.public_key) return 'not_configured';
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') return 'denied';
  const registration = await serviceWorkerRegistration();
  if (!registration) return 'unsupported';
  const key = urlBase64ToUint8Array(config.public_key);
  let subscription = await registration.pushManager.getSubscription();
  if (subscription && !sameKey(subscription, key)) {
    // the server's VAPID key changed → the old subscription cannot be used any more
    await subscription.unsubscribe();
    subscription = null;
  }
  subscription ??= await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: key,
  });
  await savePushSubscription(subscriptionToRequest(subscription, currentTimeZone()));
  return 'enabled';
}

function sameKey(subscription: PushSubscription, key: Uint8Array): boolean {
  const current = subscription.options?.applicationServerKey;
  if (!current) return true;
  const bytes = new Uint8Array(current);
  return bytes.length === key.length && bytes.every((b, i) => b === key[i]);
}

/** Unsubscribes this browser and removes the subscription on the server. */
export async function disablePush(): Promise<void> {
  const subscription = await currentSubscription();
  if (!subscription) return;
  const endpoint = subscription.endpoint;
  await subscription.unsubscribe();
  await deletePushSubscription(endpoint);
}

/**
 * Re-sends an existing subscription (e.g. on app start) so the server knows the current time
 * zone and still has the subscription after the user switched accounts. Errors are ignored.
 */
export async function refreshPushSubscription(): Promise<boolean> {
  try {
    if (!pushApisAvailable() || Notification.permission !== 'granted') return false;
    const subscription = await currentSubscription();
    if (!subscription) return false;
    await savePushSubscription(subscriptionToRequest(subscription, currentTimeZone()));
    return true;
  } catch {
    return false;
  }
}
