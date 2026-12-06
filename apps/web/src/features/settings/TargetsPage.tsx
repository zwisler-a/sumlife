import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import {
  formatDateDe,
  macroGramsToPercent,
  macroKcal,
  macroPercentToGrams,
  percentTotal,
  targetForDate,
  toLocalDate,
  type MacroGrams,
  type MacroPercent,
  type TargetRecord,
} from '@sumlife/shared';
import { Button, Card, NumberField, Select, Spinner, useToast } from '../../components/ui';
import { formatNumber, t } from '../../i18n';
import { useSessionUser } from '../auth/session';
import { fetchProfile, updateProfile } from '../onboarding/profileApi';
import { createTargetVersion, fetchTargets } from './targetsApi';

type Mode = 'grams' | 'percent';

type Draft = {
  kcal: number | null;
  grams: { protein_g: number | null; carbs_g: number | null; fat_g: number | null };
  pct: { protein_pct: number | null; carbs_pct: number | null; fat_pct: number | null };
  fibre_g: number | null;
};

const KCAL_MIN = 800;
const KCAL_MAX = 6000;
const MACROS = [
  { g: 'protein_g', p: 'protein_pct', label: 'settings.targets.protein' },
  { g: 'carbs_g', p: 'carbs_pct', label: 'settings.targets.carbs' },
  { g: 'fat_g', p: 'fat_pct', label: 'settings.targets.fat' },
] as const;

/** grams → percent, with carbs absorbing rounding so the total is exactly 100. */
function toPercent(grams: MacroGrams, kcal: number): MacroPercent {
  const pct = macroGramsToPercent(grams, kcal);
  return { ...pct, carbs_pct: Math.max(0, 100 - pct.protein_pct - pct.fat_pct) };
}

function draftFrom(target: TargetRecord | undefined): Draft {
  const kcal = target?.kcal ?? 2000;
  const grams = {
    protein_g: target?.protein_g ?? 100,
    carbs_g: target?.carbs_g ?? 250,
    fat_g: target?.fat_g ?? 67,
  };
  return { kcal, grams, pct: toPercent(grams, kcal), fibre_g: target?.fibre_g ?? 30 };
}

type NonNull<T> = { [K in keyof T]: NonNullable<T[K]> };

function complete<T extends object>(v: T): v is T & NonNull<T> {
  return Object.values(v).every((x) => x !== null);
}

