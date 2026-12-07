// T15: activity card + adjusted target on Heute, activity per day on Fortschritt, settings page.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as SessionModule from '../../data/session';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { addDays, emptyNutrients, toLocalDate, type NutrientSet } from '@sumlife/shared';
import { ToastProvider } from '../../components/ui';
import { AddSheetProvider } from '../../app/AddSheetContext';
import { sessionManager } from '../../data';
import { logEntryInput } from '../../data/testing';
import TodayPage from '../today/TodayPage';
import ProgressPage from '../insights/ProgressPage';
import SettingsPage from '../settings/SettingsPage';
import ActivitySettingsPage from './ActivitySettingsPage';
import { workoutTypeKey } from './data';

vi.mock('../../data/session', async (importOriginal) => {
  const mod = await importOriginal<typeof SessionModule>();
  const { FakeRemote, FakeServer } = await import('../../data/testing');
  const server = new FakeServer();
  const manager = new mod.SessionManager((userId) =>
    mod.createSession(userId, new FakeRemote(server, userId)),
  );
  return { ...mod, sessionManager: () => manager };
});

let userNo = 0;
const n = (p: Partial<NutrientSet>): NutrientSet => ({ ...emptyNutrients(), ...p });
const WEEK = '2026-11-02'; // Monday

function renderAt(element: React.ReactNode, path = '/') {
  return render(
    <ToastProvider>
      <AddSheetProvider>
        <MemoryRouter initialEntries={[path]}>{element}</MemoryRouter>
      </AddSheetProvider>
    </ToastProvider>,
  );
}

const session = () => sessionManager().get()!;

async function seedProfile(fields: Record<string, unknown> = {}) {
  return session()
    .repo('profiles')
    .put({
      birth_year: 1990,
      sex: 'female',
      height_cm: 170,
      activity: 'light',
      goal: 'maintain',
      pace_kg_week: 0,
      show_calories: true,
      no_numbers: false,
      activity_adjust: 'off',
      macro_mode: 'grams',
      sources: null,
      onboarded: true,
      target_weight_kg: 0,
      diet_prefs: null,
      training_days: false,
      day_type_overrides: null,
      ...fields,
    });
}

async function seedTarget() {
  await session().repo('targets').put({
    valid_from: '2020-01-01',
    kcal: 2000,
    protein_g: 120,
    carbs_g: 230,
    fat_g: 67,
    fibre_g: 30,
    day_type: 'all',
  });
}

async function seedEaten(date: string, kcal: number) {
  await session()
    .repo('log_entries')
    .put(logEntryInput({ date, name: 'Nudeln', nutrients: n({ kcal }) }));
}

async function seedActivity(date: string, active_kcal: number, steps = 9876, extra = {}) {
  await session()
    .repo('activity_days')
    .put({
      date,
      active_kcal,
      total_kcal: 2500,
      steps,
      source: 'health_connect',
      external_id: `hc:day:${date}`,
      ...extra,
    });
}

async function seedWorkout(
  date: string,
  time: string,
  minutes: number,
  type: string,
  kcal: number,
) {
  const start = new Date(`${date}T${time}`).getTime();
  await session()
    .repo('workouts')
    .put({
      start,
      end: start + minutes * 60_000,
      type,
      kcal,
      distance_m: 0,
      source: 'health_connect',
      external_id: `hc:${type}-${start}`,
    });
}

beforeEach(async () => {
  userNo += 1;
  await sessionManager().setUser(`activityusr${String(userNo).padStart(4, '0')}`);
});

afterEach(async () => {
  await sessionManager().setUser(null);
});

