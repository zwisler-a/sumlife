// Mock Mealie of the e2e run (e2e/scripts/mock-mealie.mjs on SUMLIFE_PORT_BASE + 4, ADR-0088).
import { portBase } from './env';

export const mockMealieUrl = `http://127.0.0.1:${portBase + 4}`;

export type MealieRequest = { method: string; path: string };

/** Every request the mock Mealie received (all tests share it). */
export async function mealieRequests(): Promise<MealieRequest[]> {
  const res = await fetch(`${mockMealieUrl}/__requests`);
  return (await res.json()) as MealieRequest[];
}
