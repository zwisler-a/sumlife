import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { computeTargets } from '@sumlife/shared';
import { AppProviders } from '../../app/providers';
import { routeTree } from '../../app/router';
import { pb } from '../../api/pocketbase';
import { mockNoProfile, resetSession, signInForTest } from '../../test/auth';
import { isOnboardedCached } from '../auth/session';

function renderAt(path: string) {
  const router = createMemoryRouter(routeTree, { initialEntries: [path] });
  render(
    <AppProviders>
      <RouterProvider router={router} />
    </AppProviders>,
  );
  return router;
}

/** Records every create() call per collection and echoes the body back as the record. */
function mockCreates() {
  const calls: Record<string, Record<string, unknown>[]> = {};
  for (const name of ['targets', 'weight_entries', 'reminders', 'profiles']) {
    vi.spyOn(pb.collection(name), 'create').mockImplementation(async (body) => {
      const record = { ...(body as Record<string, unknown>), collectionName: name };
      (calls[name] ??= []).push(record);
      return record as never;
    });
  }
  return calls;
}

afterEach(() => {
  resetSession();
});

describe('onboarding', () => {
  it('names the goal choices by the step heading without repeating it', async () => {
    mockNoProfile();
    signInForTest({ onboarded: false });
    renderAt('/onboarding');

    await screen.findByRole('heading', { level: 2, name: 'Was ist dein Ziel?' });
    // the question is shown once (as the h2), not again as a visible legend
    expect(screen.getAllByText('Was ist dein Ziel?')).toHaveLength(1);
    const group = screen.getByRole('group', { name: 'Was ist dein Ziel?' });
    expect(group.querySelector('legend')).toBeNull();
    expect(within(group).getAllByRole('radio')).toHaveLength(4);
  });

  it('walks through all steps and saves profile, targets, weight and reminders', async () => {
    mockNoProfile();
    const calls = mockCreates();
    const userId = signInForTest({ onboarded: false });
    const router = renderAt('/onboarding');
    const user = userEvent.setup();

    // step 1: goal (required)
    await screen.findByRole('heading', { level: 2, name: 'Was ist dein Ziel?' });
    await user.click(screen.getByRole('button', { name: 'Weiter' }));
    expect(screen.getByText('Bitte füll dieses Feld aus.')).toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: /Abnehmen/ }));
    await user.click(screen.getByRole('button', { name: 'Weiter' }));

    // step 2: body data with German required errors
    await screen.findByRole('heading', { level: 2, name: 'Ein paar Angaben zu dir' });
    await user.click(screen.getByRole('button', { name: 'Weiter' }));
    expect(screen.getAllByText('Bitte füll dieses Feld aus.')).toHaveLength(4);
    await user.type(screen.getByLabelText('Alter'), '30');
    await user.click(screen.getByRole('radio', { name: 'Männlich' }));
    await user.type(screen.getByLabelText('Größe'), '180');
    await user.type(screen.getByLabelText('Aktuelles Gewicht'), '80');
    await user.selectOptions(screen.getByLabelText('Aktivität im Alltag'), 'moderate');
    await user.selectOptions(screen.getByLabelText('Tempo'), '0.5');
    await user.type(screen.getByLabelText('Zielgewicht (optional)'), '75');
    await user.click(screen.getByRole('button', { name: 'Weiter' }));

    // step 3: computed targets
    await screen.findByRole('heading', { level: 2, name: 'Deine Tagesziele' });
    const expected = computeTargets({
      sex: 'male',
      age: 30,
      heightCm: 180,
      weightKg: 80,
      activity: 'moderate',
      goal: 'lose',
      paceKgWeek: 0.5,
    });
    expect(screen.getByLabelText('Kalorien')).toHaveValue(String(expected.kcal));
    expect(screen.getByLabelText('Eiweiß')).toHaveValue(String(expected.protein_g));
    expect(screen.getByTestId('targets-breakdown')).toHaveTextContent('Grundumsatz 1.780 kcal');
    await user.click(screen.getByRole('button', { name: 'Weiter' }));

    // step 4: preferences
    await screen.findByRole('heading', { level: 2, name: 'Erinnerungen und Anzeige' });
    const calories = screen.getByRole('switch', { name: 'Kalorien anzeigen' });
    expect(calories).toBeChecked();
    await user.click(calories);
    await user.click(screen.getByRole('button', { name: 'Weiter' }));

    // step 5: install + finish
    const step = await screen.findByRole('region', { name: 'Sumlife installieren' });
    expect(within(step).getByText(/Browsermenü/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Los geht’s' }));

    await screen.findByRole('heading', { level: 1, name: 'Heute' });
    expect(router.state.location.pathname).toBe('/');
    expect(isOnboardedCached(userId)).toBe(true);

    expect(calls.targets).toHaveLength(1);
    expect(calls.targets![0]).toMatchObject({
      owner: userId,
      kcal: expected.kcal,
      protein_g: expected.protein_g,
      carbs_g: expected.carbs_g,
      fat_g: expected.fat_g,
      fibre_g: 30,
      day_type: 'all',
      deleted: false,
    });
    expect(calls.targets![0]!.id).toMatch(/^[a-z0-9]{15}$/);
    expect(calls.weight_entries![0]).toMatchObject({ weight_kg: 80, source: 'manual' });
    expect(calls.reminders!.map((r) => [r.label, r.local_time, r.enabled])).toEqual([
      ['', '08:00', true],
      ['', '12:30', true],
      ['', '18:30', true],
    ]);
    expect(calls.reminders![0]).not.toHaveProperty('meal');
    expect(calls.profiles![0]).toMatchObject({
      owner: userId,
      goal: 'lose',
      sex: 'male',
      height_cm: 180,
      activity: 'moderate',
      pace_kg_week: 0.5,
      target_weight_kg: 75,
      show_calories: false,
      onboarded: true,
    });
  });

  it('asks to fill empty body fields and clears each error when its field changes', async () => {
    mockNoProfile();
    signInForTest({ onboarded: false });
    renderAt('/onboarding');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('radio', { name: /Abnehmen/ }));
    await user.click(screen.getByRole('button', { name: 'Weiter' }));
    await screen.findByRole('heading', { level: 2, name: 'Ein paar Angaben zu dir' });

    // empty submit: every required field asks to be filled, none shows a range message
    await user.click(screen.getByRole('button', { name: 'Weiter' }));
    expect(screen.getAllByText('Bitte füll dieses Feld aus.')).toHaveLength(4);
    expect(screen.queryByText(/zwischen/)).not.toBeInTheDocument();
    expect(screen.getByLabelText('Alter')).toHaveAttribute('aria-invalid', 'true');

    // each change clears only that field's error, without pressing Weiter again
    await user.type(screen.getByLabelText('Alter'), '30');
    expect(screen.getAllByText('Bitte füll dieses Feld aus.')).toHaveLength(3);
    expect(screen.getByLabelText('Alter')).not.toHaveAttribute('aria-invalid', 'true');
    await user.click(screen.getByRole('radio', { name: 'Weiblich' }));
    expect(screen.getAllByText('Bitte füll dieses Feld aus.')).toHaveLength(2);
    await user.type(screen.getByLabelText('Größe'), '170');
    await user.type(screen.getByLabelText('Aktuelles Gewicht'), '65');
    expect(screen.queryAllByRole('alert')).toHaveLength(0);

    // an entered but out-of-range value gets the range message, cleared on edit
    await user.clear(screen.getByLabelText('Alter'));
    await user.type(screen.getByLabelText('Alter'), '5');
    await user.click(screen.getByRole('button', { name: 'Weiter' }));
    expect(screen.getByText('Bitte gib einen Wert zwischen 14 und 110 ein.')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Alter'), '0');
    expect(screen.queryByText(/zwischen/)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Weiter' }));
    await screen.findByRole('heading', { level: 2, name: 'Deine Tagesziele' });
  });

  it('shows the safety-floor note when the target is raised', async () => {
    mockNoProfile();
    signInForTest({ onboarded: false });
    renderAt('/onboarding');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('radio', { name: /Abnehmen/ }));
    await user.click(screen.getByRole('button', { name: 'Weiter' }));
    await user.type(screen.getByLabelText('Alter'), '70');
    await user.click(screen.getByRole('radio', { name: 'Weiblich' }));
    await user.type(screen.getByLabelText('Größe'), '150');
    await user.type(screen.getByLabelText('Aktuelles Gewicht'), '48');
    await user.selectOptions(screen.getByLabelText('Aktivität im Alltag'), 'sedentary');
    await user.selectOptions(screen.getByLabelText('Tempo'), '1');
    await user.click(screen.getByRole('button', { name: 'Weiter' }));
    expect(await screen.findByLabelText('Kalorien')).toHaveValue('1200');
    expect(screen.getByRole('note')).toHaveTextContent('nicht weniger als 1.200 kcal');
  });

  it('redirects signed-out visitors to the login', async () => {
    const router = renderAt('/onboarding');
    await screen.findByRole('heading', { level: 1, name: 'Anmelden' });
    expect(router.state.location.pathname).toBe('/login');
  });
});
