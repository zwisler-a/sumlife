import { newRecordId } from '@sumlife/shared';
import type { AiQueueItem, AiQueueKind, SumlifeDb } from './db';
import { RemoteError, toRemoteError } from './remote';

/**
 * Offline AI request queue (spec: "Offline: photo queued, analysed on reconnect").
 *
 * T03 provides the table, `enqueueAi()` and this processor skeleton; T11 registers the real
 * handlers (calling `/api/sumlife/ai/*`) with `processor.register(kind, handler)` and shows
 * results from `ai_queue` via `useLiveQuery`.
 */
export type AiHandler<P = unknown, R = unknown> = (item: AiQueueItem<P, R>) => Promise<R>;

export const AI_MAX_ATTEMPTS = 5;
const BASE_BACKOFF_MS = 5_000;

/** Adds a request to the queue. Returns the queue item id. */
export async function enqueueAi<P>(
  db: SumlifeDb,
  kind: AiQueueKind,
  payload: P,
  options: { context?: Record<string, unknown>; now?: number } = {},
): Promise<string> {
  const now = options.now ?? Date.now();
  const item: AiQueueItem<P> = {
    id: newRecordId(),
    kind,
    payload,
    status: 'pending',
    attempts: 0,
    created_at: now,
    updated_at: now,
    next_attempt_at: now,
    context: options.context,
  };
  await db.ai_queue.add(item as AiQueueItem);
  return item.id;
}

/** Removes a queue item (e.g. after the user confirmed or discarded the result). */
export async function removeAiItem(db: SumlifeDb, id: string): Promise<void> {
  await db.ai_queue.delete(id);
}

/** Puts an item that ended in `error` back into the queue. */
export async function retryAiItem(db: SumlifeDb, id: string, now = Date.now()): Promise<void> {
  await db.ai_queue.update(id, {
    status: 'pending',
    attempts: 0,
    next_attempt_at: now,
    updated_at: now,
    error: undefined,
  });
}

export type AiQueueProcessorOptions = {
  isOnline?: () => boolean;
  now?: () => number;
  maxAttempts?: number;
};

/**
 * Processes pending queue items one at a time, oldest first, while online. Network failures do
 * not count as attempts; other failures back off exponentially and end in `error` after
 * `maxAttempts`. Items whose kind has no registered handler stay pending.
 */
export class AiQueueProcessor {
  private handlers = new Map<AiQueueKind, AiHandler>();
  private running: Promise<void> | null = null;
  private again = false;
  private stopped = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private readonly isOnline: () => boolean;
  private readonly now: () => number;
  private readonly maxAttempts: number;

  constructor(
    private readonly db: SumlifeDb,
    options: AiQueueProcessorOptions = {},
  ) {
    this.isOnline =
      options.isOnline ?? (() => (typeof navigator === 'undefined' ? true : navigator.onLine));
    this.now = options.now ?? Date.now;
    this.maxAttempts = options.maxAttempts ?? AI_MAX_ATTEMPTS;
  }

  register<P, R>(kind: AiQueueKind, handler: AiHandler<P, R>): () => void {
    this.handlers.set(kind, handler as AiHandler);
    void this.process();
    return () => {
      if (this.handlers.get(kind) === (handler as AiHandler)) this.handlers.delete(kind);
    };
  }

  stop(): void {
    this.stopped = true;
    clearTimeout(this.timer);
  }

  /** Processes the queue now (no-op while offline). Resolves when the queue is idle. */
  process(): Promise<void> {
    if (this.stopped) return Promise.resolve();
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = (async () => {
      try {
        do {
          this.again = false;
          await this.drain();
        } while (this.again && !this.stopped);
      } finally {
        // cleared in the same tick as the loop check, so a concurrent call is never lost
        this.running = null;
      }
    })();
    return this.running;
  }

  private async drain(): Promise<void> {
    // Items left in "processing" by a closed tab are picked up again.
    for (;;) {
      if (this.stopped || !this.isOnline()) return;
      const now = this.now();
      const candidates = await this.db.ai_queue
        .where('status')
        .anyOf('pending', 'processing')
        .sortBy('created_at');
      const item = candidates.find((c) => this.handlers.has(c.kind) && c.next_attempt_at <= now);
      if (!item) {
        this.scheduleNext(candidates.filter((c) => this.handlers.has(c.kind)));
        return;
      }
      await this.runItem(item);
    }
  }

  private scheduleNext(waiting: AiQueueItem[]): void {
    clearTimeout(this.timer);
    if (waiting.length === 0 || this.stopped) return;
    const next = Math.min(...waiting.map((w) => w.next_attempt_at));
    this.timer = setTimeout(() => void this.process(), Math.max(0, next - this.now()));
  }

  private async runItem(item: AiQueueItem): Promise<void> {
    const handler = this.handlers.get(item.kind)!;
    await this.db.ai_queue.update(item.id, { status: 'processing', updated_at: this.now() });
    try {
      const result = await handler(item);
      await this.db.ai_queue.update(item.id, {
        status: 'done',
        result,
        error: undefined,
        updated_at: this.now(),
      });
    } catch (error) {
      const err = error instanceof RemoteError ? error : toRemoteError(error);
      const now = this.now();
      if (err.kind === 'network') {
        // stays pending; retried when back online
        await this.db.ai_queue.update(item.id, {
          status: 'pending',
          updated_at: now,
          next_attempt_at: now + BASE_BACKOFF_MS,
        });
        return;
      }
      const attempts = item.attempts + 1;
      const failed = attempts >= this.maxAttempts;
      await this.db.ai_queue.update(item.id, {
        status: failed ? 'error' : 'pending',
        attempts,
        error: err.message,
        updated_at: now,
        next_attempt_at: now + BASE_BACKOFF_MS * 2 ** (attempts - 1),
      });
    }
  }
}
