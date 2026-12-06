import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as SessionModule from '../../data/session';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { emptyNutrients, toLocalDate } from '@sumlife/shared';
import { ToastProvider } from '../../components/ui';
import { AddSheetProvider } from '../../app/AddSheetContext';
import { sessionManager } from '../../data';
import { logEntryInput } from '../../data/testing';
import TodayPage from './TodayPage';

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

beforeEach(async () => {
  userNo += 1;
  await sessionManager().setUser(`todayuser${String(userNo).padStart(6, '0')}`);
});

afterEach(async () => {
  await sessionManager().setUser(null);
});

function renderToday() {
  return render(
    <ToastProvider>
      <AddSheetProvider>
        <MemoryRouter initialEntries={['/']}>
          <TodayPage />
        </MemoryRouter>
      </AddSheetProvider>
    </ToastProvider>,
  );
}

describe('save a meal from Heute (DB-5)', () => {
  it('offers "als Mahlzeit speichern" only on meals with entries and saves that meal', async () => {
    const session = sessionManager().get()!;
    const today = toLocalDate();
    await session.repo('targets').put({
      valid_from: '2020-01-01',
      kcal: 2000,
      protein_g: 120,
      carbs_g: 230,
      fat_g: 67,
      fibre_g: 30,
      day_type: 'all',
    });
    for (const [name, kcal, at] of [
      ['Haferflocken', 300, 1],
      ['Banane', 100, 2],
    ] as const) {
      await session.repo('log_entries').put(
        logEntryInput({
          date: today,
          meal: 'breakfast',
          logged_at: at,
          name,
          nutrients: { ...emptyNutrients(), kcal },
        }),
      );
    }
    await session
      .repo('log_entries')
      .put(logEntryInput({ date: today, meal: 'dinner', name: 'Suppe', logged_at: 3 }));

    const user = userEvent.setup();
    renderToday();
    const breakfast = await screen.findByTestId('meal-breakfast');
    await within(breakfast).findByText('Haferflocken');
    // empty meals have no save action
    expect(
      within(screen.getByTestId('meal-lunch')).queryByRole('button', {
        name: 'Mittagessen als Mahlzeit speichern',
      }),
    ).toBeNull();

    await user.click(
      within(breakfast).getByRole('button', { name: 'Frühstück als Mahlzeit speichern' }),
    );
    const dialog = await screen.findByRole('dialog', { name: 'Mahlzeit speichern' });
    expect(within(dialog).getByLabelText('Datum')).toHaveValue(today);
    expect(within(dialog).getByLabelText('Mahlzeit')).toHaveValue('breakfast');
    const included = within(dialog).getByRole('region', { name: 'Enthaltene Einträge' });
    await within(included).findByText(/Haferflocken/);
    expect(within(included).getByText(/Banane/)).toBeInTheDocument();
    expect(within(included).queryByText(/Suppe/)).toBeNull();

    await user.clear(within(dialog).getByLabelText('Name'));
    await user.type(within(dialog).getByLabelText('Name'), 'Mein Frühstück');
    await user.click(within(dialog).getByRole('button', { name: 'Als Mahlzeit speichern' }));

    await screen.findByText('Mahlzeit gespeichert.');
    await waitFor(async () => {
      const templates = await session.repo('meal_templates').query();
      expect(templates).toHaveLength(1);
      expect(templates[0]!.name).toBe('Mein Frühstück');
      expect(templates[0]!.meal).toBe('breakfast');
      expect(templates[0]!.items.map((i) => i.name)).toEqual(['Haferflocken', 'Banane']);
    });
  });
});