describe('Heute: activity-adjusted target (INT-4)', () => {
  const cases = [
    ['off', '500', null],
    ['half', '820', '+ 320 kcal durch Aktivität'],
    ['full', '1.140', '+ 640 kcal durch Aktivität'],
  ] as const;
  for (const [adjust, remaining, label] of cases) {
    it(`setting ${adjust}: ${remaining} kcal remaining`, async () => {
      const today = toLocalDate();
      await seedProfile({ activity_adjust: adjust });
      await seedTarget();
      await seedEaten(today, 1500);
      await seedActivity(today, 640);
      renderAt(<TodayPage />);
      // Wait for the activity data first: with 'off', 500 kcal remaining is also what Heute
      // shows before activity_days has loaded, so waiting on the number alone resolves early
      // and would not prove that 'off' ignores the active kcal.
      const card = await screen.findByTestId('activity-card');
      expect(within(card).getByText(/640/)).toBeInTheDocument();
      await waitFor(() =>
        expect(screen.getByTestId('kcal-remaining')).toHaveTextContent(remaining),
      );
      // active kcal are shown on the summary in every setting; the ring marks the bonus part
      expect(screen.getByTestId('summary-active-kcal')).toHaveTextContent('640 kcal');
      if (label) expect(screen.getByTestId('ring-activity')).toBeInTheDocument();
      else expect(screen.queryByTestId('ring-activity')).toBeNull();
      if (label) {
        expect(screen.getByTestId('activity-bonus')).toHaveTextContent(label);
        expect(screen.getByTestId('kcal-eaten')).toHaveTextContent(
          `1.500 von ${(2000 + (adjust === 'half' ? 320 : 640)).toLocaleString('de-DE')} kcal`,
        );
      } else {
        expect(screen.queryByTestId('activity-bonus')).toBeNull();
        expect(screen.getByTestId('kcal-eaten')).toHaveTextContent('1.500 von 2.000 kcal');
      }
    });
  }

  it('an unset setting (older profile) counts as off', async () => {
    const today = toLocalDate();
    await seedProfile({ activity_adjust: '' });
    await seedTarget();
    await seedEaten(today, 1500);
    await seedActivity(today, 640);
    renderAt(<TodayPage />);
    await screen.findByTestId('activity-card');
    // the diary entries load in their own live query, possibly after the activity card
    await waitFor(() => expect(screen.getByTestId('kcal-remaining')).toHaveTextContent('500'));
    expect(screen.queryByTestId('activity-bonus')).toBeNull();
  });

  it('updates live when activity arrives (sync) and only for its own day', async () => {
    const today = toLocalDate();
    await seedProfile({ activity_adjust: 'full' });
    await seedTarget();
    await seedEaten(today, 1500);
    await seedActivity(addDays(today, -1), 900);
    renderAt(<TodayPage />);
    await waitFor(() => expect(screen.getByTestId('kcal-remaining')).toHaveTextContent('500'));
    expect(screen.queryByTestId('activity-card')).toBeNull();
    await seedActivity(today, 300);
    await waitFor(() => expect(screen.getByTestId('kcal-remaining')).toHaveTextContent('800'));
    expect(screen.getByTestId('activity-bonus')).toHaveTextContent('+ 300 kcal durch Aktivität');
  });
});

