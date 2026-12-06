import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { emptyNutrients, type CustomFoodDraft } from '@sumlife/shared';
import { SumlifeDb, createRepoFactory, deleteUserDb, type RepoFactory } from '../../data';
import {
  CUSTOM_FOOD_NEW_PATH,
  customFoodFormLocation,
  isValidBarcodeInput,
  ownFoods,
  saveCustomFood,
} from './actions';
import { CustomFoodForm } from './CustomFoodForm';

const USER = 'fooduser0000001';

describe('custom food actions', () => {
  let db: SumlifeDb;
  let repo: RepoFactory;
  beforeEach(() => {
    db = new SumlifeDb(USER);
    repo = createRepoFactory(db, USER);
  });
  afterEach(async () => {
    db.close();
    await deleteUserDb(USER);
  });

  const draft = (patch: Partial<CustomFoodDraft> = {}): CustomFoodDraft => {
    const location = customFoodFormLocation({
      label: {
        name_de: 'Skyr',
        base_unit: 'g',
        nutrients_per_100: { ...emptyNutrients(), kcal: 63, protein_g: 11, carbs_g: 4 },
      },
    });
    return { ...location.state.prefill!, ...patch };
  };

  it('creates an own food with normalised barcode and updates it in place', async () => {
    const created = await saveCustomFood(repo, draft({ barcode: '036000291452' })); // UPC-A
    expect(created).toMatchObject({
      owner: USER,
      source: 'user',
      name_de: 'Skyr',
      barcode: '0036000291452',
      base_unit: 'g',
    });
    expect(created.nutrients_per_100.kj).toBeCloseTo(263.6, 1);

    const updated = await saveCustomFood(
      repo,
      draft({ name_de: 'Skyr Natur', barcode: '' }),
      created.id,
    );
    expect(updated.id).toBe(created.id);
    expect(updated.barcode).toBe('');
    expect(updated.allergens).toBeNull();

    expect((await ownFoods(repo('foods'), USER)).map((f) => f.name_de)).toEqual(['Skyr Natur']);
    // flags from the form are stored, and unticking all of them clears them again
    const flagged = await saveCustomFood(
      repo,
      draft({ name_de: 'Skyr Natur', allergens: ['milch'], diet_flags: ['vegetarisch'] }),
      created.id,
    );
    expect(flagged).toMatchObject({ allergens: ['milch'], diet_flags: ['vegetarisch'] });
    const cleared = await saveCustomFood(
      repo,
      draft({ name_de: 'Skyr Natur', allergens: [], diet_flags: [] }),
      created.id,
    );
    expect(cleared).toMatchObject({ allergens: null, diet_flags: null });
  });

  it('lists only the user’s own foods (not cached catalog foods)', async () => {
    await saveCustomFood(repo, draft());
    await repo('foods').cache({
      id: 'catalog00000001',
      owner: '',
      modified_at: 1,
      deleted: false,
      source: 'usda',
      source_id: '1',
      barcode: '',
      name_de: 'Apfel',
      brand: '',
      base_unit: 'g',
      nutrients_per_100: emptyNutrients(),
      servings: null,
      allergens: null,
      diet_flags: null,
      image_url: '',
      verified: true,
      search_text: 'apfel',
    });
    expect((await ownFoods(repo('foods'), USER)).map((f) => f.name_de)).toEqual(['Skyr']);
  });
});

describe('prefill API', () => {
  it('opens the form prefilled from a label result', () => {
    const { pathname, state } = customFoodFormLocation({
      label: {
        name_de: 'Müsliriegel',
        brand: 'Knusper',
        base_unit: 'g',
        nutrients_per_100: { ...emptyNutrients(), kcal: 420, fat_g: 15, carbs_g: 60 },
        servings: [{ label: '1 Riegel', grams: 25 }],
      },
      barcode: '4006381333931',
      returnTo: '/',
    });
    expect(pathname).toBe(CUSTOM_FOOD_NEW_PATH);
    expect(state.fromLabel).toBe(true);
    expect(state.returnTo).toBe('/');
    expect(state.prefill).toMatchObject({
      name_de: 'Müsliriegel',
      brand: 'Knusper',
      barcode: '4006381333931',
      servings: [{ label: '1 Riegel', grams: 25 }],
    });
    expect(state.prefill!.nutrients.kcal).toBe(420);
  });

  it('opens the form with only a barcode (unknown product)', () => {
    const { state } = customFoodFormLocation({ barcode: '4006381333931' });
    expect(state.fromLabel).toBeUndefined();
    expect(state.prefill?.barcode).toBe('4006381333931');
    expect(state.prefill?.name_de).toBe('');
    expect(state.prefill?.nutrients.kcal).toBeNull();
  });

  it('validates barcode input', () => {
    expect(isValidBarcodeInput('4006381333931')).toBe(true);
    expect(isValidBarcodeInput('4006381333932')).toBe(false);
  });
});

