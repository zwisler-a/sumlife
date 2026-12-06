import { useId, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import {
  ALLERGEN_KEYS,
  DIET_PREFERENCE_KEYS,
  WATER_GOAL_MAX_ML,
  WATER_GOAL_MIN_ML,
  isValidWaterGoal,
  normalizeDietPrefs,
  waterGoalMl,
  type ProfileRecord,
} from '@sumlife/shared';
import { Button, Card, NumberField, Spinner, useToast } from '../../components/ui';
import { t } from '../../i18n';
import { noNumbersPatch, numbersVisibleFor } from '../numbers/useNumbersVisible';
import { useProfile, useUpdateProfile, type ProfilePatch } from './useProfile';

/** Einstellungen → Ernährung (T12): "Keine Zahlen", water goal, diet preferences, allergens. */
export default function NutritionSettingsPage() {
  const profile = useProfile();
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <Link to="/einstellungen" className="text-sm text-primary underline">
          {t('settings.title')}
        </Link>
        <h1 className="text-2xl font-bold">{t('quality.settings.title')}</h1>
      </div>
      {profile === undefined ? (
        <Spinner />
      ) : profile === null ? (
        <p className="text-muted">{t('quality.settings.noProfile')}</p>
      ) : (
        <NutritionSettings profile={profile} />
      )}
    </div>
  );
}

function NutritionSettings({ profile: stored }: { profile: ProfileRecord }) {
  const update = useUpdateProfile();
  const toast = useToast();
  // optimistic view: a change shows at once; once no save is in flight, any newer stored version
  // (own save or sync) wins. Keeping the patch while saves are pending stops a quick second click
  // (e.g. a second diet preference) from being computed from a stale stored value.
  const [optimistic, setOptimistic] = useState<{ base: number; patch: ProfilePatch }>({
    base: stored.modified_at,
    patch: {},
  });
  const [pending, setPending] = useState(0);
  if (pending === 0 && optimistic.base !== stored.modified_at) {
    setOptimistic({ base: stored.modified_at, patch: {} });
  }
  const profile = { ...stored, ...optimistic.patch } as ProfileRecord;
  const save = async (patch: ProfilePatch) => {
    setOptimistic((o) => ({ ...o, patch: { ...o.patch, ...patch } }));
    setPending((n) => n + 1);
    try {
      await update(patch);
    } catch {
      setOptimistic({ base: stored.modified_at, patch: {} });
      toast.show({ message: t('quality.settings.error'), variant: 'error' });
    } finally {
      setPending((n) => n - 1);
    }
  };
  const prefs = normalizeDietPrefs(profile.diet_prefs);
  const togglePref = (key: string, on: boolean) => {
    const next = on ? [...prefs, key] : prefs.filter((p) => p !== key);
    void save({ diet_prefs: normalizeDietPrefs(next) });
  };

  return (
    <>
      <Card>
        <Toggle
          label={t('quality.settings.noNumbers')}
          hint={t('quality.settings.noNumbersHint')}
          checked={!numbersVisibleFor(profile)}
          onChange={(on) => void save(noNumbersPatch(on))}
        />
      </Card>
      <Card title={t('quality.settings.waterTitle')}>
        <WaterGoalForm
          key={stored.water_goal_ml}
          goal={waterGoalMl(profile)}
          onSave={async (ml) => {
            await save({ water_goal_ml: ml });
            toast.show({ message: t('water.goalSaved'), variant: 'success' });
          }}
        />
      </Card>
      <Card title={t('quality.settings.dietTitle')}>
        <p className="mb-3 text-sm text-muted">{t('quality.settings.dietHint')}</p>
        <CheckGroup
          label={t('quality.settings.dietTitle')}
          options={DIET_PREFERENCE_KEYS.map((k) => ({ value: k, label: t(`flags.diet.${k}`) }))}
          selected={prefs}
          onChange={togglePref}
        />
      </Card>
      <Card title={t('quality.settings.allergensTitle')}>
        <p className="mb-3 text-sm text-muted">{t('quality.settings.allergensHint')}</p>
        <CheckGroup
          label={t('quality.settings.allergensTitle')}
          options={ALLERGEN_KEYS.map((k) => ({ value: k, label: t(`flags.allergens.${k}`) }))}
          selected={prefs}
          onChange={togglePref}
        />
      </Card>
    </>
  );
}

function WaterGoalForm({ goal, onSave }: { goal: number; onSave: (ml: number) => Promise<void> }) {
  const [value, setValue] = useState<number | null>(goal);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (value === null || !isValidWaterGoal(value)) {
      setError(t('water.goalInvalid', { min: WATER_GOAL_MIN_ML, max: WATER_GOAL_MAX_ML }));
      return;
    }
    setBusy(true);
    await onSave(Math.round(value));
    setBusy(false);
  };
  return (
    <form onSubmit={submit} noValidate className="flex flex-wrap items-end gap-3">
      <div className="min-w-40 flex-1">
        <NumberField
          label={t('water.goal')}
          unit="ml"
          value={value}
          decimals={0}
          min={0}
          max={100000}
          hint={t('water.goalHint')}
          error={error}
          onChange={(v) => {
            setValue(v);
            setError(undefined);
          }}
        />
      </div>
      <Button type="submit" loading={busy}>
        {t('water.save')}
      </Button>
    </form>
  );
}

function CheckGroup({
  label,
  options,
  selected,
  onChange,
}: {
  label: string;
  options: { value: string; label: string }[];
  selected: readonly string[];
  onChange: (value: string, checked: boolean) => void;
}) {
  return (
    <fieldset className="grid grid-cols-2 gap-2">
      <legend className="sr-only">{label}</legend>
      {options.map((o) => (
        <label
          key={o.value}
          className="flex min-h-tap cursor-pointer items-center gap-3 rounded-xl border border-border px-3"
        >
          <input
            type="checkbox"
            className="size-5 accent-primary"
            checked={selected.includes(o.value)}
            onChange={(e) => onChange(o.value, e.target.checked)}
          />
          <span>{o.label}</span>
        </label>
      ))}
    </fieldset>
  );
}

function Toggle({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="flex min-h-tap items-start gap-3">
      <input
        id={id}
        type="checkbox"
        role="switch"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        aria-describedby={`${id}-hint`}
        className="mt-1 size-5 accent-primary"
      />
      <div className="flex flex-col">
        <label htmlFor={id} className="font-medium">
          {label}
        </label>
        <span id={`${id}-hint`} className="text-sm text-muted">
          {hint}
        </span>
      </div>
    </div>
  );
}
