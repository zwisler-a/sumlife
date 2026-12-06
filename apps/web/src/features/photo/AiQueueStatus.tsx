// App-wide parts of the AI queue (mounted in the header): registers the request handlers for the
// signed-in session, processes the queue when the browser comes back online, and shows the
// "Analyse fertig" badge that opens the finished result in the add sheet.
import { useEffect } from 'react';
import { useAddSheet } from '../../app/AddSheetContext';
import { cn } from '../../components/ui';
import { useAiQueue, useDataSession } from '../../data';
import { t } from '../../i18n';
import { isReady, itemContext, registerAiHandlers, type AiApi } from './queue';

/** Registers the AI handlers and re-runs the queue on reconnect. Renders nothing. */
export function useAiQueueRunner(api?: AiApi): void {
  const session = useDataSession();
  useEffect(() => {
    if (!session) return;
    const unregister = registerAiHandlers(session.ai, api);
    const onOnline = () => void session.ai.process();
    window.addEventListener('online', onOnline);
    return () => {
      unregister();
      window.removeEventListener('online', onOnline);
    };
  }, [session, api]);
}

/** Header badge shown while finished analyses wait for review (hidden while the sheet is open). */
export function AiDoneBadge() {
  useAiQueueRunner();
  const { isOpen, open } = useAddSheet();
  const ready = useAiQueue().filter(isReady);
  if (ready.length === 0 || isOpen) return null;
  const first = ready[0]!;
  const ctx = itemContext(first);
  const label =
    ready.length === 1
      ? t('aiLogging.badge.one')
      : t('aiLogging.badge.many', { count: ready.length });
  return (
    <button
      type="button"
      data-testid="ai-done-badge"
      aria-label={`${label}: ${t('aiLogging.badge.open')}`}
      onClick={() =>
        open({
          tab: first.kind === 'text' ? 'text' : 'photo',
          date: ctx.date || undefined,
          aiItemId: first.id,
        })
      }
      className={cn(
        'min-h-tap rounded-full bg-primary px-3 text-sm font-medium text-primary-fg',
        'focus-visible:outline-2',
      )}
    >
      <span aria-hidden="true" className="mr-1 inline-block size-2 rounded-full bg-primary-fg" />
      {label}
    </button>
  );
}
