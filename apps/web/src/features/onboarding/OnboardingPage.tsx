import { useId, useState, type ReactNode } from 'react';
import { Navigate, useNavigate } from 'react-router';
import {
  ACTIVITY_LEVELS,
  BODY_LIMITS,
  DEFAULT_PACE_KG_WEEK,
  birthYearFromAge,
  computeTargets,
  defaultMacros,
  goalUsesPace,
  minimumKcal,
  toLocalDate,
  validateBodyData,
  type ActivityLevel,
  type ComputedTargets,
  type Goal,
  type Sex,
  type TargetValues,
} from '@sumlife/shared';
import { Button, Card, NumberField, Select, cn } from '../../components/ui';
import { formatNumber, t } from '../../i18n';
import { FullPageSpinner } from '../auth/RequireAuth';
import { useSessionUser } from '../auth/session';
import { promptInstall, useInstallState } from './installPrompt';
import { saveOnboarding, useOnboardingStatus } from './profileApi';

const STEPS = ['goal', 'body', 'review', 'prefs', 'install'] as const;
/** Id of the current step's h2; the step section and the goal choice group are named by it. */
const STEP_TITLE_ID = 'onboarding-step-title';
const GOAL_OPTIONS: readonly Goal[] = ['lose', 'maintain', 'gain', 'balanced'];
const SEX_OPTIONS: readonly Sex[] = ['female', 'male', 'diverse'];
const PACE_OPTIONS = ['0.25', '0.5', '0.75', '1'] as const;

type Body = {
  age: number | null;
  sex: Sex | null;
  heightCm: number | null;
  weightKg: number | null;
  activity: ActivityLevel;
  pace: (typeof PACE_OPTIONS)[number];
  targetWeightKg: number | null;
};

type BodyField = 'age' | 'sex' | 'heightCm' | 'weightKg';
type BodyErrors = Partial<Record<BodyField, string>>;

function rangeMessage(limits: { min: number; max: number }): string {
  return t('onboarding.body.rangeError', { min: limits.min, max: limits.max });
}

function validateBody(body: Body): BodyErrors {
  const errors: BodyErrors = {};
  if (body.sex === null) errors.sex = t('onboarding.body.required');
  const range = validateBodyData({
    age: body.age ?? Number.NaN,
    heightCm: body.heightCm ?? Number.NaN,
    weightKg: body.weightKg ?? Number.NaN,
  });
  // An empty field asks to be filled in; only an entered value gets the range message.
  for (const field of ['age', 'heightCm', 'weightKg'] as const) {
    if (body[field] === null) errors[field] = t('onboarding.body.required');
    else if (range[field]) errors[field] = rangeMessage(BODY_LIMITS[field]);
  }
  return errors;
}

/**
 * Radio group rendered as large tappable cards. Pass `labelledBy` instead of `legend` when a
 * visible heading already names the group, so the name is neither shown nor announced twice.
 */
