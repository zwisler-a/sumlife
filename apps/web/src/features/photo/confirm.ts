// Confirming an AI review (T11): every row becomes a log entry. Rows matched to a catalog or own
// food link to it (catalog foods are cached locally); other rows get an own food with source
// "ai", reused by name so repeated foods don't pile up duplicates. See the T11 ADR.
import {
  aiFoodFields,
  aiFoodKey,
  buildAiEntry,
  type AiReviewItem,
  type FoodRecord,
  type InputMethod,
  type LogEntryRecord,
} from '@sumlife/shared';
import type { DataSession } from '../../data';
import { loadFood } from '../logging/data';

export type ConfirmContext = {
  date: string;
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
 * The food each row links to: the matched catalog/own food (catalog foods are cached locally for
 * offline re-logging) or an own AI food with the row's name and nutrients. Used for diary
 * entries and for recipes suggested by the assistant (ADR-0076).
 */
export async function resolveFoodIds(
  session: DataSession,
  items: readonly AiReviewItem[],
  picked: ReadonlyMap<string, FoodRecord> = new Map(),
): Promise<string[]> {
  const own = (await session.repo('foods').byIndex('owner', session.userId)).filter(
    (f) => f.source === 'ai',
  );
  const ids: string[] = [];
  for (const item of items) {
    if (item.matched_food_id) {
      const foodId = item.matched_food_id;
      const known = picked.get(foodId);
      if (known) {
        if (known.owner === '') await session.repo('foods').cache(known);
      } else {
        // caches the catalog food for offline re-logging; the relation is valid either way
        await loadFood(session, foodId);
      }
      ids.push(foodId);
    } else {
      ids.push((await ensureAiFood(session, item, own)).id);
    }
  }
  return ids;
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
  const ids = await resolveFoodIds(session, items, picked);
  const drafts = items.map((item, i) => buildAiEntry(item, ids[i]!, context));
  const repo = session.repo('log_entries');
  const saved: LogEntryRecord[] = [];
  for (const draft of drafts) saved.push(await repo.put(draft));
  return saved;
}
