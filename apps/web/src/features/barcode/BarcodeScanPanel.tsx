import { useState } from 'react';
import { t } from '../../i18n';
import { Button, Card } from '../../components/ui';
import { BarcodeScanner, type BarcodeScanResult } from './BarcodeScanner';

/**
 * Barcode tab of the add sheet until T07 connects the product lookup: scans (or takes a typed
 * number) and shows the recognised code.
 */
export function BarcodeScanPanel() {
  const [result, setResult] = useState<BarcodeScanResult | null>(null);

  if (!result) return <BarcodeScanner onDetected={setResult} />;

  return (
    <Card className="flex flex-col gap-3">
      <h3 className="text-base font-semibold">{t('barcode.resultTitle')}</h3>
      <output data-testid="barcode-result" className="font-mono text-2xl tracking-wider">
        {result.code}
      </output>
      <p className="text-sm text-muted">{t('barcode.resultLookupHint')}</p>
      <Button variant="secondary" onClick={() => setResult(null)} className="self-start">
        {t('barcode.rescan')}
      </Button>
    </Card>
  );
}
