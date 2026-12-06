/**
 * Versioned targets (NUT-1, NUT-2). Every change creates a new `targets` record with
 * `valid_from = today`; the version valid on a date is picked with `targetForDate()`.
 * Direct PocketBase access until the sync engine (T03) provides repositories.
 */
import { targetSchema, toLocalDate, type TargetRecord, type TargetValues } from '@sumlife/shared';
import { pb } from '../../api/pocketbase';
import { newRecordId } from '../onboarding/ids';

/** All non-deleted `all`-day targets of the user, newest version first. */
export async function fetchTargets(userId: string): Promise<TargetRecord[]> {
  const records = await pb.collection('targets').getFullList({
    filter: pb.filter('owner = {:id} && deleted = false', { id: userId }),
    sort: '-valid_from,-modified_at',
  });
  return records.map((r) => targetSchema.parse(r));
}

/** Creates a new target version valid from `validFrom` (default today). */
export async function createTargetVersion(
  userId: string,
  values: TargetValues,
  validFrom: string = toLocalDate(),
): Promise<TargetRecord> {
  const record = await pb.collection('targets').create({
    id: newRecordId(),
    owner: userId,
    modified_at: Date.now(),
    deleted: false,
    valid_from: validFrom,
    kcal: Math.round(values.kcal),
    protein_g: Math.round(values.protein_g),
    carbs_g: Math.round(values.carbs_g),
    fat_g: Math.round(values.fat_g),
    fibre_g: Math.round(values.fibre_g),
    day_type: 'all',
  });
  return targetSchema.parse(record);
}
