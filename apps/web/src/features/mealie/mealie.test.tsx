// Rezepte aus Mealie (ADR-0088): the Rezepte page (ADR-0089: only Mealie recipes, a setup hint
// without Mealie), search and list,
// the recipe dialog (ingredients, servings editor, source of the nutrients) and logging a
// portion as a local diary entry built by portionEntry.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { ClientResponseError } from 'pocketbase';
import {
  emptyNutrients,
  logEntrySchema,
  mealieRecipeSchema,
  portionEntry,
  type MealieRecipe,
  type MealieRecipeList,
  type NutrientSet,
} from '@sumlife/shared';
import {
  AiQueueProcessor,
  SumlifeDb,
  createRepoFactory,
  deleteUserDb,
  type DataSession,
} from '../../data';
import { ToastProvider } from '../../components/ui';

const USER = 'mealieuser00001';
let session: DataSession;

vi.mock('../../data', async (importOriginal) => {
  const actual: Record<string, unknown> = await importOriginal();
  return { ...actual, useDataSession: () => session };
});
vi.mock('../profile/useProfile', async (importOriginal) => {
  const actual: Record<string, unknown> = await importOriginal();
  return { ...actual, useProfile: () => undefined };
});
const mealieState = vi.hoisted(() => ({ enabled: true as boolean | undefined }));
vi.mock('./useMealieConfig', () => ({
  useMealieEnabled: () => mealieState.enabled === true,
  useMealieStatus: () => mealieState.enabled,
}));
const api = vi.hoisted(() => ({
  getMealieConfig: vi.fn(),
  searchMealieRecipes: vi.fn(),
  getMealieRecipe: vi.fn(),
  fetchMealieImage: vi.fn(),
}));
vi.mock('./mealieApi', () => api);

// imported after the mocks
const { default: RecipesPage } = await import('./RecipesPage');

const total = (kcal: number, protein: number): NutrientSet => ({
  ...emptyNutrients(),
  kcal,
  kj: Math.round(kcal * 4.184),
  protein_g: protein,
  carbs_g: 60,
  fat_g: 20,
});

const BRUSCHETTA: MealieRecipe = mealieRecipeSchema.parse({
  id: 'c32930b7-80d8-4810-aeea-53efca57be3d',
  slug: 'airfryer-bruschetta',
  name: 'Airfryer-Bruschetta',
  description: 'Knuspriges Brot mit Tomaten.',
  image: true,
  servings: 2,
  yield_text: '2 Portionen',
  total_time: '15 Minuten',
  updated_at: '2026-12-20T07:30:52.809768+00:00',
  servings_source: 'yield',
  mealie_servings: 2,
  ingredients: ['½ Baguette', '150 g Kirschtomaten', '60 g Mozzarella'],
  nutrition_source: 'estimate',
  nutrients_total: total(600, 30),
  nutrients_per_serving: total(300, 15),
  estimate: { cached: true, notes: '', items: [] },
  estimate_error: null,
  mealie_url: 'https://mealie.example.org/g/home/r/airfryer-bruschetta',
});
const CURRY: MealieRecipe = {
  ...BRUSCHETTA,
  id: '69c8f77b-c501-4e4f-9ee2-c01ab249bdee',
  slug: 'linsen-curry',
  name: 'Linsen-Curry',
  image: false,
  servings: 4,
  mealie_servings: 4,
  servings_source: 'mealie',
  yield_text: '',
  nutrition_source: 'mealie',
  nutrients_total: total(1800, 86),
  nutrients_per_serving: total(450, 21.5),
  estimate: null,
  mealie_url: '',
};
const list = (items: MealieRecipe[]): MealieRecipeList => ({
  page: 1,
  per_page: 20,
  total: items.length,
  total_pages: 1,
  items,
});

