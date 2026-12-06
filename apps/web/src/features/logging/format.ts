import type { Unit } from '@sumlife/shared';
import { formatNumber, t } from '../../i18n';

/** "150 g", "2 Stück", "1,5 Portion" */
export function formatAmount(quantity: number, unit: Unit): string {
  return `${formatNumber(quantity, { maximumFractionDigits: 2 })} ${t(`common.units.${unit}`)}`;
}

/** "1.234 kcal" (rounded) */
export function formatKcal(kcal: number): string {
  return t('today.entryKcal', { kcal: Math.round(kcal) });
}
