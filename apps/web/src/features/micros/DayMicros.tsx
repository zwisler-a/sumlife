import type { NutrientSet } from '@sumlife/shared';
import { Card } from '../../components/ui';
import { t } from '../../i18n';
import { MicroTable } from './MicroTable';

/** Collapsible "Details" on the Heute view: micronutrients of the day (NUT-6). */
export function DayMicros({ totals, fibreTarget }: { totals: NutrientSet; fibreTarget?: number }) {
  return (
    <Card as="div" data-testid="day-micros">
      <details>
        <summary className="flex min-h-tap cursor-pointer items-center justify-between gap-2">
          <span className="min-w-0 text-lg font-semibold">{t('micros.dayTitle')}</span>
          <span className="min-w-0 text-right text-sm text-muted">{t('micros.dayToggle')}</span>
        </summary>
        <div className="mt-3">
          <MicroTable totals={totals} fibreTarget={fibreTarget} />
        </div>
      </details>
    </Card>
  );
}
