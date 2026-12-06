// AI requests go through the offline queue (`ai_queue`, T03): the processor runs them right away
// when online and after reconnecting otherwise. Handlers resolve to an `AiOutcome`; permanent
// failures (bad image, blocked, …) become a failed outcome, transient ones (offline, 429, 5xx)
// are thrown so the processor retries them with backoff.
import { ClientResponseError } from 'pocketbase';
import { ZodError } from 'zod';
import type { AiLabelResult, AiFoodsResult } from '@sumlife/shared';
import { analyzeLabelPhoto, analyzeFoodPhoto, analyzeFoodText } from '../../api/sumlife';
import {
  enqueueAi,
  type AiQueueItem,
  type AiQueueKind,
  type AiQueueProcessor,
  type SumlifeDb,
} from '../../data';
import { t } from '../../i18n';

export type PhotoPayload = { image: Blob };
export type LabelPayload = { image: Blob; barcode?: string };
export type TextPayload = { text: string };

export type AiFailure = { ok: false; code: string; message: string };
export type AiOutcome<R> = { ok: true; data: R } | AiFailure;

export type FoodsOutcome = AiOutcome<AiFoodsResult>;
export type LabelOutcome = AiOutcome<AiLabelResult>;

/**
 * Where the request was made (the review logs to this date and time by default). `input: 'voice'`
 * (T16) marks text that was dictated, so its entries get input method "voice".
 */
export type AiRequestContext = { date: string; time?: string; input?: 'voice' };

export type FoodsQueueItem = AiQueueItem<PhotoPayload | TextPayload, FoodsOutcome>;
export type LabelQueueItem = AiQueueItem<LabelPayload, LabelOutcome>;

/** Status codes worth retrying: offline (0), rate limits, server/gateway errors. */
const RETRY_STATUSES = new Set([0, 408, 429, 502, 503, 504]);

/** Error code + German message of a failed AI request. */
export function describeAiError(error: unknown): { code: string; message: string; retry: boolean } {
  if (error instanceof ClientResponseError) {
    const data = (error.response?.data ?? {}) as { code?: unknown };
    const code = typeof data.code === 'string' ? data.code : `http_${error.status}`;
    const serverMessage = (error.response as { message?: unknown } | undefined)?.message;
    const message =
      typeof serverMessage === 'string' && serverMessage.trim() !== ''
        ? serverMessage
        : t('aiLogging.errors.generic');
    return { code, message, retry: RETRY_STATUSES.has(error.status) || error.isAbort };
  }
  if (error instanceof ZodError) {
    return {
      code: 'invalid_response',
      message: t('aiLogging.errors.invalidResponse'),
      retry: false,
    };
  }
  if (error instanceof TypeError) {
    // fetch failed: offline or the server is unreachable
    return { code: 'network', message: t('aiLogging.errors.generic'), retry: true };
  }
  return { code: 'unknown', message: t('aiLogging.errors.generic'), retry: false };
}

/** Runs an AI call; permanent errors resolve as a failed outcome, transient ones are thrown. */
export async function toOutcome<R>(call: () => Promise<R>): Promise<AiOutcome<R>> {
  try {
    return { ok: true, data: await call() };
  } catch (error) {
    const info = describeAiError(error);
    if (info.retry) throw error;
    return { ok: false, code: info.code, message: info.message };
  }
}

export type AiApi = {
  photo: (image: Blob) => Promise<AiFoodsResult>;
  label: (image: Blob) => Promise<AiLabelResult>;
  text: (text: string) => Promise<AiFoodsResult>;
};

const defaultApi: AiApi = {
  photo: (image) => analyzeFoodPhoto(image),
  label: (image) => analyzeLabelPhoto(image),
  text: (text) => analyzeFoodText(text),
};

/** Registers the photo/label/text handlers; returns a function that unregisters them. */
export function registerAiHandlers(processor: AiQueueProcessor, api: AiApi = defaultApi) {
  const off = [
    processor.register<PhotoPayload, FoodsOutcome>('photo', (item) =>
      toOutcome(() => api.photo(item.payload.image)),
    ),
    processor.register<LabelPayload, LabelOutcome>('label', (item) =>
      toOutcome(() => api.label(item.payload.image)),
    ),
    processor.register<TextPayload, FoodsOutcome>('text', (item) =>
      toOutcome(() => api.text(item.payload.text)),
    ),
  ];
  return () => off.forEach((fn) => fn());
}

/** Queues an AI request and starts processing (no-op while offline); returns the item id. */
export async function enqueueAiRequest(
  session: { db: SumlifeDb; ai: AiQueueProcessor },
  kind: AiQueueKind,
  payload: PhotoPayload | LabelPayload | TextPayload,
  context: AiRequestContext,
): Promise<string> {
  const id = await enqueueAi(session.db, kind, payload, { context });
  void session.ai.process();
  return id;
}

/** The failure of a finished item, if any. */
export function itemFailure(item: AiQueueItem): AiFailure | null {
  const result = item.result as AiOutcome<unknown> | undefined;
  return item.status === 'done' && result && !result.ok ? result : null;
}

/** True when a finished item holds a usable result (the "Analyse fertig" badge counts these). */
export function isReady(item: AiQueueItem): boolean {
  const result = item.result as AiOutcome<unknown> | undefined;
  return item.status === 'done' && !!result && result.ok;
}

/** Context stored with the item (date and time of the request), if valid. */
export function itemContext(item: AiQueueItem): Partial<AiRequestContext> {
  const ctx = item.context ?? {};
  return {
    date: typeof ctx.date === 'string' ? ctx.date : undefined,
    time:
      typeof ctx.time === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(ctx.time)
        ? ctx.time
        : undefined,
    input: ctx.input === 'voice' ? 'voice' : undefined,
  };
}
