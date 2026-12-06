/**
 * Versioned targets (NUT-1, NUT-2). Every change creates a new `targets` record with
 * `valid_from = today`; the version valid on a date is picked with `targetForDate()`.
 * Reads and writes go through the local repository (Dexie first, pushed by the sync engine),
 * so the targets screen works offline (spec: "Logging, viewing, editing offline").
 */
import { toLocalDate, type TargetRecord, type TargetValues } from '@sumlife/shared';
import type { Repository } from '../../data';

/** The general (`all`-day) target versions, newest first (valid_from, then modified_at). */
export function generalTargets(targets: readonly TargetRecord[]): TargetRecord[] {
  return targets
    .filter((t) => !t.deleted && t.day_type === 'all')
    .sort((a, b) => b.valid_from.localeCompare(a.valid_from) || b.modified_at - a.modified_at);
}

/** Creates a new general target version valid from `validFrom` (default today), locally. */
export function createTargetVersion(
  repo: Repository<'targets'>,
  values: TargetValues,
  validFrom: string = toLocalDate(),
): Promise<TargetRecord> {
  return repo.put({
    valid_from: validFrom,
    kcal: Math.round(values.kcal),
    protein_g: Math.round(values.protein_g),
    carbs_g: Math.round(values.carbs_g),
    fat_g: Math.round(values.fat_g),
    fibre_g: Math.round(values.fibre_g),
    day_type: 'all',
  });
}
