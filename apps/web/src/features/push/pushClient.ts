/**
 * Browser side of Web Push (T13): feature detection, iOS hints, subscribe/unsubscribe through the
 * service worker's PushManager, and keeping the stored subscription (incl. time zone) fresh.
 */
import type { PushSubscribeRequest } from '@sumlife/shared';
import { pb } from '../../api/pocketbase';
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

// ---------------------------------------------------------------- owner marker (ADR-0067)

/** localStorage key: id of the account this browser's push subscription was stored for. */
export const PUSH_OWNER_KEY = 'sumlife.push.owner';

function readPushOwner(): string | null {
  try {
    return localStorage.getItem(PUSH_OWNER_KEY);
  } catch {
    return null;
  }
}

function writePushOwner(userId: string | null | undefined): void {
  try {
    if (userId) localStorage.setItem(PUSH_OWNER_KEY, userId);
    else localStorage.removeItem(PUSH_OWNER_KEY);
  } catch {
    // storage unavailable — the marker is a best-effort guard
  }
}

function signedInUserId(): string | null {
  const record = pb.authStore.token ? pb.authStore.record : null;
  return record?.collectionName === 'users' && typeof record.id === 'string' ? record.id : null;
}

/** Resolves with `promise`, or with `fallback` after `ms` (rejections become `fallback` too). */
function withTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise.catch(() => fallback),
    new Promise<T>((resolve) => {
      timer = setTimeout(() => resolve(fallback), ms);
    }),
  ]).finally(() => clearTimeout(timer));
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
  writePushOwner(signedInUserId());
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
  writePushOwner(null);
  await deletePushSubscription(endpoint);
}

/**
 * Explicit sign-out (ADR-0067): removes this browser's subscription on the server (with the still
 * valid token) and unsubscribes it in the browser, so the device stops receiving the signed-out
 * user's reminders and weekly summary. Best effort and bounded by `timeoutMs`: offline the server
 * row stays, but the unsubscribed endpoint answers 404/410 and the server drops it on the next
 * send. Never throws. Call it before the auth store is cleared.
 */
export async function releasePushSubscription(timeoutMs = 3000): Promise<void> {
  writePushOwner(null);
  try {
    if (!pushApisAvailable()) return;
    const container = navigator.serviceWorker;
    const registration = await withTimeout<ServiceWorkerRegistration | null | undefined>(
      container.getRegistration ? container.getRegistration() : container.ready,
      timeoutMs,
      null,
    );
    const subscription = registration
      ? await withTimeout(registration.pushManager.getSubscription(), timeoutMs, null)
      : null;
    if (!subscription) return;
    const endpoint = subscription.endpoint;
    await Promise.allSettled([
      withTimeout(deletePushSubscription(endpoint), timeoutMs, undefined),
      withTimeout(subscription.unsubscribe(), timeoutMs, false),
    ]);
  } catch {
    // sign-out must not fail because of push
  }
}

/**
 * Re-sends an existing subscription (e.g. on app start) so the server knows the current time
 * zone. A subscription stored for a different account (its session expired and someone else
 * signed in on this device) is unsubscribed instead of being moved to the new user, who never
 * turned push on (ADR-0067). Subscriptions without an owner marker (stored before ADR-0067) are
 * claimed by the signed-in user. Errors are ignored.
 */
export async function refreshPushSubscription(
  userId: string | null = signedInUserId(),
): Promise<boolean> {
  try {
    if (!pushApisAvailable()) return false;
    const owner = readPushOwner();
    const switched = !!userId && !!owner && owner !== userId;
    if (!switched && Notification.permission !== 'granted') return false;
    const subscription = await currentSubscription();
    if (!subscription) return false;
    if (switched) {
      writePushOwner(null);
      await subscription.unsubscribe();
      return false;
    }
    await savePushSubscription(subscriptionToRequest(subscription, currentTimeZone()));
    writePushOwner(userId);
    return true;
  } catch {
    return false;
  }
}
