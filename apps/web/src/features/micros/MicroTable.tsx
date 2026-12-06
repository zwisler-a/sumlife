import { mainMicros, microRows, type MainMicroRow, type NutrientSet } from '@sumlife/shared';
import { cn } from '../../components/ui';
import { de, formatNumber, t } from '../../i18n';

const fmt1 = (v: number) => formatNumber(v, { maximumFractionDigits: 1 });

function statusText(row: MainMicroRow): string {
  if (row.ok) return t('micros.ok');
  return row.kind === 'min' ? t('micros.under') : t('micros.over');
}

function microName(name: string): string {
  const names = de.micros.names as Record<string, string>;
  return names[name] ?? name.replace(/_/g, ' ');
}

/**
 * Fibre, sugar, saturates and salt against their reference values, plus vitamins/minerals when
 * the logged foods have them (NUT-6).
 */
export function MicroTable({
  totals,
  fibreTarget,
  testId,
}: {
  totals: NutrientSet;
  fibreTarget?: number;
  testId?: string;
}) {
  const rows = mainMicros(totals, fibreTarget);
  const extras = microRows(totals.micros);
  return (
    <div className="flex flex-col gap-4" data-testid={testId}>
      <ul className="flex flex-col gap-3">
        {rows.map((row) => (
          <li key={row.key} data-testid={`micro-${row.key}`}>
            <div className="flex justify-between gap-2 text-sm">
              <span className="font-medium">{t(`micros.main.${row.key}`)}</span>
              <span className="text-muted">
                {t('micros.value', { value: fmt1(row.value) })} ·{' '}
                {t(row.kind === 'min' ? 'micros.min' : 'micros.max', {
                  value: fmt1(row.reference),
                })}
                <span className="sr-only"> ({statusText(row)})</span>
              </span>
            </div>
            <div className="mt-1 h-2 overflow-hidden rounded-full bg-surface-2" aria-hidden="true">
              <div
                className={cn('h-full rounded-full', row.ok ? 'bg-primary' : 'bg-danger')}
                style={{ width: `${Math.min(100, row.ratio * 100)}%` }}
              />
            </div>
          </li>
        ))}
      </ul>
      <section aria-label={t('micros.vitaminsTitle')} className="flex flex-col gap-1">
        <h3 className="text-sm font-semibold">{t('micros.vitaminsTitle')}</h3>
        {extras.length === 0 ? (
          <p className="text-sm text-muted">{t('micros.vitaminsEmpty')}</p>
        ) : (
          <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm" data-testid="micro-vitamins">
            {extras.map((row) => (
              <div key={row.key} className="flex justify-between gap-2">
                <dt className="text-muted">{microName(row.name)}</dt>
                <dd className="tabular-nums">
                  {t('micros.valueUnit', {
                    value: formatNumber(row.value, {
                      maximumFractionDigits: row.value < 10 ? 1 : 0,
                    }),
                    unit: row.unit,
                  })}
                </dd>
              </div>
            ))}
          </dl>
        )}
      </section>
    </div>
  );
}
