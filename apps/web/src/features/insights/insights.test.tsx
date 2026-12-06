import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as SessionModule from '../../data/session';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import {
  addDays,
  emptyNutrients,
  startOfWeek,
  toLocalDate,
  type NutrientSet,
} from '@sumlife/shared';
import { ToastProvider } from '../../components/ui';
import { sessionManager } from '../../data';
import { logEntryInput } from '../../data/testing';
import ProgressPage from './ProgressPage';
import { kcalChartSummary } from './KcalWeekChart';

vi.mock('../../data/session', async (importOriginal) => {
  const mod = await importOriginal<typeof SessionModule>();
  const { FakeRemote, FakeServer } = await import('../../data/testing');
  const server = new FakeServer();
  const manager = new mod.SessionManager((userId) =>
    mod.createSession(userId, new FakeRemote(server, userId)),
  );
  return { ...mod, sessionManager: () => manager };
});

// a fresh user per test: the fake server keeps records pushed by earlier tests
let userNo = 0;
const WEEK = '2026-11-02'; // Monday

function n(partial: Partial<NutrientSet>): NutrientSet {
  return { ...emptyNutrients(), ...partial };
}

function renderAt(path: string) {
  return render(
    <ToastProvider>
      <MemoryRouter initialEntries={[path]}>
        <ProgressPage />
      </MemoryRouter>
    </ToastProvider>,
  );
}

async function seedWeek() {
  const session = sessionManager().get()!;
  await session.repo('targets').put({
    valid_from: '2026-01-01',
    kcal: 2000,
    protein_g: 150,
    carbs_g: 200,
    fat_g: 67,
    fibre_g: 30,
    day_type: 'all',
  });
  const log = session.repo('log_entries');
  // 7 days: oats every day (protein 20 g), dinner varies; protein below 135 g on 5 days
  for (let i = 0; i < 7; i++) {
    const date = addDays(WEEK, i);
    await log.put(
      logEntryInput({
        date,
        name: 'Haferflocken',
        food: 'oats00000000001',
        nutrients: n({ kcal: 400, protein_g: 20, carbs_g: 60, fat_g: 8, fibre_g: 10 }),
      }),
    );
    await log.put(
      logEntryInput({
        date,
        meal: 'dinner',
        name: i < 5 ? 'Nudeln' : 'Hähnchen',
        nutrients:
          i < 5
            ? n({ kcal: 1500, protein_g: 40, carbs_g: 250, fat_g: 30, fibre_g: 20 })
            : n({ kcal: 1700, protein_g: 140, carbs_g: 100, fat_g: 60, fibre_g: 20 }),
      }),
    );
  }
  await log.put(logEntryInput({ date: addDays(WEEK, -1), name: 'Kuchen' }));
  const weights = session.repo('weight_entries');
  for (const [date, kg] of [
    ['2026-11-01', 80],
    ['2026-11-08', 79],
  ] as const) {
    await weights.put({
      measured_at: new Date(`${date}T07:00`).getTime(),
      weight_kg: kg,
      body_fat_pct: 0,
      muscle_mass_kg: 0,
      source: 'manual',
      external_id: '',
    });
  }
}

beforeEach(async () => {
  userNo += 1;
  await sessionManager().setUser(`insightuser${String(userNo).padStart(4, '0')}`);
});

afterEach(async () => {
  await sessionManager().setUser(null);
});

