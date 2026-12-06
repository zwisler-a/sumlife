import { useMemo, useState, type FormEvent } from 'react';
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
import { useDataSession } from '../../data';
import { useTargets } from '../logging/data';
import { useProfile, useUpdateProfile } from '../profile/useProfile';
import { createTargetVersion, generalTargets } from './targetsApi';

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
  const session = useDataSession();
  const toast = useToast();
  // Local-first (Dexie, live): works offline and shows synced changes from other devices.
  const allTargets = useTargets();
  const profile = useProfile();
  const updateProfile = useUpdateProfile();
  const targets = useMemo(() => (allTargets ? generalTargets(allTargets) : null), [allTargets]);
  const current = targets ? targetForDate(targets, toLocalDate()) : undefined;
  const [mode, setMode] = useState<Mode>('grams');
  const [draft, setDraft] = useState<Draft>(() => draftFrom(undefined));
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);
  // The form follows the stored target/profile (they may arrive with the first sync) until
  // the user starts editing; a save hands it back to the stored values.
  const [touched, setTouched] = useState(false);
  const [seeded, setSeeded] = useState<{ target?: string; mode?: string }>({});
  const storedMode = profile?.macro_mode;
  if (!touched && targets && (seeded.target !== current?.id || seeded.mode !== storedMode)) {
    setSeeded({ target: current?.id, mode: storedMode });
    setDraft(draftFrom(current));
    if (storedMode) setMode(storedMode === 'percent' ? 'percent' : 'grams');
  }
  const edit = (update: (d: Draft) => Draft) => {
    setTouched(true);
    setDraft(update);
  };

  if (!session) return null;

  const switchMode = (next: Mode) => {
    if (next === mode) return;
    setError(undefined);
    setTouched(true);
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
      await createTargetVersion(session.repo('targets'), {
        kcal: draft.kcal,
        ...grams,
        fibre_g: draft.fibre_g,
      });
      // remember the macro mode on the profile (local repository, synced; LWW-safe)
      if (profile && profile.macro_mode !== mode) await updateProfile({ macro_mode: mode });
      toast.show({ message: t('settings.targets.saved'), variant: 'success' });
      setTouched(false);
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
      {!targets ? (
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
                onChange={(kcal) => edit((d) => ({ ...d, kcal }))}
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
                      onChange={(v) => edit((d) => ({ ...d, grams: { ...d.grams, [m.g]: v } }))}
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
                      onChange={(v) => edit((d) => ({ ...d, pct: { ...d.pct, [m.p]: v } }))}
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
                onChange={(fibre_g) => edit((d) => ({ ...d, fibre_g }))}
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
