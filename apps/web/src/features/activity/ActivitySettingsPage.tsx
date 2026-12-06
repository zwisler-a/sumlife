import { useState } from 'react';
import { Link } from 'react-router';
import {
  ACTIVITY_ADJUST_OPTIONS,
  normalizeActivityAdjust,
  type ActivityAdjust,
} from '@sumlife/shared';
import { Card, Spinner, useToast } from '../../components/ui';
import { t } from '../../i18n';
import { useProfile, useUpdateProfile } from '../profile/useProfile';

/** Einstellungen → Aktivität (T15, INT-4): adjust the calorie target by active kcal. */
export default function ActivitySettingsPage() {
  const profile = useProfile();
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <Link to="/einstellungen" className="text-sm text-primary underline">
          {t('settings.title')}
        </Link>
        <h1 className="text-2xl font-bold">{t('activity.settings.title')}</h1>
      </div>
      {profile === undefined ? (
        <Spinner />
      ) : profile === null ? (
        <p className="text-muted">{t('activity.settings.noProfile')}</p>
      ) : (
        <AdjustSetting stored={normalizeActivityAdjust(profile.activity_adjust)} />
      )}
    </div>
  );
}

function AdjustSetting({ stored }: { stored: ActivityAdjust }) {
  const update = useUpdateProfile();
  const toast = useToast();
  // optimistic choice until the stored value catches up (or the save fails)
  const [pending, setPending] = useState<ActivityAdjust | null>(null);
  if (pending !== null && pending === stored) setPending(null);
  const value = pending ?? stored;

  const choose = async (next: ActivityAdjust) => {
    if (next === value) return;
    setPending(next);
    try {
      await update({ activity_adjust: next });
      toast.show({ message: t('activity.settings.saved'), variant: 'success' });
    } catch {
      setPending(null);
      toast.show({ message: t('activity.settings.error'), variant: 'error' });
    }
  };

  return (
    <Card title={t('activity.settings.adjustTitle')}>
      <p className="mb-3 text-sm text-muted">{t('activity.settings.adjustHint')}</p>
      <fieldset className="flex flex-col gap-2" data-testid="activity-adjust">
        <legend className="sr-only">{t('activity.settings.adjustTitle')}</legend>
        {ACTIVITY_ADJUST_OPTIONS.map((option) => (
          <label
            key={option}
            className="flex min-h-tap cursor-pointer items-start gap-3 rounded-xl border border-border px-3 py-2 has-[:checked]:border-primary has-[:checked]:bg-primary-soft"
          >
            <input
              type="radio"
              name="activity-adjust"
              value={option}
              checked={value === option}
              onChange={() => void choose(option)}
              className="mt-1 size-5 accent-primary"
            />
            <span className="flex flex-col">
              <span className="font-medium">{t(`activity.settings.options.${option}`)}</span>
              <span className="text-sm text-muted">
                {t(`activity.settings.optionHints.${option}`)}
              </span>
            </span>
          </label>
        ))}
      </fieldset>
      <p className="mt-3 text-sm text-muted">{t('activity.settings.sourceHint')}</p>
    </Card>
  );
}
