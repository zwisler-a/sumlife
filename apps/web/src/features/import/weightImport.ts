// CSV weight import (ACC-9, T16): writes the new rows of a parsed CSV preview.
import type { WeightCsvRow } from '@sumlife/shared';
import type { DataSession } from '../../data';

/** Stores the new rows of a preview as weight entries (source "csv"); returns how many. */
export async function importWeightRows(
  session: DataSession,
  rows: readonly WeightCsvRow[],
): Promise<number> {
  const repo = session.repo('weight_entries');
  let count = 0;
  for (const row of rows) {
    if (row.status !== 'new') continue;
    await repo.put({
      measured_at: row.measured_at,
      weight_kg: row.weight_kg,
      body_fat_pct: row.body_fat_pct,
      muscle_mass_kg: 0,
      source: 'csv',
      external_id: row.external_id,
    });
    count++;
  }
  return count;
}
