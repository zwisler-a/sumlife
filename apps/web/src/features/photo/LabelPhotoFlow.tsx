// "Etikett fotografieren" for unknown barcodes (T11, DB-3): label photo → /ai/label (queued) →
// the T08 custom food form prefilled with the label values and the barcode → quantity screen.
// Registered as the preferred unknown-barcode flow of the add sheet (T07 extension point).
import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import type { CustomFoodDraft } from '@sumlife/shared';
import { Button, Card, Spinner, useToast } from '../../components/ui';
import { removeAiItem, useDataSession } from '../../data';
import { t } from '../../i18n';
import { CustomFoodForm, customFoodFormLocation, saveCustomFood } from '../foods';
import { registerUnknownBarcodeFlow, type UnknownBarcodeFlowProps } from '../logging/extensions';
import { AiStatusCard, useAiItem } from './AiQueueViews';
import { prepareImage } from './prepareImage';
import { enqueueAiRequest, isReady, type LabelOutcome } from './queue';

type State =
  | { step: 'start'; error?: string }
  | { step: 'waiting'; id: string }
  | { step: 'form'; prefill: CustomFoodDraft; fromLabel: boolean };

function WaitForLabel({
  id,
  barcode,
  onResult,
  onDiscard,
}: {
  id: string;
  barcode: string;
  onResult: (state: State) => void;
  onDiscard: () => void;
}) {
  const item = useAiItem(id);
  const session = useDataSession();
  const ready = item ? isReady(item) : false;
  useEffect(() => {
    if (!ready || !item) return;
    const outcome = item.result as Extract<LabelOutcome, { ok: true }>;
    const { prefill } = customFoodFormLocation({ label: outcome.data, barcode }).state;
    // hand over to the form, the queue item is no longer needed
    if (session) void removeAiItem(session.db, id);
    onResult({ step: 'form', prefill: prefill!, fromLabel: true });
  }, [ready, item, barcode, session, id, onResult]);
  if (item === undefined || ready) return <Spinner />;
  if (item === null) return null;
  return <AiStatusCard item={item} onDiscard={onDiscard} />;
}

export function LabelPhotoFlow({ barcode, onCreated, onCancel }: UnknownBarcodeFlowProps) {
  const session = useDataSession();
  const toast = useToast();
  const inputRef = useRef<HTMLInputElement>(null);
  const [state, setState] = useState<State>({ step: 'start' });
  const [preparing, setPreparing] = useState(false);
  if (!session) return null;

  const manual = () =>
    setState({
      step: 'form',
      prefill: customFoodFormLocation({ barcode }).state.prefill!,
      fromLabel: false,
    });

  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setPreparing(true);
    try {
      const image = await prepareImage(file);
      const id = await enqueueAiRequest(
        session,
        'label',
        { image, barcode },
        { date: '', meal: '' },
      );
      setState({ step: 'waiting', id });
    } catch {
      setState({ step: 'start', error: t('aiLogging.photo.errorImage') });
    } finally {
      setPreparing(false);
    }
  };

  if (state.step === 'form') {
    return (
      <CustomFoodForm
        initial={state.prefill}
        fromLabel={state.fromLabel}
        onCancel={onCancel}
        onSubmit={async (draft) => {
          const food = await saveCustomFood(session.repo, draft);
          toast.show({ message: t('foods.saved'), variant: 'success' });
          onCreated(food);
        }}
      />
    );
  }

  if (state.step === 'waiting') {
    return (
      <div className="flex flex-col gap-3" data-testid="label-flow">
        <h3 className="text-base font-semibold">{t('aiLogging.label.analysing')}</h3>
        <WaitForLabel
          id={state.id}
          barcode={barcode}
          onResult={setState}
          onDiscard={() => {
            void removeAiItem(session.db, state.id);
            setState({ step: 'start' });
          }}
        />
        <Button variant="secondary" className="self-start" onClick={manual}>
          {t('aiLogging.label.manual')}
        </Button>
      </div>
    );
  }

  return (
    <Card className="flex flex-col gap-3" data-testid="label-flow">
      <h3 className="text-base font-semibold">{t('aiLogging.label.title')}</h3>
      <p className="text-sm text-muted">{t('aiLogging.label.intro')}</p>
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="sr-only"
        tabIndex={-1}
        aria-label={t('aiLogging.photo.labelInput')}
        onChange={(e) => void onFile(e)}
      />
      {state.error && (
        <p role="alert" className="text-sm text-danger">
          {state.error}
        </p>
      )}
      {preparing && (
        <p role="status" className="flex items-center gap-2 text-sm text-muted">
          <Spinner size="sm" /> {t('aiLogging.photo.preparing')}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => inputRef.current?.click()} disabled={preparing}>
          {t('aiLogging.photo.label')}
        </Button>
        <Button variant="secondary" onClick={manual} disabled={preparing}>
          {t('aiLogging.label.manual')}
        </Button>
        <Button variant="ghost" onClick={onCancel}>
          {t('aiLogging.label.back')}
        </Button>
      </div>
    </Card>
  );
}

registerUnknownBarcodeFlow({
  kind: 'label-photo',
  render: (props) => <LabelPhotoFlow {...props} />,
});
