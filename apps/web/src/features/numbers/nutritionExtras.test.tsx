// T12: water card, "Keine Zahlen" mode, flag conflicts, micronutrients and the settings page.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as SessionModule from '../../data/session';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { emptyNutrients, toLocalDate, type NutrientSet } from '@sumlife/shared';
import { ToastProvider } from '../../components/ui';
import { AddSheetProvider } from '../../app/AddSheetContext';
import { sessionManager } from '../../data';
import { logEntryInput } from '../../data/testing';
import TodayPage from '../today/TodayPage';
import ProgressPage from '../insights/ProgressPage';
import NutritionSettingsPage from '../profile/NutritionSettingsPage';
import { ConflictWarning, FoodFlagChips } from '../flags/FoodFlags';
import { MicroTable } from '../micros/MicroTable';
import genericFoodsJson from '../../../../../server/data/generic-foods.de.json?raw';
import { MICRO_ORDER, parseMicroKey } from '@sumlife/shared';
import { de } from '../../i18n';
import { numbersVisibleFor } from './useNumbersVisible';
import RecipesPage from '../recipes/RecipesPage';
import { saveMealTemplate, saveRecipe } from '../recipes/actions';
import { saveCustomFood } from '../foods/actions';
import { customFoodDraftFromLabel, recipeItemFromFood } from '@sumlife/shared';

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

function renderAt(element: React.ReactNode, path = '/') {
  return render(
    <ToastProvider>
      <AddSheetProvider>
        <MemoryRouter initialEntries={[path]}>{element}</MemoryRouter>
      </AddSheetProvider>
    </ToastProvider>,
  );
}

async function seedProfile(fields: Record<string, unknown> = {}) {
  const session = sessionManager().get()!;
  return session.repo('profiles').put({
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
    water_goal_ml: 0,
    diet_prefs: null,
    training_days: false,
    day_type_overrides: null,
    ...fields,
  });
}

async function seedDay() {
  const session = sessionManager().get()!;
  await session.repo('targets').put({
    valid_from: '2020-01-01',
    kcal: 2000,
    protein_g: 120,
    carbs_g: 230,
    fat_g: 67,
    fibre_g: 30,
    day_type: 'all',
  });
  await session.repo('log_entries').put(
    logEntryInput({
      date: toLocalDate(),
      name: 'Brokkoli',
      nutrients: n({ kcal: 340, protein_g: 28, fibre_g: 26, micros: { vitamin_c_mg: 89 } }),
    }),
  );
}

beforeEach(async () => {
  userNo += 1;
  await sessionManager().setUser(`extrasuser${String(userNo).padStart(5, '0')}`);
});

afterEach(async () => {
  await sessionManager().setUser(null);
});

describe('numbersVisibleFor', () => {
  it('hides numbers for no_numbers or show_calories = false', () => {
    expect(numbersVisibleFor(undefined)).toBe(true);
    expect(numbersVisibleFor({ no_numbers: false, show_calories: true })).toBe(true);
    expect(numbersVisibleFor({ no_numbers: true, show_calories: true })).toBe(false);
    expect(numbersVisibleFor({ no_numbers: false, show_calories: false })).toBe(false);
  });
});

