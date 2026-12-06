import type { NutrientSet } from '@sumlife/shared';
import { formatNumber, t } from '../../i18n';
import { useNumbersVisible } from '../numbers/useNumbersVisible';

/** Compact kcal + macro overview (rounded for display only). */
export function NutrientSummary({
  title,
  nutrients,
  testId,
}: {
  title: string;
  nutrients: NutrientSet;
  testId?: string;
}) {
  // "Keine Zahlen" mode (T12): no kcal/macro overview at all
  const numbers = useNumbersVisible();
  if (!numbers) return null;
  const g = (v: number) => `${formatNumber(v, { maximumFractionDigits: 1 })} g`;
  const rows = [
    [t('recipes.macros.kcal'), `${formatNumber(Math.round(nutrients.kcal))} kcal`],
    [t('recipes.macros.protein'), g(nutrients.protein_g)],
    [t('recipes.macros.carbs'), g(nutrients.carbs_g)],
    [t('recipes.macros.fat'), g(nutrients.fat_g)],
  ] as const;
  return (
    <section aria-label={title} data-testid={testId} className="rounded-xl bg-surface-2 p-3">
      <h3 className="mb-2 text-sm font-semibold">{title}</h3>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-4">
        {rows.map(([label, value]) => (
          <div key={label} className="flex flex-col">
            <dt className="text-muted">{label}</dt>
            <dd className="font-medium tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
