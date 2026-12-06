import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { emptyNutrients, type LoggableFood } from '@sumlife/shared';
import { QuantityForm } from './QuantityForm';
import { QuickAddForm } from './QuickAddForm';
import { registerUnknownBarcodeFlow, unknownBarcodeFlow } from './extensions';
import { formatAmount, formatKcal } from './format';
import { aiLoggedMessage } from './data';

const quark: LoggableFood = {
  id: 'quark0000000001',
  name_de: 'Magerquark',
  base_unit: 'g',
  nutrients_per_100: { ...emptyNutrients(), kcal: 67, kj: 280, protein_g: 12, carbs_g: 4 },
  servings: [{ label: '1 Packung', grams: 250 }],
};

describe('QuantityForm', () => {
  it('previews nutrients live and submits quantity and an edited time, without a meal', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(
      <QuantityForm
        food={quark}
        initial={{ quantity: 200, unit: 'g' }}
        time="08:00"
        submitLabel="Hinzufügen"
        onSubmit={onSubmit}
      />,
    );
    const preview = screen.getByTestId('quantity-preview');
    expect(preview).toHaveTextContent('134 kcal');
    expect(preview).toHaveTextContent('24 g Eiweiß');

    await user.selectOptions(screen.getByLabelText('Einheit'), 'serving');
    expect(screen.getByLabelText('Menge')).toHaveValue('1');
    expect(preview).toHaveTextContent('168 kcal');
    expect(preview).toHaveTextContent('= 250 g');

    await user.selectOptions(screen.getByLabelText('Einheit'), 'g');
    expect(screen.getByLabelText('Menge')).toHaveValue('250');
    await user.clear(screen.getByLabelText('Menge'));
    await user.type(screen.getByLabelText('Menge'), '150,5');
    expect(preview).toHaveTextContent('101 kcal');

    // the only choice besides the unit is the time
    expect(screen.getAllByRole('combobox')).toHaveLength(1);
    expect(screen.getByLabelText('Uhrzeit')).toHaveValue('08:00');
    fireEvent.change(screen.getByLabelText('Uhrzeit'), { target: { value: '09:15' } });
    await user.click(screen.getByRole('button', { name: 'Hinzufügen' }));
    expect(onSubmit).toHaveBeenCalledWith({
      choice: { quantity: 150.5, unit: 'g', servingLabel: undefined },
      time: '09:15',
    });
  });

  it('refuses an empty quantity', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(
      <QuantityForm
        food={quark}
        initial={{ quantity: 100, unit: 'g' }}
        time="10:00"
        submitLabel="Hinzufügen"
        onSubmit={onSubmit}
      />,
    );
    await user.clear(screen.getByLabelText('Menge'));
    await user.click(screen.getByRole('button', { name: 'Hinzufügen' }));
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getAllByText('Bitte gib eine Menge größer als 0 ein.').length).toBeGreaterThan(0);
  });
});

describe('QuantityForm focus (ADR-0068)', () => {
  it('focuses and selects the Menge field on mount when asked, so typing replaces it', async () => {
    const user = userEvent.setup();
    render(
      <QuantityForm
        food={quark}
        initial={{ quantity: 200, unit: 'g' }}
        time="08:00"
        submitLabel="Hinzufügen"
        onSubmit={vi.fn()}
        autoFocusAmount
      />,
    );
    const amount = screen.getByLabelText('Menge');
    expect(amount).toHaveFocus();
    await user.keyboard('150');
    expect(amount).toHaveValue('150');
  });

  it('leaves focus alone by default (the dialog sets it, e.g. in the edit sheet)', () => {
    render(
      <QuantityForm
        food={quark}
        initial={{ quantity: 200, unit: 'g' }}
        time="08:00"
        submitLabel="Hinzufügen"
        onSubmit={vi.fn()}
      />,
    );
    expect(screen.getByLabelText('Menge')).not.toHaveFocus();
  });
});

describe('QuickAddForm', () => {
  it('requires calories and passes optional macros', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<QuickAddForm time="15:00" onSubmit={onSubmit} />);
    await user.click(screen.getByRole('button', { name: 'Eintragen' }));
    expect(screen.getByText('Bitte gib die Kalorien ein.')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Kalorien'), '300');
    await user.type(screen.getByLabelText('Fett'), '12,5');
    await user.click(screen.getByRole('button', { name: 'Eintragen' }));
    expect(onSubmit).toHaveBeenCalledWith({
      input: { kcal: 300, protein_g: null, carbs_g: null, fat_g: 12.5 },
      name: 'Schnelleintrag',
      time: '15:00',
    });
  });
});

describe('unknown barcode flows', () => {
  it('prefers the label photo flow over the custom food form', () => {
    expect(unknownBarcodeFlow()).toBeNull();
    const custom = registerUnknownBarcodeFlow({ kind: 'custom-food', render: () => null });
    expect(unknownBarcodeFlow()?.kind).toBe('custom-food');
    const photo = registerUnknownBarcodeFlow({ kind: 'label-photo', render: () => null });
    expect(unknownBarcodeFlow()?.kind).toBe('label-photo');
    photo();
    custom();
    expect(unknownBarcodeFlow()).toBeNull();
  });
});

describe('formatting', () => {
  it('formats amounts and kcal in German', () => {
    expect(formatAmount(1.5, 'serving')).toBe('1,5 Portion');
    expect(formatAmount(2, 'piece')).toBe('2 Stück');
    expect(formatKcal(1234.6)).toBe('1.235 kcal');
  });
});

describe('aiLoggedMessage', () => {
  it('names a single entry and counts several', () => {
    expect(aiLoggedMessage([{ name: 'Apfel' }])).toBe('Apfel eingetragen');
    expect(aiLoggedMessage([{ name: 'Apfel' }, { name: 'Brot' }])).toBe('2 Einträge gespeichert');
  });
});