describe('water on Heute', () => {
  it('adds +250, +500 and a custom amount, removes the last one and edits the goal', async () => {
    await seedProfile();
    const user = userEvent.setup();
    renderAt(<TodayPage />);
    const card = await screen.findByTestId('water-card');
    expect(within(card).getByTestId('water-total')).toHaveTextContent('0 von 2.000 ml');

    await user.click(within(card).getByRole('button', { name: '250 ml Wasser hinzufügen' }));
    await user.click(within(card).getByRole('button', { name: '500 ml Wasser hinzufügen' }));
    await waitFor(() =>
      expect(within(card).getByTestId('water-total')).toHaveTextContent('750 von 2.000 ml'),
    );

    await user.click(within(card).getByRole('button', { name: 'Eigene Menge' }));
    const dialog = await screen.findByRole('dialog', { name: 'Wasser hinzufügen' });
    await user.type(within(dialog).getByLabelText('Menge'), '5');
    await user.click(within(dialog).getByRole('button', { name: 'Speichern' }));
    expect(within(dialog).getByText(/zwischen 10 und 5.000 ml/)).toBeInTheDocument();
    await user.clear(within(dialog).getByLabelText('Menge'));
    await user.type(within(dialog).getByLabelText('Menge'), '330');
    await user.click(within(dialog).getByRole('button', { name: 'Speichern' }));
    await waitFor(() =>
      expect(within(card).getByTestId('water-total')).toHaveTextContent('1.080 von 2.000 ml'),
    );

    await user.click(within(card).getByRole('button', { name: 'Letzten Eintrag entfernen' }));
    await waitFor(() =>
      expect(within(card).getByTestId('water-total')).toHaveTextContent('750 von 2.000 ml'),
    );

    await user.click(within(card).getByRole('button', { name: 'Ziel ändern' }));
    const goal = await screen.findByRole('dialog', { name: 'Wasser-Tagesziel' });
    await user.clear(within(goal).getByLabelText('Tagesziel'));
    await user.type(within(goal).getByLabelText('Tagesziel'), '750');
    await user.click(within(goal).getByRole('button', { name: 'Speichern' }));
    await waitFor(() =>
      expect(within(card).getByTestId('water-total')).toHaveTextContent('750 von 750 ml'),
    );
    expect(within(card).getByText('Tagesziel erreicht')).toBeInTheDocument();

    const stored = await sessionManager().get()!.repo('water_entries').query();
    expect(stored.map((e) => e.ml).sort((a, b) => a - b)).toEqual([250, 500]);
  });
});

describe('Keine Zahlen', () => {
  it('Heute shows kcal and micros normally', async () => {
    await seedProfile();
    await seedDay();
    renderAt(<TodayPage />);
    await screen.findByText('Brokkoli');
    expect(screen.getByTestId('day-summary')).toBeInTheDocument();
    expect(document.body.textContent).toMatch(/kcal/);
    expect(screen.getByTestId('day-micros')).toHaveTextContent('Ballaststoffe');
    expect(screen.getByTestId('day-micros')).toHaveTextContent('Vitamin C');
  });

  it('Heute hides every kcal/macro number and shows quality feedback', async () => {
    await seedProfile({ no_numbers: true, show_calories: false });
    await seedDay();
    renderAt(<TodayPage />);
    await screen.findByText('Brokkoli');
    const quality = await screen.findByTestId('day-quality');
    expect(screen.queryByTestId('day-summary')).toBeNull();
    expect(screen.queryByTestId('day-micros')).toBeNull();
    expect(document.body.textContent).not.toMatch(/kcal/);
    expect(within(quality).getByTestId('quality-fibre')).toHaveAttribute('data-level', 'good');
    expect(within(quality).getByTestId('quality-veg')).toHaveAttribute('data-level', 'ok');
  });

  it('Fortschritt hides kcal and shows weekly quality', async () => {
    await seedProfile({ no_numbers: true, show_calories: false });
    await seedDay();
    renderAt(<ProgressPage />, '/fortschritt');
    await screen.findByTestId('week-quality');
    await waitFor(() =>
      expect(screen.getByTestId('week-quality')).toHaveTextContent('Reich an Ballaststoffen'),
    );
    expect(screen.queryByTestId('summary-kcal')).toBeNull();
    expect(document.body.textContent).not.toMatch(/kcal/);
  });

  it('Fortschritt shows weekly micronutrients in normal mode', async () => {
    await seedProfile();
    await seedDay();
    renderAt(<ProgressPage />, '/fortschritt');
    const card = await screen.findByTestId('week-micros');
    await waitFor(() => expect(card).toHaveTextContent('Ø pro Tag an 1 eingetragenen Tag'));
    expect(card).not.toHaveTextContent('eingetragenen Tagen');
    expect(within(card).getByTestId('micro-fibre_g')).toHaveTextContent('26 g');
  });
});