describe('ProgressPage', () => {
  it('shows the weekly summary of a seeded week', async () => {
    await seedWeek();
    renderAt(`/fortschritt?woche=${WEEK}`);
    expect(await screen.findByTestId('week-label')).toHaveTextContent('2. Nov. – 8. Nov. 2026');

    // (5 × 1900 + 2 × 2100) / 7 = 1957
    const kcal = await screen.findByTestId('summary-kcal');
    expect(kcal).toHaveTextContent('1.957 kcal');
    expect(kcal).toHaveTextContent('Ziel 2.000 kcal · 43 kcal pro Tag unter dem Ziel');

    // streak as of Sunday reaches into the previous week (Sunday 1 Nov)
    const streak = screen.getByTestId('summary-streak');
    expect(streak).toHaveTextContent('8 Tage in Folge');
    expect(streak).toHaveTextContent('An 7 von 7 Tagen eingetragen');

    const top = within(screen.getByTestId('top-foods')).getAllByRole('listitem');
    expect(top.map((li) => li.textContent)).toEqual([
      'Haferflocken 7× · 2.800 kcal',
      'Nudeln 5× · 7.500 kcal',
      'Hähnchen 2× · 3.400 kcal',
    ]);

    // protein 340+... / carbs / fat split
    const p = (7 * 20 + 5 * 40 + 2 * 140) * 4;
    const c = (7 * 60 + 5 * 250 + 2 * 100) * 4;
    const f = (7 * 8 + 5 * 30 + 2 * 60) * 9;
    const share = (x: number) => Math.round((x / (p + c + f)) * 100);
    const macros = screen.getByTestId('macro-split');
    expect(macros).toHaveTextContent(`Eiweiß: ${share(p)} % (Ziel 30 %)`);
    expect(macros).toHaveTextContent(`Kohlenhydrate: ${share(c)} %`);
    expect(macros).toHaveTextContent(`Fett: ${share(f)} %`);

    const weight = screen.getByTestId('summary-weight');
    expect(weight).toHaveTextContent('−0,5 kg');
    expect(weight).toHaveTextContent('Trend von 80,0 auf 79,5 kg');

    expect(screen.getByTestId('summary-focus')).toHaveTextContent(
      'Protein lag an 5 von 7 Tagen unter dem Ziel.',
    );
    expect(screen.getByRole('img', { name: 'Kalorien pro Tag' })).toHaveAccessibleDescription(
      /Mo 1\.900 kcal, Di 1\.900 kcal, .*So 2\.100 kcal/,
    );
  });

  it('compares the week against the activity-adjusted targets, like Heute (INT-4)', async () => {
    await seedWeek();
    const session = sessionManager().get()!;
    await session.repo('profiles').put({
      birth_year: 1990,
      sex: 'female',
      height_cm: 170,
      activity: 'light',
      goal: 'maintain',
      pace_kg_week: 0,
      show_calories: true,
      no_numbers: false,
      activity_adjust: 'full',
      macro_mode: 'grams',
      sources: null,
      onboarded: true,
      target_weight_kg: 0,
      water_goal_ml: 0,
      diet_prefs: null,
      training_days: false,
      day_type_overrides: null,
    });
    for (const [date, active_kcal] of [
      [WEEK, 700],
      [addDays(WEEK, 1), 350],
    ] as const) {
      await session.repo('activity_days').put({
        date,
        active_kcal,
        total_kcal: 2500,
        steps: 9000,
        source: 'health_connect',
        external_id: `hc:day:${date}`,
      });
    }
    renderAt(`/fortschritt?woche=${WEEK}`);
    // average target: 2000 + (700 + 350) / 7 = 2150
    const kcal = await screen.findByTestId('summary-kcal');
    await expect
      .poll(() => kcal.textContent)
      .toContain('Ziel 2.150 kcal · 193 kcal pro Tag unter dem Ziel');
  });

  it('navigates between weeks and back to the current week', async () => {
    await seedWeek();
    const user = userEvent.setup();
    renderAt(`/fortschritt?woche=${addDays(WEEK, 7)}`);
    expect(await screen.findByTestId('week-label')).toHaveTextContent('9. Nov. – 15. Nov. 2026');
    expect(await screen.findByTestId('summary-focus')).toHaveTextContent(
      'Trage diese Woche deine Mahlzeiten ein',
    );
    await user.click(screen.getByRole('button', { name: 'Vorherige Woche' }));
    expect(screen.getByTestId('week-label')).toHaveTextContent('2. Nov. – 8. Nov. 2026');
    expect(await screen.findByTestId('summary-kcal')).toHaveTextContent('1.957 kcal');
    await user.click(screen.getByRole('button', { name: 'Nächste Woche' }));
    expect(screen.getByTestId('week-label')).toHaveTextContent('9. Nov.');

    await user.click(screen.getByRole('button', { name: 'Zur aktuellen Woche' }));
    expect(screen.getByTestId('week-label')).toHaveTextContent('Diese Woche');
    expect(screen.getByRole('button', { name: 'Nächste Woche' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Zur aktuellen Woche' })).toBeNull();
  });

  it('shows the current week with empty states and the weight card', async () => {
    renderAt('/fortschritt');
    const label = await screen.findByTestId('week-label');
    expect(label).toHaveTextContent('Diese Woche');
    expect(await screen.findByText('Keine Mahlzeiten in dieser Woche.')).toBeInTheDocument();
    expect(screen.getByTestId('summary-kcal')).toHaveTextContent('–');
    expect(screen.getByTestId('summary-streak')).toHaveTextContent('Keine Serie');
    expect(screen.getByTestId('weight-card')).toHaveTextContent(
      'Trage dein Gewicht regelmäßig ein',
    );
    // logging today starts a streak
    await sessionManager()
      .get()!
      .repo('log_entries')
      .put(logEntryInput({ date: toLocalDate() }));
    expect(await screen.findByText('1 Tag in Folge')).toBeInTheDocument();
    expect(startOfWeek(toLocalDate())).toBeTruthy();
  });
});

describe('kcalChartSummary', () => {
  it('lists every day, including unlogged ones', () => {
    const days = [0, 1].map((i) => ({
      date: addDays(WEEK, i),
      logged: i === 0,
      entries: i === 0 ? 1 : 0,
      nutrients: n({ kcal: i === 0 ? 1834.6 : 0 }),
    }));
    expect(kcalChartSummary(days)).toBe('Kalorien pro Tag: Mo 1.835 kcal, Di nicht eingetragen.');
  });
});