beforeEach(() => {
  mealieState.enabled = true;
  api.searchMealieRecipes.mockImplementation(async (q: string) =>
    list([BRUSCHETTA, CURRY].filter((r) => r.name.toLowerCase().includes(q.toLowerCase()))),
  );
  api.getMealieRecipe.mockImplementation(async (slug: string) =>
    slug === CURRY.slug ? CURRY : BRUSCHETTA,
  );
  api.fetchMealieImage.mockResolvedValue('blob:mealie-image');
  const db = new SumlifeDb(USER);
  session = {
    userId: USER,
    db,
    repo: createRepoFactory(db, USER),
    engine: {} as DataSession['engine'],
    ai: new AiQueueProcessor(db, { isOnline: () => true }),
  };
});
afterEach(async () => {
  vi.clearAllMocks();
  session.ai.stop();
  session.db.close();
  await deleteUserDb(USER);
});

function renderPage(path = '/rezepte') {
  return render(
    <ToastProvider>
      <MemoryRouter initialEntries={[path]}>
        <RecipesPage />
      </MemoryRouter>
    </ToastProvider>,
  );
}

describe('Rezepte page (Mealie only, ADR-0089)', () => {
  it('shows only Mealie recipes: no tabs, no Vorlagen, no own foods', async () => {
    renderPage();
    expect(screen.getByRole('heading', { level: 1, name: 'Rezepte' })).toBeInTheDocument();
    expect(await screen.findByRole('list', { name: 'Rezepte aus Mealie' })).toBeInTheDocument();
    expect(screen.queryAllByRole('tab')).toHaveLength(0);
    expect(screen.queryByText(/Vorlage/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Lebensmittel/)).not.toBeInTheDocument();
  });

  it('explains that recipes come from Mealie when the server has no Mealie', () => {
    mealieState.enabled = false;
    renderPage();
    expect(screen.getByRole('heading', { level: 1, name: 'Rezepte' })).toBeInTheDocument();
    expect(screen.getByText('Rezepte kommen aus Mealie')).toBeInTheDocument();
    expect(screen.getByText(/MEALIE_URL/)).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Rezepte aus Mealie' })).not.toBeInTheDocument();
    expect(api.searchMealieRecipes).not.toHaveBeenCalled();
  });

  it('waits for the server answer instead of flashing the hint', () => {
    mealieState.enabled = undefined;
    renderPage();
    expect(screen.queryByText('Rezepte kommen aus Mealie')).not.toBeInTheDocument();
    expect(api.searchMealieRecipes).not.toHaveBeenCalled();
  });

  it('lists and searches recipes with their images', async () => {
    renderPage();
    const listEl = await screen.findByRole('list', { name: 'Rezepte aus Mealie' });
    const items = within(listEl).getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent('Airfryer-Bruschetta2 Portionen · 15 Minuten');
    expect(items[1]).toHaveTextContent('Linsen-Curry4 Port.');
    await waitFor(() =>
      expect(api.fetchMealieImage).toHaveBeenCalledWith(BRUSCHETTA.id, 'tiny', expect.anything()),
    );
    // only recipes with an image are fetched
    expect(api.fetchMealieImage.mock.calls.every(([id]) => id === BRUSCHETTA.id)).toBe(true);
    expect(screen.getByText('2 von 2 Rezepten')).toBeInTheDocument();

    const user = userEvent.setup();
    await user.type(screen.getByLabelText('Rezepte in Mealie suchen'), 'curry');
    await waitFor(() =>
      expect(api.searchMealieRecipes).toHaveBeenLastCalledWith('curry', 1, 20, expect.anything()),
    );
    await waitFor(() =>
      expect(
        within(screen.getByRole('list', { name: 'Rezepte aus Mealie' })).getAllByRole('listitem'),
      ).toHaveLength(1),
    );
  });

  it('shows the server message when Mealie is down and retries', async () => {
    api.searchMealieRecipes.mockRejectedValueOnce(
      new ClientResponseError({
        status: 502,
        response: {
          message: 'Mealie ist gerade nicht erreichbar. Bitte versuche es später erneut.',
        },
      }),
    );
    renderPage();
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Mealie ist gerade nicht erreichbar',
    );
    await userEvent.setup().click(screen.getByRole('button', { name: 'Erneut versuchen' }));
    expect(await screen.findByRole('list', { name: 'Rezepte aus Mealie' })).toBeInTheDocument();
  });

  it('opens a recipe, edits servings and portions and logs it as one local entry', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('button', { name: 'Airfryer-Bruschetta öffnen' }));
    const dialog = await screen.findByRole('dialog', { name: 'Airfryer-Bruschetta' });
    expect(await within(dialog).findByText('150 g Kirschtomaten')).toBeInTheDocument();
    expect(within(dialog).getByTestId('mealie-source')).toHaveTextContent('geschätzt (KI)');
    expect(within(dialog).getByTestId('mealie-nutrients')).toHaveTextContent('300 kcal');
    expect(within(dialog).getByRole('link', { name: 'In Mealie öffnen' })).toHaveAttribute(
      'href',
      BRUSCHETTA.mealie_url,
    );
    // the recipe made 3 portions, not 2 → 200 kcal per portion
    const servings = within(dialog).getByLabelText('Ergibt Portionen');
    await user.clear(servings);
    await user.type(servings, '3');
    expect(within(dialog).getByTestId('mealie-nutrients')).toHaveTextContent('200 kcal');
    const portions = within(dialog).getByLabelText('Gegessene Portionen');
    await user.clear(portions);
    await user.type(portions, '1,5');
    expect(within(dialog).getByTestId('mealie-total')).toHaveTextContent('300 kcal');
    fireEvent.change(within(dialog).getByLabelText('Datum'), { target: { value: '2026-12-07' } });
    fireEvent.change(within(dialog).getByLabelText('Uhrzeit'), { target: { value: '19:30' } });
    await user.click(within(dialog).getByRole('button', { name: 'Eintragen' }));

    expect(await screen.findByText('Airfryer-Bruschetta eingetragen.')).toBeInTheDocument();
    const entries = await session.repo('log_entries').byIndex('date', '2026-12-07');
    expect(entries).toHaveLength(1);
    const entry = entries[0]!;
    const expected = portionEntry(
      { name: 'Airfryer-Bruschetta', nutrients_per_serving: { ...total(200, 10), kj: 837 } },
      1.5,
      { date: '2026-12-07', logged_at: entry.logged_at },
    );
    expect(entry).toMatchObject({
      name: 'Airfryer-Bruschetta',
      quantity: 1.5,
      unit: 'serving',
      input_method: 'recipe',
      food: '',
    });
    expect(entry.nutrients.kcal).toBe(expected.nutrients.kcal);
    expect(entry.nutrients.protein_g).toBe(15);
    expect(new Date(entry.logged_at).getHours()).toBe(19);
    expect(logEntrySchema.parse(entry)).toBeTruthy();
    expect(api.getMealieRecipe).toHaveBeenCalledTimes(1);
  });

  it('labels Mealie values and blocks logging without nutrients', async () => {
    api.getMealieRecipe.mockResolvedValueOnce(CURRY).mockResolvedValueOnce({
      ...BRUSCHETTA,
      nutrition_source: null,
      nutrients_total: null,
      nutrients_per_serving: null,
      estimate: null,
      estimate_error: 'Die KI ist gerade nicht erreichbar. Bitte versuche es später erneut.',
    });
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('button', { name: 'Linsen-Curry öffnen' }));
    let dialog = await screen.findByRole('dialog', { name: 'Linsen-Curry' });
    expect(await within(dialog).findByTestId('mealie-source')).toHaveTextContent(
      'Nährwerte aus Mealie',
    );
    expect(within(dialog).getByTestId('mealie-nutrients')).toHaveTextContent('450 kcal');
    expect(within(dialog).queryByRole('link', { name: 'In Mealie öffnen' })).toBeNull();
    await user.click(within(dialog).getByRole('button', { name: 'Abbrechen' }));

    await user.click(screen.getByRole('button', { name: 'Airfryer-Bruschetta öffnen' }));
    dialog = await screen.findByRole('dialog', { name: 'Airfryer-Bruschetta' });
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'Die KI ist gerade nicht erreichbar',
    );
    expect(within(dialog).getByRole('button', { name: 'Eintragen' })).toBeDisabled();
    // retry asks the server again (default mock answers with nutrients)
    await user.click(within(dialog).getByRole('button', { name: 'Erneut versuchen' }));
    expect(await within(dialog).findByTestId('mealie-source')).toHaveTextContent('geschätzt (KI)');
    expect(within(dialog).getByRole('button', { name: 'Eintragen' })).toBeEnabled();
  });
});
