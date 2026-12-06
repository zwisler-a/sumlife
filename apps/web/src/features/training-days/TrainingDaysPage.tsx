import { useId, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import {
  formatDateDe,
  targetForDate,
  toLocalDate,
  type ProfileRecord,
  type TargetRecord,
  type TrainingDayType,
} from '@sumlife/shared';
import { Button, Card, NumberField, Spinner, useToast } from '../../components/ui';
import { useDataSession } from '../../data';
import { t } from '../../i18n';
import { useTargets } from '../logging/data';
import { useProfile, useUpdateProfile } from '../profile/useProfile';

const KCAL_MIN = 800;
const KCAL_MAX = 6000;

type Values = {
  kcal: number | null;
  protein_g: number | null;
  carbs_g: number | null;
  fat_g: number | null;
  fibre_g: number | null;
};

const FIELDS = [
  { key: 'protein_g', label: 'trainingDays.protein' },
  { key: 'carbs_g', label: 'trainingDays.carbs' },
  { key: 'fat_g', label: 'trainingDays.fat' },
] as const;

function valuesFrom(target: TargetRecord | undefined): Values {
  return {
    kcal: target?.kcal ?? 2000,
    protein_g: target?.protein_g ?? 100,
    carbs_g: target?.carbs_g ?? 250,
    fat_g: target?.fat_g ?? 67,
    fibre_g: target?.fibre_g ?? 30,
  };
}

/** Einstellungen → Trainings- & Ruhetage (NUT-9): switch + one target per day type. */
export default function TrainingDaysPage() {
  const profile = useProfile();
  const targets = useTargets();
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <Link to="/einstellungen" className="text-sm text-primary underline">
          {t('settings.title')}
        </Link>
        <h1 className="text-2xl font-bold">{t('trainingDays.title')}</h1>
      </div>
      {profile === undefined || targets === undefined ? (
        <Spinner />
      ) : profile === null ? (
        <p className="text-muted">{t('trainingDays.noProfile')}</p>
      ) : (
        <TrainingDaysSettings profile={profile} targets={targets} />
      )}
    </div>
  );
}

function TrainingDaysSettings({
  profile,
  targets,
}: {
  profile: ProfileRecord;
  targets: TargetRecord[];
}) {
  const update = useUpdateProfile();
  const toast = useToast();
  const id = useId();
  const [enabled, setEnabled] = useState(profile.training_days);
  const today = toLocalDate();
  const general = targetForDate(targets, today);

  const toggle = async (on: boolean) => {
    setEnabled(on);
    try {
      await update({ training_days: on });
      toast.show({
        message: on ? t('trainingDays.enabledSaved') : t('trainingDays.disabledSaved'),
        variant: 'success',
      });
    } catch {
      setEnabled(!on);
      toast.show({ message: t('trainingDays.saveError'), variant: 'error' });
    }
  };

  return (
    <>
      <p className="text-sm text-muted">{t('trainingDays.intro')}</p>
      <Card>
        <div className="flex min-h-tap items-center gap-3">
          <input
            id={id}
            type="checkbox"
            role="switch"
            checked={enabled}
            onChange={(e) => void toggle(e.target.checked)}
            className="size-5 accent-primary"
          />
          <label htmlFor={id} className="font-medium">
            {t('trainingDays.enable')}
          </label>
        </div>
      </Card>
      {enabled &&
        (['training', 'rest'] as const).map((type) => {
          const current = targetForDate(targets, today, type);
          return (
            <DayTargetForm
              key={`${type}-${current?.id ?? 'none'}`}
              type={type}
              current={current}
              fallback={general}
            />
          );
        })}
    </>
  );
}

function DayTargetForm({
  type,
  current,
  fallback,
}: {
  type: TrainingDayType;
  current: TargetRecord | undefined;
  fallback: TargetRecord | undefined;
}) {
  const session = useDataSession();
  const toast = useToast();
  const [values, setValues] = useState<Values>(() => valuesFrom(current ?? fallback));
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const title =
    type === 'training' ? t('trainingDays.trainingTarget') : t('trainingDays.restTarget');

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(undefined);
    if (values.kcal === null || values.kcal < KCAL_MIN || values.kcal > KCAL_MAX) {
      setError(t('trainingDays.kcalRange'));
      return;
    }
    if (Object.values(values).some((v) => v === null || v < 0)) {
      setError(t('trainingDays.invalid'));
      return;
    }
    if (!session) return;
    setBusy(true);
    try {
      await session.repo('targets').put({
        valid_from: toLocalDate(),
        kcal: Math.round(values.kcal),
        protein_g: Math.round(values.protein_g!),
        carbs_g: Math.round(values.carbs_g!),
        fat_g: Math.round(values.fat_g!),
        fibre_g: Math.round(values.fibre_g!),
        day_type: type,
      });
      toast.show({
        message: t('trainingDays.saved', { type: t(`trainingDays.${type}`) }),
        variant: 'success',
      });
    } catch {
      setError(t('trainingDays.saveError'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card title={title} data-testid={`day-target-${type}`}>
      <form className="flex flex-col gap-4" onSubmit={(e) => void submit(e)} noValidate>
        <p className="text-sm text-muted">
          {current
            ? t('trainingDays.currentSince', { date: formatDateDe(current.valid_from) })
            : t('trainingDays.usingGeneral')}
        </p>
        <NumberField
          label={t('trainingDays.kcal')}
          unit="kcal"
          decimals={0}
          min={0}
          max={10000}
          value={values.kcal}
          onChange={(kcal) => setValues((v) => ({ ...v, kcal }))}
        />
        <div className="grid grid-cols-3 gap-3">
          {FIELDS.map((f) => (
            <NumberField
              key={f.key}
              label={t(f.label)}
              unit="g"
              decimals={0}
              min={0}
              max={1000}
              value={values[f.key]}
              onChange={(n) => setValues((v) => ({ ...v, [f.key]: n }))}
            />
          ))}
        </div>
        <NumberField
          label={t('trainingDays.fibre')}
          unit="g"
          decimals={0}
          min={0}
          max={200}
          value={values.fibre_g}
          onChange={(fibre_g) => setValues((v) => ({ ...v, fibre_g }))}
        />
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
        <Button type="submit" loading={busy} className="self-start">
          {t('trainingDays.save')}
        </Button>
      </form>
    </Card>
  );
}