export default function TargetsPage() {
  const user = useSessionUser();
  const toast = useToast();
  const [targets, setTargets] = useState<TargetRecord[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [mode, setMode] = useState<Mode>('grams');
  const [draft, setDraft] = useState<Draft>(() => draftFrom(undefined));
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    if (!user) return;
    try {
      const [list, profile] = await Promise.all([fetchTargets(user.id), fetchProfile(user.id)]);
      setTargets(list);
      setDraft(draftFrom(targetForDate(list, toLocalDate())));
      if (profile?.macro_mode === 'percent') setMode('percent');
      setLoadError(false);
    } catch {
      setLoadError(true);
    }
  }, [user]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial fetch
    void load();
  }, [load]);

  if (!user) return null;
  const current = targets ? targetForDate(targets, toLocalDate()) : undefined;

  const switchMode = (next: Mode) => {
    if (next === mode) return;
    setError(undefined);
    setDraft((d) => {
      if (d.kcal === null) return d;
      if (next === 'percent' && complete(d.grams)) return { ...d, pct: toPercent(d.grams, d.kcal) };
      if (next === 'grams' && complete(d.pct)) {
        return { ...d, grams: macroPercentToGrams(d.pct, d.kcal) };
      }
      return d;
    });
    setMode(next);
  };

  const gramsForSave = (): MacroGrams | null => {
    if (draft.kcal === null) return null;
    if (mode === 'grams') return complete(draft.grams) ? draft.grams : null;
    return complete(draft.pct) ? macroPercentToGrams(draft.pct, draft.kcal) : null;
  };

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(undefined);
    if (draft.kcal === null || draft.kcal < KCAL_MIN || draft.kcal > KCAL_MAX) {
      setError(t('settings.targets.kcalRange'));
      return;
    }
    if (mode === 'percent' && complete(draft.pct) && percentTotal(draft.pct) !== 100) {
      setError(t('settings.targets.percentTotalError'));
      return;
    }
    const grams = gramsForSave();
    if (!grams || draft.fibre_g === null) {
      setError(t('common.invalidNumber'));
      return;
    }
    setSaving(true);
    try {
      await createTargetVersion(user.id, { kcal: draft.kcal, ...grams, fibre_g: draft.fibre_g });
      await updateProfile(user.id, { macro_mode: mode });
      toast.show({ message: t('settings.targets.saved'), variant: 'success' });
      await load();
    } catch {
      setError(t('settings.targets.saveError'));
    } finally {
      setSaving(false);
    }
  };

  const pctTotal = complete(draft.pct) ? percentTotal(draft.pct) : null;
  const grams = gramsForSave();

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <Link to="/einstellungen" className="text-sm text-primary underline">
          {t('settings.title')}
        </Link>
        <h1 className="text-2xl font-bold">{t('settings.targets.title')}</h1>
      </div>
      {loadError && (
        <p role="alert" className="text-danger">
          {t('settings.targets.loadError')}
        </p>
      )}
      {!targets && !loadError ? (
        <Spinner />
      ) : (
        <>
          <p className="text-sm text-muted" data-testid="targets-current">
            {current
              ? t('settings.targets.current', { date: formatDateDe(current.valid_from) })
              : t('settings.targets.none')}
          </p>
          <Card>
            <form className="flex flex-col gap-4" onSubmit={onSubmit} noValidate>
              <NumberField
                label={t('settings.targets.kcal')}
                unit="kcal"
                decimals={0}
                min={0}
                max={10000}
                value={draft.kcal}
                onChange={(kcal) => setDraft((d) => ({ ...d, kcal }))}
              />
              <Select<Mode>
                label={t('settings.targets.mode')}
                value={mode}
                onChange={switchMode}
                options={[
                  { value: 'grams', label: t('settings.targets.modeGrams') },
                  { value: 'percent', label: t('settings.targets.modePercent') },
                ]}
              />
              <div className="grid grid-cols-3 gap-3">
                {MACROS.map((m) =>
                  mode === 'grams' ? (
                    <NumberField
                      key={m.g}
                      label={t(m.label)}
                      unit="g"
                      decimals={0}
                      min={0}
                      max={1000}
                      value={draft.grams[m.g]}
                      onChange={(v) => setDraft((d) => ({ ...d, grams: { ...d.grams, [m.g]: v } }))}
                      hint={
                        draft.kcal && draft.grams[m.g] !== null
                          ? t('settings.targets.percentOf', {
                              pct: macroGramsToPercent(
                                { protein_g: 0, carbs_g: 0, fat_g: 0, [m.g]: draft.grams[m.g] },
                                draft.kcal,
                              )[m.p],
                            })
                          : undefined
                      }
                    />
                  ) : (
                    <NumberField
                      key={m.p}
                      label={t(m.label)}
                      unit="%"
                      decimals={0}
                      min={0}
                      max={100}
                      value={draft.pct[m.p]}
                      onChange={(v) => setDraft((d) => ({ ...d, pct: { ...d.pct, [m.p]: v } }))}
                      hint={
                        grams ? t('settings.targets.gramsOf', { grams: grams[m.g] }) : undefined
                      }
                    />
                  ),
                )}
              </div>
              {mode === 'percent' && pctTotal !== null && (
                <p
                  className={pctTotal === 100 ? 'text-sm text-muted' : 'text-sm text-danger'}
                  data-testid="percent-total"
                >
                  {t('settings.targets.percentTotal', { total: pctTotal })}
                </p>
              )}
              {mode === 'grams' && grams && (
                <p className="text-sm text-muted">
                  {t('settings.targets.macroKcal', { kcal: Math.round(macroKcal(grams)) })}
                </p>
              )}
              <NumberField
                label={t('settings.targets.fibre')}
                unit="g"
                decimals={0}
                min={0}
                max={200}
                value={draft.fibre_g}
                onChange={(fibre_g) => setDraft((d) => ({ ...d, fibre_g }))}
              />
              {error && (
                <p role="alert" className="text-sm text-danger">
                  {error}
                </p>
              )}
              <Button type="submit" block loading={saving}>
                {t('settings.targets.save')}
              </Button>
            </form>
          </Card>
          {targets && targets.length > 0 && (
            <Card title={t('settings.targets.history')}>
              <ul className="flex flex-col gap-1 text-sm" data-testid="targets-history">
                {targets.map((target) => (
                  <li key={target.id}>
                    {t('settings.targets.historyItem', {
                      date: formatDateDe(target.valid_from),
                      kcal: formatNumber(target.kcal),
                    })}
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </>
      )}
    </div>
  );
}