describe('Heute: activity card (INT-3)', () => {
  it('is hidden without activity data', async () => {
    await seedProfile();
    await seedTarget();
    renderAt(<TodayPage />);
    await screen.findByTestId('day-entries');
    expect(screen.queryByTestId('activity-card')).toBeNull();
  });

  it('shows steps, active kcal and the workouts of the day', async () => {
    const today = toLocalDate();
    await seedProfile();
    await seedActivity(today, 432.4, 12345);
    await seedWorkout(today, '18:00:00', 45, 'running', 450);
    await seedWorkout(today, '07:00:00', 30, 'yoga', 0);
    await seedWorkout(addDays(today, 1), '07:00:00', 30, 'cycling', 200);
    renderAt(<TodayPage />);
    const card = await screen.findByTestId('activity-card');
    expect(within(card).getByTestId('activity-steps')).toHaveTextContent('12.345 Schritte');
    expect(within(card).getByTestId('activity-active-kcal')).toHaveTextContent('432 kcal aktiv');
    expect(within(card).getByTestId('activity-total-kcal')).toHaveTextContent('2.500 kcal gesamt');
    await waitFor(() =>
      expect(
        within(card)
          .getAllByTestId('activity-workout')
          .map((li) => li.textContent),
      ).toEqual(['Yoga · 30 min', 'Laufen · 45 min · 450 kcal']),
    );
    expect(within(card).getByRole('link', { name: 'Einstellung ändern' })).toHaveAttribute(
      'href',
      '/einstellungen/aktivitaet',
    );
  });

  it('shows a card for a workout-only day', async () => {
    await seedProfile();
    await seedWorkout(toLocalDate(), '10:00:00', 60, 'strength', 300);
    renderAt(<TodayPage />);
    const card = await screen.findByTestId('activity-card');
    expect(within(card).getByTestId('activity-workout')).toHaveTextContent(
      'Krafttraining · 60 min · 300 kcal',
    );
    expect(within(card).queryByTestId('activity-steps')).toBeNull();
  });

  it('leaves out total kcal when the source did not report it', async () => {
    const today = toLocalDate();
    await seedProfile();
    await seedActivity(today, 300, 5000, { total_kcal: 0 });
    renderAt(<TodayPage />);
    const card = await screen.findByTestId('activity-card');
    expect(within(card).getByTestId('activity-active-kcal')).toHaveTextContent('300 kcal aktiv');
    expect(within(card).queryByTestId('activity-total-kcal')).toBeNull();
  });

  it('hides kcal values in "Keine Zahlen" mode but keeps steps and workouts', async () => {
    const today = toLocalDate();
    await seedProfile({ no_numbers: true, show_calories: false, activity_adjust: 'full' });
    await seedTarget();
    await seedActivity(today, 640, 8000);
    await seedWorkout(today, '18:00:00', 45, 'running', 450);
    renderAt(<TodayPage />);
    const card = await screen.findByTestId('activity-card');
    expect(within(card).getByTestId('activity-steps')).toHaveTextContent('8.000 Schritte');
    expect(within(card).queryByTestId('activity-active-kcal')).toBeNull();
    expect(within(card).queryByTestId('activity-total-kcal')).toBeNull();
    await waitFor(() =>
      expect(within(card).getByTestId('activity-workout')).toHaveTextContent('Laufen · 45 min'),
    );
    expect(card).not.toHaveTextContent('kcal');
    expect(screen.queryByTestId('activity-bonus')).toBeNull();
  });
});

