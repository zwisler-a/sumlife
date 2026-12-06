import { useState } from 'react';
import { WATER_QUICK_AMOUNTS_ML, waterProgress } from '@sumlife/shared';
import { Button, Card, useToast } from '../../components/ui';
import { t } from '../../i18n';
import { useWaterActions, useWaterEntries, useWaterGoal } from './data';
import { CustomWaterDialog, WaterGoalDialog } from './WaterDialogs';

/** Water on the Heute view (LOG-11): progress to the daily goal, quick buttons, custom amount. */
export function WaterCard({ date }: { date: string }) {
  const entries = useWaterEntries(date);
  const goal = useWaterGoal();
  const actions = useWaterActions();
  const toast = useToast();
  const [customOpen, setCustomOpen] = useState(false);
  const [goalOpen, setGoalOpen] = useState(false);
  const progress = waterProgress(entries ?? [], goal);
  const last = entries?.[entries.length - 1];

  const add = async (ml: number) => {
    const saved = await actions.add(date, ml);
    toast.show({
      message: t('water.added', { ml }),
      action: { label: t('common.undo'), onAction: () => void actions.remove(saved.id) },
    });
  };

  const removeLast = async () => {
    if (!last) return;
    await actions.remove(last.id);
    toast.show({
      message: t('water.removed', { ml: last.ml }),
      action: { label: t('common.undo'), onAction: () => void actions.restore(last.id) },
    });
  };

  const text = t(progress.reached ? 'water.progressReached' : 'water.progressText', {
    total: progress.totalMl,
    goal: progress.goalMl,
    remaining: progress.remainingMl,
  });

  return (
    <Card
      title={t('water.title')}
      aria-label={t('water.title')}
      data-testid="water-card"
      actions={
        <Button variant="ghost" onClick={() => setGoalOpen(true)}>
          {t('water.goalEdit')}
        </Button>
      }
    >
      <p className="sr-only" aria-live="polite">
        {text}
      </p>
      <div aria-hidden="true">
        <div className="flex items-baseline justify-between text-sm">
          <span className="font-medium" data-testid="water-total">
            {t('water.progress', { total: progress.totalMl, goal: progress.goalMl })}
          </span>
          {progress.reached && <span className="text-primary">{t('water.reached')}</span>}
        </div>
        <div className="mt-1 h-3 overflow-hidden rounded-full bg-surface-2">
          <div
            className="h-full rounded-full bg-primary"
            style={{ width: `${Math.min(100, progress.ratio * 100)}%` }}
          />
        </div>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        {WATER_QUICK_AMOUNTS_ML.map((ml) => (
          <Button
            key={ml}
            variant="secondary"
            aria-label={t('water.addLabel', { ml })}
            disabled={!actions.ready}
            onClick={() => void add(ml)}
          >
            {t('water.add', { ml })}
          </Button>
        ))}
        <Button variant="secondary" disabled={!actions.ready} onClick={() => setCustomOpen(true)}>
          {t('water.custom')}
        </Button>
        {last && (
          <Button variant="ghost" onClick={() => void removeLast()}>
            {t('water.undoLast')}
          </Button>
        )}
      </div>
      <CustomWaterDialog open={customOpen} onClose={() => setCustomOpen(false)} onAdd={add} />
      <WaterGoalDialog
        open={goalOpen}
        goal={goal}
        onClose={() => setGoalOpen(false)}
        onSave={async (ml) => {
          await actions.setGoal(ml);
          toast.show({ message: t('water.goalSaved'), variant: 'success' });
        }}
      />
    </Card>
  );
}