async function seedRecipesTab() {
  const session = sessionManager().get()!;
  await saveRecipe(session.repo, {
    name: 'Apfel-Quark',
    yield_servings: 2,
    items: [{ food_id: 'a', name: 'Apfelmus', grams: 200, nutrients_per_100: n({ kcal: 80 }) }],
  });
  await saveMealTemplate(session.repo, {
    name: 'Frühstück',
    meal: 'breakfast',
    entries: [
      await session
        .repo('log_entries')
        .put(logEntryInput({ name: 'Brot', nutrients: n({ kcal: 120 }) })),
    ],
  });
  const draft = customFoodDraftFromLabel({
    base_unit: 'g',
    nutrients_per_100: {
      kcal: 250,
      kj: 1046,
      protein_g: 1,
      carbs_g: 1,
      sugar_g: 1,
      fat_g: 1,
      sat_fat_g: 1,
      fibre_g: 1,
      salt_g: 0,
    },
  });
  await saveCustomFood(session.repo, { ...draft, name_de: 'Mein Müsli' });
}

describe('Keine Zahlen on Rezepte', () => {
  it.each([
    [true, 'shows'],
    [false, 'hides'],
  ])('numbers=%s %s kcal on all tabs and in the log dialog', async (numbers) => {
    await seedProfile(numbers ? {} : { no_numbers: true, show_calories: false });
    await seedRecipesTab();
    const user = userEvent.setup();
    renderAt(<RecipesPage />, '/rezepte');
    const kcal = numbers ? /kcal/ : /^(?![\s\S]*kcal)/;

    await screen.findByText('Apfel-Quark');
    await waitFor(() => expect(document.body.textContent).toMatch(kcal));
    expect(screen.getByText(/ergibt 2 Portionen/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Apfel-Quark eintragen' }));
    await screen.findByRole('dialog', { name: 'Apfel-Quark eintragen' });
    if (numbers) expect(screen.getByTestId('recipe-log-preview')).toBeInTheDocument();
    else expect(screen.queryByTestId('recipe-log-preview')).toBeNull();
    expect(document.body.textContent).toMatch(kcal);
    await user.keyboard('{Escape}');

    await user.click(screen.getByRole('tab', { name: 'Mahlzeiten' }));
    await screen.findByText('Frühstück');
    expect(screen.getByText(/1 Lebensmittel/)).toBeInTheDocument();
    expect(document.body.textContent).toMatch(kcal);

    await user.click(screen.getByRole('tab', { name: 'Lebensmittel' }));
    await screen.findByText('Mein Müsli');
    expect(document.body.textContent).toMatch(kcal);
  });
});

describe('settings page', () => {
  it('toggles Keine Zahlen, saves the water goal and diet preferences', async () => {
    await seedProfile();
    const user = userEvent.setup();
    renderAt(<NutritionSettingsPage />, '/einstellungen/ernaehrung');
    const toggle = await screen.findByRole('switch', { name: 'Keine Zahlen' });
    expect(toggle).not.toBeChecked();
    await user.click(toggle);
    await waitFor(() => expect(toggle).toBeChecked());
    await user.click(screen.getByRole('checkbox', { name: 'vegan' }));
    await user.click(screen.getByRole('checkbox', { name: 'Erdnüsse' }));
    const goal = screen.getByLabelText('Tagesziel');
    await user.clear(goal);
    await user.type(goal, '2500');
    await user.click(screen.getByRole('button', { name: 'Speichern' }));

    await waitFor(async () => {
      const [profile] = await sessionManager().get()!.repo('profiles').query();
      expect(profile).toMatchObject({
        no_numbers: true,
        show_calories: false,
        water_goal_ml: 2500,
        diet_prefs: ['vegan', 'erdnuesse'],
      });
    });
  });
});

describe('flags', () => {
  it('shows chips and a conflict warning', () => {
    render(
      <>
        <FoodFlagChips food={{ allergens: ['milch'], diet_flags: ['glutenfrei'] }} />
        <ConflictWarning food={{ allergens: ['milch'], diet_flags: [] }} prefs={['vegan']} />
      </>,
    );
    expect(screen.getByTestId('food-flags')).toHaveTextContent('glutenfrei');
    expect(screen.getByTestId('food-flags')).toHaveTextContent('Enthält: Milch');
    expect(screen.getByRole('alert')).toHaveTextContent('Nicht vegan – enthält Milch.');
  });

  it('renders no warning without a conflict', () => {
    render(<ConflictWarning food={{ allergens: ['milch'] }} prefs={['glutenfrei']} />);
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('flags on own foods and recipes', () => {
  it('warns when logging a recipe whose own food conflicts with a diet preference', async () => {
    await seedProfile({ diet_prefs: ['vegan'] });
    const session = sessionManager().get()!;
    const quark = await saveCustomFood(session.repo, {
      ...customFoodDraftFromLabel({ base_unit: 'g', nutrients_per_100: n({ kcal: 67 }) }),
      name_de: 'Mein Quark',
      allergens: ['milch'],
      diet_flags: ['vegetarisch'],
    });
    expect(quark).toMatchObject({ allergens: ['milch'], diet_flags: ['vegetarisch'] });
    const oats = await saveCustomFood(session.repo, {
      ...customFoodDraftFromLabel({ base_unit: 'g', nutrients_per_100: n({ kcal: 370 }) }),
      name_de: 'Meine Haferflocken',
      allergens: ['gluten'],
      diet_flags: ['vegan'],
    });
    await saveRecipe(session.repo, {
      name: 'Overnight Oats',
      yield_servings: 1,
      items: [recipeItemFromFood(quark, 150), recipeItemFromFood(oats, 50)],
    });
    const user = userEvent.setup();
    renderAt(<RecipesPage />, '/rezepte');
    await user.click(await screen.findByRole('button', { name: 'Overnight Oats eintragen' }));
    const dialog = await screen.findByRole('dialog', { name: 'Overnight Oats eintragen' });
    expect(within(dialog).getByTestId('food-flags')).toHaveTextContent('vegetarisch');
    expect(within(dialog).getByTestId('food-flags')).toHaveTextContent('Enthält: Gluten, Milch');
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Nicht vegan – enthält Milch.');
  });
});

describe('MicroTable', () => {
  it('lists the main micronutrients and vitamins', () => {
    render(
      <MicroTable
        totals={n({ fibre_g: 12, sugar_g: 70, salt_g: 2, micros: { iron_mg: 3.24 } })}
        fibreTarget={25}
      />,
    );
    expect(screen.getByTestId('micro-fibre_g')).toHaveTextContent('12 g · Ziel mind. 25 g');
    expect(screen.getByTestId('micro-sugar_g')).toHaveTextContent('über dem Richtwert');
    expect(screen.getByTestId('micro-vitamins')).toHaveTextContent('Eisen3,2 mg');
  });

  it('labels vitamin K from the USDA generic foods in German', () => {
    render(<MicroTable totals={n({ micros: { vitamin_k_ug: 2.2, vitamin_c_mg: 4.6 } })} />);
    const vitamins = screen.getByTestId('micro-vitamins');
    expect(vitamins).toHaveTextContent('Vitamin K2,2 µg');
    expect(vitamins).not.toHaveTextContent('vitamin k');
  });

  it('has a German label and a display slot for every micro key in the food data', () => {
    const keys = new Set<string>();
    for (const food of (
      JSON.parse(genericFoodsJson) as { foods: { nutrients_per_100: NutrientSet }[] }
    ).foods) {
      for (const key of Object.keys(food.nutrients_per_100.micros ?? {})) keys.add(key);
    }
    // Open Food Facts micros (server/pb_hooks/lib/off.js) are a subset of these.
    expect(keys.size).toBeGreaterThan(0);
    const names = de.micros.names as Record<string, string>;
    for (const key of [...keys, ...MICRO_ORDER]) {
      const parsed = parseMicroKey(key);
      expect(parsed, key).not.toBeNull();
      expect(names[parsed!.name], key).toBeTruthy();
    }
    expect([...keys].filter((k) => !(MICRO_ORDER as readonly string[]).includes(k))).toEqual([]);
  });
});