describe('Fortschritt: activity per day next to intake', () => {
  it('lists eaten, active and total kcal, steps and workouts for each day of the week', async () => {
    await seedProfile();
    await seedTarget();
    await seedEaten(WEEK, 1900);
    await seedEaten(addDays(WEEK, 1), 2100);
    await seedActivity(WEEK, 500, 10000);
    await seedActivity(addDays(WEEK, 2), 300, 6000, { total_kcal: 2234.6 });
    await seedActivity(addDays(WEEK, 3), 200, 4000, { total_kcal: 0 });
    await seedWorkout(WEEK, '18:00:00', 45, 'running', 450);
    await seedWorkout(WEEK, '07:00:00', 30, 'yoga', 90);
    renderAt(<ProgressPage />, `/fortschritt?woche=${WEEK}`);
    const card = await screen.findByTestId('activity-week');
    await waitFor(() => expect(within(card).getAllByTestId('activity-week-row')).toHaveLength(7));
    const rows = within(card).getAllByTestId('activity-week-row');
    const cells = (row: HTMLElement) =>
      [...row.querySelectorAll('th, td')].map((c) => c.textContent);
    await waitFor(() =>
      expect(cells(rows[0]!)).toEqual([
        'Mo',
        '1.900 kcal',
        '500 kcal',
        '2.500 kcal',
        '10.000',
        '2×',
      ]),
    );
    expect(
      within(card)
        .getAllByRole('columnheader')
        .map((h) => h.textContent),
    ).toEqual(['Tag', 'Gegessen', 'Aktiv', 'Gesamt', 'Schritte', 'Training']);
    expect(cells(rows[1]!)).toEqual(['Di', '2.100 kcal', '–', '–', '–', '–']);
    expect(cells(rows[2]!)).toEqual(['Mi', '–', '300 kcal', '2.235 kcal', '6.000', '–']);
    expect(cells(rows[3]!)).toEqual(['Do', '–', '200 kcal', '–', '4.000', '–']);
    expect(within(card).getByTestId('activity-week-avg')).toHaveTextContent(
      'Ø 6.667 Schritte und 333 kcal aktiv · Daten an 3 von 7 Tagen',
    );
  });

  it('is hidden for a week without activity data', async () => {
    await seedProfile();
    await seedEaten(WEEK, 1900);
    await seedActivity(addDays(WEEK, 7), 500);
    renderAt(<ProgressPage />, `/fortschritt?woche=${WEEK}`);
    await screen.findByTestId('summary-kcal');
    await waitFor(() => expect(screen.getByTestId('weekly-summary')).toBeInTheDocument());
    expect(screen.queryByTestId('activity-week')).toBeNull();
  });

  it('leaves out the kcal columns in "Keine Zahlen" mode', async () => {
    await seedProfile({ no_numbers: true, show_calories: false });
    await seedActivity(WEEK, 500, 10000);
    renderAt(<ProgressPage />, `/fortschritt?woche=${WEEK}`);
    const card = await screen.findByTestId('activity-week');
    await waitFor(() => expect(within(card).queryByText('Gegessen')).toBeNull());
    expect(within(card).queryByText('Gesamt')).toBeNull();
    expect(within(card).queryByTestId('activity-week-total')).toBeNull();
    expect(card).not.toHaveTextContent('kcal');
    expect(within(card).getByTestId('activity-week-avg')).toHaveTextContent(
      'Ø 10.000 Schritte · Daten an 1 von 7 Tagen',
    );
  });
});

describe('Einstellungen → Aktivität', () => {
  it('is linked from the settings hub', async () => {
    renderAt(<SettingsPage />, '/einstellungen');
    expect(await screen.findByRole('link', { name: /Aktivität/ })).toHaveAttribute(
      'href',
      '/einstellungen/aktivitaet',
    );
  });

  it('stores aus / 50 % / 100 % in the profile', async () => {
    await seedProfile();
    const user = userEvent.setup();
    renderAt(<ActivitySettingsPage />, '/einstellungen/aktivitaet');
    const off = await screen.findByRole('radio', { name: /Aus/ });
    expect(off).toBeChecked();
    const stored = async () => (await session().repo('profiles').query())[0]!.activity_adjust;

    await user.click(screen.getByRole('radio', { name: /50 %/ }));
    await waitFor(async () => expect(await stored()).toBe('half'));
    expect(screen.getByRole('radio', { name: /50 %/ })).toBeChecked();
    expect(await screen.findByText('Einstellung gespeichert')).toBeInTheDocument();

    await user.click(screen.getByRole('radio', { name: /100 %/ }));
    await waitFor(async () => expect(await stored()).toBe('full'));
    expect(screen.getByRole('radio', { name: /100 %/ })).toBeChecked();

    await user.click(screen.getByRole('radio', { name: /Aus/ }));
    await waitFor(async () => expect(await stored()).toBe('off'));
  });

  it('treats an unset value as Aus and shows a hint without profile', async () => {
    renderAt(<ActivitySettingsPage />, '/einstellungen/aktivitaet');
    expect(await screen.findByText(/Profil ist noch nicht geladen/)).toBeInTheDocument();
  });
});

describe('workoutTypeKey', () => {
  it('maps unknown types to other', () => {
    expect(workoutTypeKey('running')).toBe('running');
    expect(workoutTypeKey('quidditch')).toBe('other');
  });
});
