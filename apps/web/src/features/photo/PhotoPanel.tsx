import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { useLocation, useNavigate } from 'react-router';
import type { LogEntryRecord } from '@sumlife/shared';
import { Button, Spinner } from '../../components/ui';
import { removeAiItem, useDataSession, type AiQueueKind } from '../../data';
import { t } from '../../i18n';
import { customFoodFormLocation } from '../foods';
import { AiItemView, AiQueueList } from './AiQueueViews';
import { prepareImage } from './prepareImage';
import { enqueueAiRequest } from './queue';

export type AiPanelProps = {
  date: string;
  /** Local time "HH:MM" chosen in the add sheet; the review logs at this time by default. */
  time: string;
  /** Queue item to show right away (opened from the "Analyse fertig" badge). */
  initialItemId?: string;
  onLogged: (saved: LogEntryRecord[]) => void;
  /** Closes the add sheet. */
  onClose: () => void;
  /**
   * Told whether a queued request (status card or review) is shown instead of the input step.
   * The add sheet hides its own time field then: the review has the request's time field
   * (ADR-0070).
   */
  onDetailChange?: (open: boolean) => void;
};

/** Reports `open` to `onDetailChange` and resets it when the panel unmounts (tab switch). */
export function useReportDetail(open: boolean, onDetailChange?: (open: boolean) => void) {
  useEffect(() => {
    onDetailChange?.(open);
    return () => onDetailChange?.(false);
  }, [open, onDetailChange]);
}

/**
 * "Foto" tab (LOG-9): take or pick a photo of the food → downscale → queued analysis → review list.
 * Also reads nutrition labels into the custom food form (DB-3).
 */
export function PhotoPanel({
  date,
  time,
  initialItemId,
  onLogged,
  onClose,
  onDetailChange,
}: AiPanelProps) {
  const session = useDataSession();
  const navigate = useNavigate();
  const location = useLocation();
  const [activeId, setActiveId] = useState<string | null>(initialItemId ?? null);
  const [preparing, setPreparing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const takeRef = useRef<HTMLInputElement>(null);
  const pickRef = useRef<HTMLInputElement>(null);
  const labelRef = useRef<HTMLInputElement>(null);
  useReportDetail(activeId !== null, onDetailChange);

  const onFile = async (
    kind: Extract<AiQueueKind, 'photo' | 'label'>,
    e: ChangeEvent<HTMLInputElement>,
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !session) return;
    setError(null);
    setPreparing(true);
    try {
      const image = await prepareImage(file, kind);
      const id = await enqueueAiRequest(session, kind, { image }, { date, time });
      setActiveId(id);
    } catch {
      setError(t('aiLogging.photo.errorImage'));
    } finally {
      setPreparing(false);
    }
  };

  if (activeId) {
    return (
      <AiItemView
        id={activeId}
        fallbackTime={time}
        onLogged={onLogged}
        onClose={() => setActiveId(null)}
        onLater={onClose}
        onLabel={(label, barcode, item) => {
          const target = customFoodFormLocation({
            label,
            barcode,
            returnTo: `${location.pathname}${location.search}`,
          });
          void (session ? removeAiItem(session.db, item.id) : Promise.resolve()).then(() => {
            onClose();
            void navigate(target.pathname, { state: target.state });
          });
        }}
      />
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-muted">{t('aiLogging.photo.intro')}</p>
      <input
        ref={takeRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="sr-only"
        tabIndex={-1}
        aria-label={t('aiLogging.photo.takeInput')}
        onChange={(e) => void onFile('photo', e)}
      />
      <input
        ref={pickRef}
        type="file"
        accept="image/*"
        className="sr-only"
        tabIndex={-1}
        aria-label={t('aiLogging.photo.pickInput')}
        onChange={(e) => void onFile('photo', e)}
      />
      <input
        ref={labelRef}
        type="file"
        accept="image/*"
        className="sr-only"
        tabIndex={-1}
        aria-label={t('aiLogging.photo.labelInput')}
        onChange={(e) => void onFile('label', e)}
      />
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => takeRef.current?.click()} disabled={preparing}>
          {t('aiLogging.photo.take')}
        </Button>
        <Button variant="secondary" onClick={() => pickRef.current?.click()} disabled={preparing}>
          {t('aiLogging.photo.pick')}
        </Button>
      </div>
      {preparing && (
        <p role="status" className="flex items-center gap-2 text-sm text-muted">
          <Spinner size="sm" /> {t('aiLogging.photo.preparing')}
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <div className="flex flex-col gap-1 border-t border-border pt-4">
        <Button
          variant="secondary"
          className="self-start"
          onClick={() => labelRef.current?.click()}
          disabled={preparing}
        >
          {t('aiLogging.photo.label')}
        </Button>
        <p className="text-sm text-muted">{t('aiLogging.photo.labelHint')}</p>
      </div>
      <AiQueueList kinds={['photo', 'label']} onOpen={(item) => setActiveId(item.id)} />
    </div>
  );
}
