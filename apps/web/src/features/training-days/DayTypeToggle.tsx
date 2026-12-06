import type { TrainingDayType } from '@sumlife/shared';
import { Button, cn, useToast } from '../../components/ui';
import { t } from '../../i18n';
import { useDayType, useSetDayType } from './useDayType';

const TYPES: TrainingDayType[] = ['training', 'rest'];

/**
 * Heute (NUT-9): shows whether the date is a training or rest day and lets the user switch it.
 * Renders nothing while training/rest days are off.
 */
export function DayTypeToggle({ date }: { date: string }) {
  const state = useDayType(date);
  const setDayType = useSetDayType();
  const toast = useToast();
  if (!state?.enabled) return null;
  const { resolved, automatic } = state;

  const choose = async (value: TrainingDayType | null) => {
    try {
      await setDayType(date, value, automatic);
      const type = value ?? automatic;
      toast.show({ message: t('trainingDays.changed', { type: t(`trainingDays.${type}`) }) });
    } catch {
      toast.show({ message: t('trainingDays.saveError'), variant: 'error' });
    }
  };

  const source =
    resolved.source === 'override'
      ? t('trainingDays.sourceOverride')
      : resolved.source === 'workout'
        ? t('trainingDays.sourceWorkout')
        : t('trainingDays.sourceDefault');

  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="day-type">
      <div role="group" aria-label={t('trainingDays.dayType')} className="flex gap-1">
        {TYPES.map((type) => {
          const active = resolved.type === type;
          return (
            <button
              key={type}
              type="button"
              aria-pressed={active}
              onClick={() => void choose(type)}
              className={cn(
                'min-h-tap rounded-full border px-4 text-sm font-medium',
                'focus-visible:outline-2 focus-visible:outline-focus',
                active
                  ? 'border-primary bg-primary text-primary-fg'
                  : 'border-border bg-surface text-fg hover:bg-surface-2',
              )}
            >
              {t(`trainingDays.${type}`)}
            </button>
          );
        })}
      </div>
      <span className="text-sm text-muted" data-testid="day-type-source">
        {source}
      </span>
      {resolved.source === 'override' && (
        <Button variant="ghost" onClick={() => void choose(null)}>
          {t('trainingDays.auto')}
        </Button>
      )}
    </div>
  );
}
