import { useEffect, useRef } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  reviewItemsFromResult,
  timeOfDay,
  toLocalDate,
  type AiLabelResult,
  type LogEntryRecord,
} from '@sumlife/shared';
import { Button, Card, Spinner } from '../../components/ui';
import {
  removeAiItem,
  retryAiItem,
  useAiQueue,
  useDataSession,
  useSyncStatus,
  type AiQueueItem,
  type AiQueueKind,
} from '../../data';
import { t } from '../../i18n';
import { AiReview } from './AiReview';
import {
  isReady,
  itemContext,
  itemFailure,
  type LabelOutcome,
  type LabelPayload,
  type FoodsOutcome,
} from './queue';

const dateTimeFormat = new Intl.DateTimeFormat('de-DE', {
  day: '2-digit',
  month: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
});

function formatDateTimeDe(ms: number): string {
  return dateTimeFormat.format(new Date(ms));
}

/** Live queue item by id (undefined while loading, null when gone). */
export function useAiItem(id: string | null): AiQueueItem | null | undefined {
  const session = useDataSession();
  return useLiveQuery(
    async () => (session && id ? ((await session.db.ai_queue.get(id)) ?? null) : null),
    [session, id],
  );
}

function useOnline(): boolean {
  return useSyncStatus().online;
}

function statusText(item: AiQueueItem, online: boolean): string {
  if (isReady(item)) return t('aiLogging.status.done');
  if (item.status === 'error' || itemFailure(item)) return t('aiLogging.status.error');
  if (!online) return t('aiLogging.status.offline');
  if (item.status === 'processing') return t('aiLogging.status.processing');
  return t('aiLogging.status.pending');
}

/** Status card for a request that is not ready yet (waiting, analysing, failed). */
export function AiStatusCard({
  item,
  onDiscard,
  onLater,
}: {
  item: AiQueueItem;
  onDiscard: () => void;
  onLater?: () => void;
}) {
  const session = useDataSession();
  const online = useOnline();
  const failure = itemFailure(item);
  const failed = item.status === 'error' || failure !== null;
  const message = failure?.message ?? item.error;
  const waiting = !failed;
  return (
    <Card className="flex flex-col gap-3" data-testid="ai-status" data-status={item.status}>
      <div className="flex items-center gap-2" role="status" aria-live="polite">
        {waiting && online && <Spinner size="sm" />}
        <span className="font-medium">{statusText(item, online)}</span>
      </div>
      {waiting && online && (
        <p className="text-sm text-muted">{t('aiLogging.status.processingHint')}</p>
      )}
      {message && (
        <p role="alert" className="text-sm text-danger">
          {message}
        </p>
      )}
      {waiting && item.error && (
        <p className="text-sm text-muted">{t('aiLogging.status.retrying')}</p>
      )}
      {waiting && <p className="text-sm text-muted">{t('aiLogging.status.later')}</p>}
      <div className="flex flex-wrap gap-2">
        {failed && session && (
          <Button
            onClick={() => void retryAiItem(session.db, item.id).then(() => session.ai.process())}
          >
            {t('aiLogging.queue.retry')}
          </Button>
        )}
        {waiting && onLater && <Button onClick={onLater}>{t('common.done')}</Button>}
        <Button variant="secondary" onClick={onDiscard}>
          {t('aiLogging.queue.discard')}
        </Button>
      </div>
    </Card>
  );
}

export type AiItemViewProps = {
  id: string;
  /** Time shown in the review when the request did not store one (default: its creation). */
  fallbackTime?: string;
  onLogged: (saved: LogEntryRecord[]) => void;
  /** A label result is ready (photo tab: opens the custom food form). */
  onLabel?: (label: AiLabelResult, barcode: string | undefined, item: AiQueueItem) => void;
  /** The item was discarded or no longer exists. */
  onClose: () => void;
  /** "Fertig" while waiting: close the sheet, the badge reports the result. */
  onLater?: () => void;
};