function ChoiceGroup<V extends string>({
  legend,
  labelledBy,
  value,
  options,
  onChange,
  error,
  columns = 1,
}: {
  value: V | null;
  options: readonly { value: V; label: string; hint?: string }[];
  onChange: (value: V) => void;
  error?: string;
  columns?: 1 | 3;
} & ({ legend: string; labelledBy?: never } | { labelledBy: string; legend?: never })) {
  const name = useId();
  return (
    <fieldset className="flex flex-col gap-2" aria-labelledby={labelledBy}>
      {legend && <legend className="mb-1 text-sm font-medium">{legend}</legend>}
      <div className={cn('grid gap-2', columns === 3 ? 'grid-cols-3' : 'grid-cols-1')}>
        {options.map((o) => (
          <label
            key={o.value}
            className={cn(
              'flex min-h-tap cursor-pointer flex-col justify-center rounded-xl border px-4 py-2',
              'focus-within:ring-2 focus-within:ring-primary',
              value === o.value ? 'border-primary bg-surface-2' : 'border-border bg-surface',
            )}
          >
            <span className="flex items-center gap-3">
              <input
                type="radio"
                name={name}
                value={o.value}
                checked={value === o.value}
                onChange={() => onChange(o.value)}
                className="size-4 accent-primary"
              />
              <span className="font-medium">{o.label}</span>
            </span>
            {o.hint && <span className="ml-7 text-sm text-muted">{o.hint}</span>}
          </label>
        ))}
      </div>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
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
    <div className="flex min-h-tap items-start gap-3 rounded-xl border border-border bg-surface p-3">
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

function StepFrame({
  title,
  step,
  children,
  footer,
}: {
  title: string;
  step: number;
  children: ReactNode;
  footer: ReactNode;
}) {
  return (
    <section className="flex flex-col gap-5" aria-labelledby={STEP_TITLE_ID}>
      <div className="flex flex-col gap-2">
        <p className="text-sm text-muted">
          {t('onboarding.progress', { step: step + 1, total: STEPS.length })}
        </p>
        <div className="h-1.5 overflow-hidden rounded-full bg-surface-2" aria-hidden="true">
          <div
            className="h-full rounded-full bg-primary transition-all"
            style={{ width: `${((step + 1) / STEPS.length) * 100}%` }}
          />
        </div>
        <h2 id={STEP_TITLE_ID} className="text-xl font-semibold">
          {title}
        </h2>
      </div>
      {children}
      <div className="mt-2 flex gap-3">{footer}</div>
    </section>
  );
}

export default function OnboardingPage() {
  const user = useSessionUser();
  const status = useOnboardingStatus(user?.id);
  const navigate = useNavigate();
  const install = useInstallState();

  const [step, setStep] = useState(0);
  const [goal, setGoal] = useState<Goal | null>(null);
  const [body, setBody] = useState<Body>({
    age: null,
    sex: null,
    heightCm: null,
    weightKg: null,
    activity: 'light',
    pace: String(DEFAULT_PACE_KG_WEEK) as Body['pace'],
    targetWeightKg: null,
  });
  const [bodyErrors, setBodyErrors] = useState<BodyErrors>({});
  const [goalError, setGoalError] = useState<string>();
  const [computed, setComputed] = useState<ComputedTargets | null>(null);
  const [targets, setTargets] = useState<TargetValues | null>(null);
  const [reminders, setReminders] = useState(true);
  const [showCalories, setShowCalories] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string>();

  if (!user) return <Navigate to="/login" replace />;
  if (status === 'loading') return <FullPageSpinner />;
  if (status === 'done' && !saving) return <Navigate to="/" replace />;

  /** Updates one body field and clears its error; the next "Weiter" validates again. */
  const setBodyField = <K extends keyof Body>(field: K, value: Body[K]) => {
    setBody((b) => ({ ...b, [field]: value }));
    if (field in bodyErrors) {
      setBodyErrors((errs) => {
        const next = { ...errs };
        delete next[field as BodyField];
        return next;
      });
    }
  };

  const back = () => setStep((s) => Math.max(0, s - 1));
  const backButton = (
    <Button variant="secondary" onClick={back}>
      {t('common.back')}
    </Button>
  );

  const nextFromGoal = () => {
    if (!goal) {
      setGoalError(t('onboarding.body.required'));
      return;
    }
    setGoalError(undefined);
    setStep(1);
  };

  const nextFromBody = () => {
    const errors = validateBody(body);
    setBodyErrors(errors);
    if (Object.keys(errors).length > 0 || !goal) return;
    const result = computeTargets({
      sex: body.sex!,
      age: body.age!,
      heightCm: body.heightCm!,
      weightKg: body.weightKg!,
      activity: body.activity,
      goal,
      paceKgWeek: Number(body.pace),
    });
    setComputed(result);
    setTargets({
      kcal: result.kcal,
      protein_g: result.protein_g,
      carbs_g: result.carbs_g,
      fat_g: result.fat_g,
      fibre_g: result.fibre_g,
    });
    setStep(2);
  };

  const finish = async () => {
    if (!goal || !targets || !body.sex) return;
    setSaving(true);
    setSaveError(undefined);
    try {
      await saveOnboarding(user.id, {
        goal,
        sex: body.sex,
        age: body.age!,
        birthYear: birthYearFromAge(body.age!, toLocalDate()),
        heightCm: body.heightCm!,
        weightKg: body.weightKg!,
        activity: body.activity,
        paceKgWeek: Number(body.pace),
        targetWeightKg: goalUsesPace(goal) ? body.targetWeightKg : null,
        targets,
        reminders,
        showCalories,
      });
      void navigate('/', { replace: true });
    } catch {
      setSaveError(t('onboarding.saveError'));
      setSaving(false);
    }
  };

  const nextButton = (onClick: () => void) => (
    <Button className="flex-1" onClick={onClick}>
      {t('common.next')}
    </Button>
  );

  let content: ReactNode;
  switch (STEPS[step]) {
    case 'goal':
      content = (
        <StepFrame title={t('onboarding.goal.title')} step={step} footer={nextButton(nextFromGoal)}>
          <ChoiceGroup
            labelledBy={STEP_TITLE_ID}
            value={goal}
            onChange={(g) => {
              setGoal(g);
              setGoalError(undefined);
            }}
            error={goalError}
            options={GOAL_OPTIONS.map((g) => ({
              value: g,
              label: t(`onboarding.goal.${g}`),
              hint: t(`onboarding.goal.${g}Hint`),
            }))}
          />
        </StepFrame>
      );
      break;
    case 'body':
      content = (
        <StepFrame
          title={t('onboarding.body.title')}
          step={step}
          footer={
            <>
              {backButton}
              {nextButton(nextFromBody)}
            </>
          }
        >
          <p className="text-muted">{t('onboarding.body.intro')}</p>
          <NumberField
            label={t('onboarding.body.age')}
            unit={t('onboarding.body.ageUnit')}
            value={body.age}
            decimals={0}
            onChange={(age) => setBodyField('age', age)}
            error={bodyErrors.age}
            inputMode="numeric"
          />
          <ChoiceGroup
            legend={t('onboarding.body.sex')}
            value={body.sex}
            columns={3}
            onChange={(sex) => setBodyField('sex', sex)}
            error={bodyErrors.sex}
            options={SEX_OPTIONS.map((s) => ({ value: s, label: t(`onboarding.body.sexes.${s}`) }))}
          />
          <NumberField
            label={t('onboarding.body.height')}
            unit="cm"
            value={body.heightCm}
            decimals={0}
            onChange={(heightCm) => setBodyField('heightCm', heightCm)}
            error={bodyErrors.heightCm}
          />
          <NumberField
            label={t('onboarding.body.weight')}
            unit="kg"
            value={body.weightKg}
            decimals={1}
            onChange={(weightKg) => setBodyField('weightKg', weightKg)}
            error={bodyErrors.weightKg}
          />
          <Select
            label={t('onboarding.body.activity')}
            value={body.activity}
            onChange={(activity) => setBodyField('activity', activity)}
            options={ACTIVITY_LEVELS.map((a) => ({
              value: a,
              label: t(`onboarding.body.activities.${a}`),
            }))}
          />
          {goal && goalUsesPace(goal) && (
            <>
              <Select
                label={t('onboarding.body.pace')}
                value={body.pace}
                onChange={(pace) => setBodyField('pace', pace)}
                options={PACE_OPTIONS.map((p) => ({
                  value: p,
                  label: t('onboarding.body.paceOption', { pace: Number(p) }),
                }))}
              />
              <NumberField
                label={t('onboarding.body.targetWeight')}
                unit="kg"
                value={body.targetWeightKg}
                decimals={1}
                min={BODY_LIMITS.weightKg.min}
                max={BODY_LIMITS.weightKg.max}
                onChange={(targetWeightKg) => setBodyField('targetWeightKg', targetWeightKg)}
              />
            </>
          )}
        </StepFrame>
      );
      break;
    case 'review':
      content = targets && computed && (
        <StepFrame
          title={t('onboarding.review.title')}
          step={step}
          footer={
            <>
              {backButton}
              {nextButton(() => setStep(3))}
            </>
          }
        >
          <p className="text-muted">{t('onboarding.review.intro')}</p>
          <Card>
            <div className="flex flex-col gap-4">
              <NumberField
                label={t('onboarding.review.kcal')}
                unit="kcal"
                value={targets.kcal}
                decimals={0}
                min={800}
                max={6000}
                onChange={(kcal) => {
                  if (kcal === null || !goal || body.weightKg === null) return;
                  setTargets(
                    (cur) => cur && { ...cur, kcal, ...defaultMacros(kcal, body.weightKg!, goal) },
                  );
                }}
              />
              <div className="grid grid-cols-3 gap-3">
                {(['protein_g', 'carbs_g', 'fat_g'] as const).map((key) => (
                  <NumberField
                    key={key}
                    label={t(
                      key === 'protein_g'
                        ? 'onboarding.review.protein'
                        : key === 'carbs_g'
                          ? 'onboarding.review.carbs'
                          : 'onboarding.review.fat',
                    )}
                    unit="g"
                    value={targets[key]}
                    decimals={0}
                    min={0}
                    max={1000}
                    onChange={(v) => {
                      if (v === null) return;
                      setTargets((cur) => cur && { ...cur, [key]: v });
                    }}
                  />
                ))}
              </div>
              <p className="text-sm text-muted" data-testid="targets-breakdown">
                {t('onboarding.review.breakdown', {
                  bmr: formatNumber(Math.round(computed.breakdown.bmr)),
                  tdee: formatNumber(Math.round(computed.breakdown.tdee)),
                })}
              </p>
              {computed.breakdown.floored && body.sex && (
                <p className="text-sm text-warning" role="note">
                  {t('onboarding.review.floored', { min: minimumKcal(body.sex) })}
                </p>
              )}
            </div>
          </Card>
        </StepFrame>
      );
      break;
    case 'prefs':
      content = (
        <StepFrame
          title={t('onboarding.prefs.title')}
          step={step}
          footer={
            <>
              {backButton}
              {nextButton(() => setStep(4))}
            </>
          }
        >
          <Toggle
            label={t('onboarding.prefs.reminders')}
            hint={t('onboarding.prefs.remindersHint')}
            checked={reminders}
            onChange={setReminders}
          />
          <Toggle
            label={t('onboarding.prefs.showCalories')}
            hint={t('onboarding.prefs.showCaloriesHint')}
            checked={showCalories}
            onChange={setShowCalories}
          />
        </StepFrame>
      );
      break;
    case 'install':
      content = (
        <StepFrame
          title={t('onboarding.install.title')}
          step={step}
          footer={
            <>
              {backButton}
              <Button className="flex-1" onClick={() => void finish()} loading={saving}>
                {t('onboarding.install.finish')}
              </Button>
            </>
          }
        >
          <p className="text-muted">{t('onboarding.install.intro')}</p>
          {install === 'available' && (
            <Button variant="secondary" onClick={() => void promptInstall()}>
              {t('onboarding.install.button')}
            </Button>
          )}
          {install === 'installed' && <p>{t('onboarding.install.installed')}</p>}
          {install === 'ios' && <p className="text-sm">{t('onboarding.install.ios')}</p>}
          {install === 'unavailable' && (
            <p className="text-sm text-muted">{t('onboarding.install.other')}</p>
          )}
          {saveError && (
            <p role="alert" className="text-sm text-danger">
              {saveError}
            </p>
          )}
        </StepFrame>
      );
      break;
  }

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-2xl font-bold">{t('onboarding.title')}</h1>
      {content}
    </div>
  );
}
