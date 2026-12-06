import { expect, test } from '@playwright/test';
import { addDays } from '@sumlife/shared';
import {
  api,
  createOnboardedUser,
  newId,
  signInContext,
  waitForSyncReady,
  type TestUser,
} from './fixtures';

const WEEK = '2026-11-02'; // Monday, always in the past

function nutrients(n: { kcal: number; protein_g: number; carbs_g: number; fat_g: number }) {
  return { kj: Math.round(n.kcal * 4.184), sugar_g: 0, sat_fat_g: 0, fibre_g: 20, salt_g: 0, ...n };
}

async function create(user: TestUser, collection: string, body: Record<string, unknown>) {
  const res = await api(`/api/collections/${collection}/records`, {
    token: user.token,
    body: { id: newId(), owner: user.id, modified_at: Date.now(), deleted: false, ...body },
  });
  if (res.status !== 200) throw new Error(`${collection}: ${JSON.stringify(res.body)}`);
}

async function logEntry(
  user: TestUser,
  date: string,
  name: string,
  n: Parameters<typeof nutrients>[0],
) {
  await create(user, 'log_entries', {
    date,
    meal: 'lunch',
    logged_at: Date.parse(`${date}T12:00:00+01:00`),
    food: '',
    recipe: '',
    name,
    quantity: 100,
    unit: 'g',
    grams: 100,
    nutrients: nutrients(n),
    input_method: 'search',
  });
}

/**
 * Seeded week (Mon 2 – Sun 8 Nov 2026), target 2000 kcal / 150 g protein:
 * Mon–Fri oats + pasta = 1900 kcal, 60 g protein; Sat/Sun oats + chicken = 2100 kcal, 160 g.
 * Sunday before the week is logged too (streak 8). Weight 80 kg → 79 kg.
 */
async function seedWeek(user: TestUser) {
  await create(user, 'targets', {
    valid_from: '2026-01-01',
    kcal: 2000,
    protein_g: 150,
    carbs_g: 200,
    fat_g: 67,
    fibre_g: 30,
    day_type: 'all',
  });
  for (let i = 0; i < 7; i++) {
    const date = addDays(WEEK, i);
    await logEntry(user, date, 'Haferflocken', { kcal: 400, protein_g: 20, carbs_g: 60, fat_g: 8 });
    if (i < 5) {
      await logEntry(user, date, 'Nudeln', { kcal: 1500, protein_g: 40, carbs_g: 250, fat_g: 30 });
    } else {
      await logEntry(user, date, 'Hähnchen', {
        kcal: 1700,
        protein_g: 140,
        carbs_g: 100,
        fat_g: 60,
      });
    }
  }
  await logEntry(user, addDays(WEEK, -1), 'Kuchen', {
    kcal: 500,
    protein_g: 5,
    carbs_g: 60,
    fat_g: 25,
  });
  for (const [date, kg] of [
    ['2026-11-01', 80],
    ['2026-11-08', 79],
  ] as const) {
    await create(user, 'weight_entries', {
      measured_at: Date.parse(`${date}T07:00:00+01:00`),
      weight_kg: kg,
      body_fat_pct: 0,
      muscle_mass_kg: 0,
      source: 'health_connect',
      external_id: `hc-${date}`,
    });
  }
}

test.describe('Fortschritt / Wochenrückblick (NUT-5)', () => {
  test('a seeded week shows the correct summary values', async ({ page, context }) => {
    const user = await createOnboardedUser({ name: 'Woche Willi' });
    await seedWeek(user);
    await signInContext(context, user);
    await page.goto(`/fortschritt?woche=${addDays(WEEK, 3)}`);
    await waitForSyncReady(page, user.id);

    await expect(page.getByTestId('week-label')).toHaveText('2. Nov. – 8. Nov. 2026');
    // (5 × 1900 + 2 × 2100) / 7 = 1957,1
    const kcal = page.getByTestId('summary-kcal');
    await expect(kcal).toContainText('1.957 kcal');
    await expect(kcal).toContainText('Ziel 2.000 kcal · 43 kcal pro Tag unter dem Ziel');

    const streak = page.getByTestId('summary-streak');
    await expect(streak).toContainText('8 Tage in Folge');
    await expect(streak).toContainText('An 7 von 7 Tagen eingetragen');

    await expect(page.getByTestId('top-foods').getByRole('listitem')).toHaveText([
      'Haferflocken 7× · 2.800 kcal',
      'Nudeln 5× · 7.500 kcal',
      'Hähnchen 2× · 3.400 kcal',
    ]);

    // energy split: protein 620 g, carbs 1870 g, fat 326 g
    const p = 620 * 4;
    const c = 1870 * 4;
    const f = 326 * 9;
    const share = (x: number) => Math.round((x / (p + c + f)) * 100);
    const macros = page.getByTestId('macro-split');
    await expect(macros).toContainText(`Eiweiß: ${share(p)} % (Ziel 30 %), Ø 89 g`);
    await expect(macros).toContainText(`Kohlenhydrate: ${share(c)} % (Ziel 40 %), Ø 267 g`);
    await expect(macros).toContainText(`Fett: ${share(f)} % (Ziel 30 %), Ø 47 g`);

    // trend 80 → 80 + (1 − 0.9^7) × (79 − 80) ≈ 79,5
    const weight = page.getByTestId('summary-weight');
    await expect(weight).toContainText('−0,5 kg');
    await expect(weight).toContainText('Trend von 80,0 auf 79,5 kg');

    await expect(page.getByTestId('summary-focus')).toContainText(
      'Protein lag an 5 von 7 Tagen unter dem Ziel.',
    );
    await expect(page.getByTestId('kcal-chart-summary')).toHaveText(
      'Kalorien pro Tag: Mo 1.900 kcal, Di 1.900 kcal, Mi 1.900 kcal, Do 1.900 kcal, Fr 1.900 kcal, Sa 2.100 kcal, So 2.100 kcal.',
    );

    // week navigation
    await page.getByRole('button', { name: 'Nächste Woche' }).click();
    await expect(page.getByTestId('week-label')).toHaveText('9. Nov. – 15. Nov. 2026');
    await expect(page.getByTestId('summary-focus')).toContainText(
      'Trage diese Woche deine Mahlzeiten ein',
    );
    await expect(page.getByTestId('summary-kcal')).toContainText('–');
    await page.getByRole('button', { name: 'Vorherige Woche' }).click();
    await expect(page.getByTestId('summary-kcal')).toContainText('1.957 kcal');
    await page.getByRole('button', { name: 'Zur aktuellen Woche' }).click();
    await expect(page.getByTestId('week-label')).toContainText('Diese Woche');
    await expect(page.getByRole('button', { name: 'Nächste Woche' })).toBeDisabled();
  });
});
