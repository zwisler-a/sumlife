import {
  multiplyNutrients,
  roundNutrients,
  type ChatDeleteProposal,
  type ChatRecipePortionProposal,
  type ChatUpdateProposal,
  type ChatWeightProposal,
} from '@sumlife/shared';
import type { RepoFactory } from '../../data';
import { loggedAt } from '../logging/data';
import { logRecipePortion, logTarget } from '../recipes/actions';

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

/** Logs the servings; throws when the recipe no longer exists. */
export async function logRecipePortionProposal(repo: RepoFactory, p: ChatRecipePortionProposal) {
  const recipe = await repo('recipes').get(p.recipe_id);
  if (!recipe) throw new Error('recipe not found');
  return logRecipePortion(repo, recipe, p.servings, logTarget(p.date, p.time));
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
