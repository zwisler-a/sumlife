import { useEffect, useRef, useState } from 'react';
import type { FoodRecord } from '@sumlife/shared';
import { ClientResponseError } from 'pocketbase';
import { Button, Card, Spinner } from '../../components/ui';
import { lookupBarcode } from '../../api/sumlife';
import { useDataSession } from '../../data';
import { t } from '../../i18n';
import { BarcodeScanner } from '../barcode';
import { unknownBarcodeFlow } from './extensions';
import './customFoodFlow';

type State =
  | { step: 'scan' }
  | { step: 'lookup'; code: string }
  | { step: 'unknown'; code: string }
  | { step: 'flow'; code: string }
  | { step: 'error'; code: string; message: string };

export type BarcodePanelProps = {
  onFound: (food: FoodRecord, code: string) => void;
  onQuickAdd: () => void;
};

function lookupError(err: unknown): string {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return t('logging.barcode.offline');
  }
  if (err instanceof ClientResponseError && err.status === 0) return t('logging.barcode.offline');
  return t('logging.barcode.error');
}

/** Shows the scanned code (kept visible on every step after the scan). */
export function BarcodeCode({ code }: { code: string }) {
  return (
    <p className="text-sm text-muted">
      {t('logging.barcode.code')}:{' '}
      <output data-testid="barcode-result" className="font-mono tracking-wider text-fg">
        {code}
      </output>
    </p>
  );
}

/**
 * "Barcode" tab: scanner (T06) → local foods → `/off/barcode` lookup (T04) → quantity screen.
 * Unknown products offer "Etikett fotografieren": the T11 photo flow when registered, else the
 * T08 custom food form (customFoodFlow.tsx).
 */
export function BarcodePanel({ onFound, onQuickAdd }: BarcodePanelProps) {
  const session = useDataSession();
  const [state, setState] = useState<State>({ step: 'scan' });
  const controllerRef = useRef<AbortController | null>(null);
  useEffect(() => () => controllerRef.current?.abort(), []);

  /** Local foods first (offline), then the server; started from event handlers only. */
  const lookup = async (code: string) => {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    const signal = controller.signal;
    setState({ step: 'lookup', code });
    const local = session
      ? (await session.repo('foods').byIndex('barcode', code)).sort(
          (a, b) => Number(b.owner !== '') - Number(a.owner !== ''),
        )[0]
      : undefined;
    if (signal.aborted) return;
    if (local) {
      onFound(local, code);
      return;
    }
    try {
      const food = await lookupBarcode(code, signal);
      if (signal.aborted) return;
      if (food) onFound(food, code);
      else setState({ step: 'unknown', code });
    } catch (err) {
      if (signal.aborted || (err instanceof ClientResponseError && err.isAbort)) return;
      setState({ step: 'error', code, message: lookupError(err) });
    }
  };

  const code = state.step === 'scan' ? null : state.code;

  if (state.step === 'scan' || code === null) {
    return <BarcodeScanner onDetected={(r) => void lookup(r.code)} />;
  }

  const rescan = (
    <Button variant="secondary" onClick={() => setState({ step: 'scan' })}>
      {t('logging.barcode.rescan')}
    </Button>
  );

  if (state.step === 'lookup') {
    return (
      <Card className="flex flex-col gap-3">
        <BarcodeCode code={code} />
        <p className="flex items-center gap-2" role="status">
          <Spinner size="sm" /> {t('logging.barcode.lookingUp')}
        </p>
      </Card>
    );
  }

  if (state.step === 'error') {
    return (
      <Card className="flex flex-col gap-3">
        <BarcodeCode code={code} />
        <h3 className="text-base font-semibold">{t('logging.barcode.errorTitle')}</h3>
        <p role="alert" className="text-sm text-muted">
          {state.message}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => void lookup(code)}>{t('logging.barcode.retry')}</Button>
          <Button variant="secondary" onClick={onQuickAdd}>
            {t('logging.quickAddOpen')}
          </Button>
          {rescan}
        </div>
      </Card>
    );
  }

  const flow = unknownBarcodeFlow();
  if (state.step === 'flow' && flow) {
    return (
      <div className="flex flex-col gap-3">
        <BarcodeCode code={code} />
        {flow.render({
          barcode: code,
          onCreated: (food) => onFound(food, code),
          onCancel: () => setState({ step: 'unknown', code }),
        })}
      </div>
    );
  }

  return (
    <Card className="flex flex-col gap-3">
      <BarcodeCode code={code} />
      <h3 className="text-base font-semibold">{t('logging.barcode.unknownTitle')}</h3>
      <p className="text-sm text-muted">{t('logging.barcode.unknownText')}</p>
      <div className="flex flex-col gap-1">
        <Button
          disabled={!flow}
          aria-describedby={flow ? undefined : 'barcode-photo-hint'}
          onClick={() => setState({ step: 'flow', code })}
          className="self-start"
        >
          {t('logging.barcode.photographLabel')}
        </Button>
        {!flow && (
          <p id="barcode-photo-hint" className="text-sm text-muted">
            {t('logging.barcode.photographHint')}
          </p>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" onClick={onQuickAdd}>
          {t('logging.quickAddOpen')}
        </Button>
        {rescan}
      </div>
    </Card>
  );
}
