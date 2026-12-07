import { expect, type Locator, type Page } from '@playwright/test';
import { completeEnergy, emptyNutrients, type NutrientSet } from '@sumlife/shared';
import { api, newId, type ListResult } from './pocketbase';
import type { TestUser } from './users';

export type ServerEntry = {
  id: string;
  date: string;
  logged_at: number;
  name: string;
  quantity: number;
  unit: string;
  grams: number;
  nutrients: NutrientSet;
  input_method: string;
  deleted: boolean;
  food: string;
};

/** Nutrients with kcal (+ derived kJ) and optional macros. */
export function kcalNutrients(kcal: number, protein_g = 0, carbs_g = 0, fat_g = 0): NutrientSet {
  return completeEnergy({ ...emptyNutrients(), kcal, protein_g, carbs_g, fat_g });
}

/** Writes a log entry on the server, as if logged on another device (T07 e2e). */
export async function seedLogEntry(
  user: TestUser,
  entry: {
    date: string;
    name: string;
    food?: string;
    quantity?: number;
    unit?: string;
    grams?: number;
    nutrients: NutrientSet;
    input_method?: string;
    logged_at?: number;
  },
): Promise<ServerEntry> {
  const [y, m, d] = entry.date.split('-').map(Number) as [number, number, number];
  const res = await api<ServerEntry>('/api/collections/log_entries/records', {
    token: user.token,
    body: {
      id: newId(),
      owner: user.id,
      modified_at: Date.now(),
      deleted: false,
      food: '',
      recipe: '',
      quantity: 100,
      unit: 'g',
      grams: 100,
      input_method: 'search',
      logged_at: entry.logged_at ?? new Date(y, m - 1, d, 8, 0).getTime(),
      ...entry,
    },
  });
  if (res.status !== 200) throw new Error(`seedLogEntry: ${JSON.stringify(res.body)}`);
  return res.body;
}

/** All of the user's log entries on the server (including soft-deleted ones). */
export async function serverEntries(user: TestUser): Promise<ServerEntry[]> {
  const res = await api<ListResult<ServerEntry>>(
    '/api/collections/log_entries/records?perPage=500&sort=logged_at',
    { token: user.token },
  );
  if (res.status !== 200) throw new Error(`serverEntries: ${res.status}`);
  return res.body.items;
}

/** The day's chronological entry list on the Heute view (LOG-4, ADR-0070). */
export function dayList(page: Page) {
  return page.getByTestId('day-entries');
}

/** Names of the day's entries on Heute, in list (time) order. */
export async function dayEntryNames(page: Page): Promise<string[]> {
  return dayList(page)
    .getByRole('button', { name: / bearbeiten$/ })
    .allTextContents();
}

/** Opens the add sheet from the Heute list's "Eintragen" button. */
export async function openAddFromList(page: Page) {
  await dayList(page).getByRole('button', { name: 'Eintragen', exact: true }).click();
  return page.getByRole('dialog', { name: 'Hinzufügen' });
}

/** Checks the remaining kcal and the "x von y kcal gegessen" line of the day summary. */
export async function expectDayKcal(page: Page, eaten: string, remaining?: string) {
  const summary = page.getByTestId('day-summary');
  if (remaining !== undefined) {
    await expect(summary.getByTestId('kcal-remaining')).toHaveText(remaining);
  }
  await expect(summary.getByTestId('kcal-eaten')).toContainText(`${eaten} `);
}

/**
 * The diary row of an entry on Heute (T17): the edit button wraps only the food name, amount
 * and kcal are shown next to it in the same list item.
 */
export function entryRow(scope: Page | Locator, name: string) {
  // the inner locator of `has` is resolved relative to the list item, so build it from the page
  const page = 'goto' in scope ? scope : scope.page();
  return scope
    .getByRole('listitem')
    .filter({ has: page.getByRole('button', { name: `${name} bearbeiten` }) });
}

/**
 * Expands every collapsed entry group on Heute (entries of one photo/text/Vorlage form one row,
 * ADR-0075), so the single entries and their edit buttons are visible.
 */
export async function expandGroups(page: Page): Promise<void> {
  const toggles = page
    .getByTestId('day-entries')
    .getByTestId('day-group')
    .locator('button[aria-expanded="false"]');
  while ((await toggles.count()) > 0) await toggles.first().click();
}
