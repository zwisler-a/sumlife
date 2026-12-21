import {
  multiplyNutrients,
  roundNutrients,
  targetForDate,
  toLocalDate,
  type ChatDeleteProposal,
  type ChatTargetsProposal,
  type ChatUpdateProposal,
  type ChatWeightProposal,
} from '@sumlife/shared';
import type { RepoFactory } from '../../data';
import { loggedAt } from '../logging/data';
import { createTargetVersion, generalTargets } from '../settings/targetsApi';

// Applying assistant proposals after the user confirmed them (ADR-0077). Everything goes
// through the local repository, so it works like a manual change (offline-first, synced later).

export async function saveWeightProposal(repo: RepoFactory, p: ChatWeightProposal) {
  return repo('weight_entries').put({
    measured_at: loggedAt(p.date, p.time),
    weight_kg: p.weight_kg,
    body_fat_pct: 0,
    muscle_mass_kg: 0,
    source: 'manual',
    external_id: '',
  });
}

/** Soft-deletes the entries that still exist; returns how many were deleted. */
export async function deleteEntriesProposal(repo: RepoFactory, p: ChatDeleteProposal) {
  let count = 0;
  for (const ref of p.entries) {
    if (!(await repo('log_entries').get(ref.id))) continue;
    await repo('log_entries').softDelete(ref.id);
    count += 1;
  }
  return count;
}

const WEIGHT_UNITS = new Set(['g', 'ml']);

/**
 * Sets new amounts: grams, quantity and nutrients scale by the same factor (a serving-based
 * entry keeps its unit, e.g. 2 Scheiben → 1 Scheibe). Returns how many entries changed.
 */
export async function applyUpdateProposal(repo: RepoFactory, p: ChatUpdateProposal) {
  let count = 0;
  for (const change of p.changes) {
    const entry = await repo('log_entries').get(change.id);
    if (!entry || entry.grams <= 0) continue;
    const factor = change.new_grams / entry.grams;
    await repo('log_entries').update(entry.id, {
      grams: change.new_grams,
      quantity: WEIGHT_UNITS.has(entry.unit)
        ? change.new_grams
        : Math.round(entry.quantity * factor * 100) / 100,
      nutrients: roundNutrients(multiplyNutrients(entry.nutrients, factor)),
    });
    count += 1;
  }
  return count;
}

const TARGET_KEYS = ['kcal', 'protein_g', 'carbs_g', 'fat_g', 'fibre_g'] as const;

/**
 * New goal settings and targets, saved like Einstellungen → Ziele does it: a new general target
 * version valid from today (unchanged values from the target valid today) and a profile patch.
 * Everything is checked before the first write. Returns 'no_profile' / 'no_targets' when that
 * is impossible, else 'saved'.
 */
export async function applyTargetsProposal(
  repo: RepoFactory,
  p: ChatTargetsProposal,
): Promise<'saved' | 'no_profile' | 'no_targets'> {
  const changesProfile = Object.keys(p.profile).length > 0;
  const changesTargets = Object.keys(p.targets).length > 0;
  const profiles = await repo('profiles').query();
  const profile = profiles.sort((a, b) => b.modified_at - a.modified_at)[0];
  if (changesProfile && !profile) return 'no_profile';
  let values: Record<(typeof TARGET_KEYS)[number], number> | null = null;
  if (changesTargets) {
    const today = toLocalDate();
    const current = targetForDate(generalTargets(await repo('targets').query()), today);
    const out = {} as Record<(typeof TARGET_KEYS)[number], number>;
    for (const k of TARGET_KEYS) {
      const v = p.targets[k] ?? current?.[k] ?? p.before[k];
      if (v === null || v === undefined) return 'no_targets';
      out[k] = v;
    }
    values = out;
    await createTargetVersion(repo('targets'), values, today);
  }
  if (changesProfile && profile) await repo('profiles').update(profile.id, p.profile);
  return 'saved';
}
