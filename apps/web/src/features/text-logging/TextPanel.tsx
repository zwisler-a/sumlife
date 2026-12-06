import { useId, useState, type FormEvent } from 'react';
import { aiTextRequestSchema } from '@sumlife/shared';
import { Button, cn } from '../../components/ui';
import { useDataSession } from '../../data';
import { t } from '../../i18n';
import { AiItemView, AiQueueList } from '../photo/AiQueueViews';
import { useReportDetail, type AiPanelProps } from '../photo/PhotoPanel';
import { enqueueAiRequest } from '../photo/queue';
import { VoiceButton, appendTranscript } from '../voice';

export const MAX_TEXT_LENGTH = 2000;

/**
 * "Text" tab (LOG-10): free text → /ai/text (queued like photos) → the same review list.
 * T16 (LOG-12): a microphone button (only where the Web Speech API exists) fills the text;
 * entries from dictated text are logged with input method "voice".
 */
export function TextPanel({
  date,
  meal,
  initialItemId,
  onLogged,
  onClose,
  onDetailChange,
}: AiPanelProps) {
  const session = useDataSession();
  const id = useId();
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [activeId, setActiveId] = useState<string | null>(initialItemId ?? null);
  const [busy, setBusy] = useState(false);
  const [dictated, setDictated] = useState(false);
  useReportDetail(activeId !== null, onDetailChange);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const parsed = aiTextRequestSchema.safeParse({ text });
    if (!parsed.success) {
      setError(
        text.trim() === ''
          ? t('aiLogging.text.empty')
          : t('aiLogging.text.tooLong', { max: MAX_TEXT_LENGTH }),
      );
      return;
    }
    if (!session) return;
    setError(null);
    setBusy(true);
    try {
      const itemId = await enqueueAiRequest(session, 'text', parsed.data, {
        date,
        meal,
        ...(dictated ? { input: 'voice' as const } : {}),
      });
      setActiveId(itemId);
      setText('');
      setDictated(false);
    } finally {
      setBusy(false);
    }
  };

  if (activeId) {
    return (
      <AiItemView
        id={activeId}
        fallbackMeal={meal}
        onLogged={onLogged}
        onClose={() => setActiveId(null)}
        onLater={onClose}
      />
    );
  }

  const inputId = `${id}-text`;
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  return (
    <div className="flex flex-col gap-4">
      <form className="flex flex-col gap-2" onSubmit={(e) => void submit(e)} noValidate>
        <label htmlFor={inputId} className="text-sm font-medium">
          {t('aiLogging.text.label')}
        </label>
        <textarea
          id={inputId}
          value={text}
          rows={3}
          maxLength={MAX_TEXT_LENGTH}
          placeholder={t('aiLogging.text.placeholder')}
          aria-describedby={error ? `${hintId} ${errorId}` : hintId}
          aria-invalid={error ? true : undefined}
          onChange={(e) => {
            setText(e.target.value);
            if (e.target.value.trim() === '') setDictated(false);
          }}
          className={cn(
            'min-h-24 w-full rounded-xl border border-border bg-surface px-3 py-2 text-base text-fg',
            'focus-visible:outline-2 focus-visible:outline-focus',
            error && 'border-danger',
          )}
        />
        <p id={hintId} className="text-sm text-muted">
          {t('aiLogging.text.hint')}
        </p>
        {error && (
          <p id={errorId} role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
        <VoiceButton
          disabled={busy}
          onTranscript={(spoken) => {
            setText((current) => appendTranscript(current, spoken).slice(0, MAX_TEXT_LENGTH));
            setDictated(true);
            setError(null);
          }}
        />
        <Button type="submit" loading={busy} className="self-start">
          {t('aiLogging.text.submit')}
        </Button>
      </form>
      <AiQueueList kinds={['text']} onOpen={(item) => setActiveId(item.id)} />
    </div>
  );
}