/** One queued request: status while waiting, then the review (foods) or the label handler. */
export function AiItemView({
  id,
  fallbackTime,
  onLogged,
  onLabel,
  onClose,
  onLater,
}: AiItemViewProps) {
  const session = useDataSession();
  const item = useAiItem(id);
  const handledLabel = useRef(false);

  const discard = async () => {
    if (session) await removeAiItem(session.db, id);
    onClose();
  };

  const labelReady = item && item.kind === 'label' && isReady(item);
  useEffect(() => {
    if (!labelReady || handledLabel.current || !onLabel || !item) return;
    handledLabel.current = true;
    const outcome = item.result as LabelOutcome;
    if (outcome.ok) onLabel(outcome.data, (item.payload as LabelPayload).barcode, item);
  }, [labelReady, onLabel, item]);

  if (item === undefined) return <Spinner />;
  if (item === null) return null;

  if (!isReady(item)) {
    return <AiStatusCard item={item} onDiscard={() => void discard()} onLater={onLater} />;
  }
  if (item.kind === 'label') return <Spinner />;

  const outcome = item.result as Extract<FoodsOutcome, { ok: true }>;
  const ctx = itemContext(item);
  const time = ctx.time ?? fallbackTime ?? timeOfDay(item.created_at);
  const image = item.kind === 'photo' ? (item.payload as { image?: Blob }).image : undefined;
  return (
    <AiReview
      key={item.id}
      initialItems={reviewItemsFromResult(outcome.data, item.id)}
      notes={outcome.data.notes}
      image={image instanceof Blob ? image : undefined}
      date={ctx.date ?? toLocalDate()}
      time={time}
      inputMethod={item.kind === 'text' ? (ctx.input === 'voice' ? 'voice' : 'text') : 'photo'}
      onConfirmed={(saved) => {
        void (session ? removeAiItem(session.db, item.id) : Promise.resolve()).then(() =>
          onLogged(saved),
        );
      }}
      onDiscard={() => void discard()}
    />
  );
}

/** Queued/finished requests of the given kinds (Foto: photo + label, Text: text). */
export function AiQueueList({
  kinds,
  onOpen,
  exclude,
}: {
  kinds: readonly AiQueueKind[];
  onOpen: (item: AiQueueItem) => void;
  exclude?: string | null;
}) {
  const session = useDataSession();
  const online = useOnline();
  const items = useAiQueue().filter((i) => kinds.includes(i.kind) && i.id !== exclude);
  if (items.length === 0) return null;
  return (
    <section className="flex flex-col gap-2" aria-labelledby="ai-queue-title">
      <h3 id="ai-queue-title" className="text-base font-semibold">
        {t('aiLogging.queue.title')}
      </h3>
      <ul className="flex flex-col gap-2">
        {items.map((item) => {
          const kind = t(`aiLogging.kinds.${item.kind}`);
          const time = formatDateTimeDe(item.created_at);
          return (
            <li
              key={item.id}
              data-testid="ai-queue-item"
              className="flex flex-wrap items-center gap-2 rounded-xl border border-border p-2"
            >
              <span className="flex-1 text-sm">
                <span className="font-medium">
                  {kind} · {time}
                </span>
                <br />
                <span className="text-muted">{statusText(item, online)}</span>
              </span>
              {isReady(item) && (
                <Button
                  onClick={() => onOpen(item)}
                  aria-label={t('aiLogging.queue.viewItem', { kind, time })}
                >
                  {t('aiLogging.queue.view')}
                </Button>
              )}
              {!isReady(item) && (item.status === 'error' || itemFailure(item)) && session && (
                <Button
                  variant="secondary"
                  onClick={() =>
                    void retryAiItem(session.db, item.id).then(() => session.ai.process())
                  }
                >
                  {t('aiLogging.queue.retry')}
                </Button>
              )}
              {session && (
                <Button
                  variant="ghost"
                  aria-label={t('aiLogging.queue.discardItem', { kind, time })}
                  onClick={() => void removeAiItem(session.db, item.id)}
                >
                  {t('aiLogging.queue.discard')}
                </Button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
