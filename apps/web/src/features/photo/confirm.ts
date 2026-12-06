// Confirming an AI review (T11): every row becomes a log entry. Rows matched to a catalog or own
// food link to it (catalog foods are cached locally); other rows get an own food with source
// "ai", reused by name so repeated meals don't pile up duplicates. See the T11 ADR.
import {
  aiFoodFields,
  aiFoodKey,
  buildAiEntry,
  type AiReviewItem,
  type FoodRecord,
  type InputMethod,
  type LogEntryRecord,
  type Meal,
} from '@sumlife/shared';
import type { DataSession } from '../../data';
import { loadFood } from '../logging/data';

export type ConfirmContext = {
  date: string;
  meal: Meal;
  logged_at: number;
  input_method: Extract<InputMethod, 'photo' | 'text' | 'voice'>;
};

/** An own AI food with the same name, else a new one. */
async function ensureAiFood(
  session: DataSession,
  item: AiReviewItem,
  own: FoodRecord[],
): Promise<FoodRecord> {
  const key = aiFoodKey(item.name);
  const fields = aiFoodFields(item);
  const existing = own.find((f) => f.source === 'ai' && !f.deleted && aiFoodKey(f.name_de) === key);
  if (existing) {
    // keep the latest estimate for re-logging from Zuletzt/Suche
    return session.repo('foods').update(existing.id, {
      nutrients_per_100: fields.nutrients_per_100,
      base_unit: fields.base_unit,
    });
  }
  const created = await session.repo('foods').put(fields);
  own.push(created);
  return created;
}

/**
 * Stores the confirmed rows as log entries; `picked` holds foods the user chose via search
 * (cached if they are catalog foods). Returns the saved entries.
 */
export async function confirmReview(
  session: DataSession,
  items: readonly AiReviewItem[],
  context: ConfirmContext,
  picked: ReadonlyMap<string, FoodRecord> = new Map(),
): Promise<LogEntryRecord[]> {
  const own = (await session.repo('foods').byIndex('owner', session.userId)).filter(
    (f) => f.source === 'ai',
  );
  const drafts = [];
  for (const item of items) {
    let foodId: string;
    if (item.matched_food_id) {
      foodId = item.matched_food_id;
      const known = picked.get(foodId);
      if (known) {
        if (known.owner === '') await session.repo('foods').cache(known);
      } else {
        // caches the catalog food for offline re-logging; the relation is valid either way
        await loadFood(session, foodId);
      }
    } else {
      foodId = (await ensureAiFood(session, item, own)).id;
    }
    drafts.push(buildAiEntry(item, foodId, context));
  }
  const repo = session.repo('log_entries');
  const saved: LogEntryRecord[] = [];
  for (const draft of drafts) saved.push(await repo.put(draft));
  return saved;
}