describe('CustomFoodForm', () => {
  it('shows German validation errors and does not submit invalid data', async () => {
    const onSubmit = vi.fn();
    const user = userEvent.setup();
    render(<CustomFoodForm onSubmit={onSubmit} />);
    await user.type(screen.getByLabelText('Kohlenhydrate'), '10');
    await user.type(screen.getByLabelText('davon Zucker'), '20');
    await user.click(screen.getByRole('button', { name: 'Lebensmittel speichern' }));
    expect(screen.getByText('Bitte gib einen Namen ein.')).toBeInTheDocument();
    expect(screen.getByText('Bitte gib den Brennwert in kcal oder kJ ein.')).toBeInTheDocument();
    expect(
      screen.getByText('„davon“-Werte dürfen nicht größer sein als der Gesamtwert.'),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Name')).toHaveFocus();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('submits a filled draft with servings in German decimals', async () => {
    const onSubmit = vi.fn();
    const user = userEvent.setup();
    render(<CustomFoodForm onSubmit={onSubmit} />);
    await user.type(screen.getByLabelText('Name'), 'Hafermilch');
    await user.selectOptions(screen.getByLabelText('Angaben pro'), 'ml');
    expect(screen.getByRole('heading', { name: 'Nährwerte pro 100 ml' })).toBeInTheDocument();
    await user.type(screen.getByLabelText('Energie (kJ)'), '196');
    await user.type(screen.getByLabelText('Fett'), '1,5');
    await user.type(screen.getByLabelText('Salz'), '0,09');
    await user.click(screen.getByRole('button', { name: 'Portion hinzufügen' }));
    await user.type(screen.getByLabelText('Bezeichnung der Portion 1'), '1 Glas');
    await user.type(screen.getByLabelText('Menge der Portion 1'), '200');
    await user.click(screen.getByRole('button', { name: 'Lebensmittel speichern' }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
    const submitted = onSubmit.mock.calls[0]![0] as CustomFoodDraft;
    expect(submitted).toMatchObject({
      name_de: 'Hafermilch',
      base_unit: 'ml',
      servings: [{ label: '1 Glas', grams: 200 }],
    });
    expect(submitted.nutrients).toMatchObject({ kj: 196, fat_g: 1.5, salt_g: 0.09, kcal: null });
  });

  it('lets the user tick allergens and diet flags (NUT-7)', async () => {
    const onSubmit = vi.fn();
    const user = userEvent.setup();
    const { state } = customFoodFormLocation({
      label: {
        name_de: 'Vollmilchschokolade',
        base_unit: 'g',
        nutrients_per_100: { ...emptyNutrients(), kcal: 535, fat_g: 31, carbs_g: 57 },
        allergens: ['milch', 'soja'],
      },
    });
    render(<CustomFoodForm initial={state.prefill} fromLabel onSubmit={onSubmit} />);
    // label prefill ticks the allergens it read
    expect(screen.getByRole('checkbox', { name: 'Milch' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Soja' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'vegan' })).not.toBeChecked();
    await user.click(screen.getByRole('checkbox', { name: 'Soja' }));
    await user.click(screen.getByRole('checkbox', { name: 'Schalenfrüchte' }));
    await user.click(screen.getByRole('checkbox', { name: 'vegetarisch' }));
    await user.click(screen.getByRole('button', { name: 'Lebensmittel speichern' }));
    const submitted = onSubmit.mock.calls[0]![0] as CustomFoodDraft;
    expect(submitted.allergens).toEqual(['milch', 'schalenfruechte']);
    expect(submitted.diet_flags).toEqual(['vegetarisch']);
  });

  it('shows label prefill with a hint and lets servings be removed', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    const { state } = customFoodFormLocation({
      label: {
        name_de: 'Proteinriegel',
        base_unit: 'g',
        nutrients_per_100: { ...emptyNutrients(), kcal: 380, protein_g: 30 },
        servings: [{ label: '1 Riegel', grams: 45 }],
      },
    });
    render(<CustomFoodForm initial={state.prefill} fromLabel onSubmit={onSubmit} />);
    expect(screen.getByText('Werte vom Etikett übernommen – bitte prüfe sie.')).toBeInTheDocument();
    expect(screen.getByLabelText('Name')).toHaveValue('Proteinriegel');
    expect(screen.getByLabelText('Energie (kcal)')).toHaveValue('380');
    expect(screen.getByLabelText('Bezeichnung der Portion 1')).toHaveValue('1 Riegel');
    await user.click(screen.getByRole('button', { name: 'Portion 1 entfernen' }));
    expect(screen.queryByLabelText('Bezeichnung der Portion 1')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Lebensmittel speichern' }));
    expect((onSubmit.mock.calls[0]![0] as CustomFoodDraft).servings).toEqual([]);
  });
});
