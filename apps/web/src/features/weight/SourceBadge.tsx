import type { WeightEntryRecord } from '@sumlife/shared';
import { t } from '../../i18n';

/** "manuell" / "Health Connect" / "CSV" badge. */
export function SourceBadge({ source }: { source: WeightEntryRecord['source'] }) {
  const label = t(`weight.source.${source}`);
  return (
    <span
      className="rounded-full border border-border bg-surface-2 px-2 py-0.5 text-xs text-muted"
      title={t('weight.sourceLabel', { source: label })}
      data-testid="weight-source"
    >
      {label}
    </span>
  );
}
