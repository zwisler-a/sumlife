import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as SessionModule from '../../data/session';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { addDays, combineDateTime, emptyNutrients, timeOfDay, toLocalDate } from '@sumlife/shared';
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

async function seedDay() {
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
  // logged out of order on purpose: the list sorts by time
  for (const [name, kcal, time] of [
    ['Suppe', 250, '19:05'],
    ['Haferflocken', 300, '07:30'],
    ['Apfel', 80, '15:45'],
    ['Banane', 100, '07:40'],
  ] as const) {
    await session.repo('log_entries').put(
      logEntryInput({
        date: today,
        logged_at: combineDateTime(today, time),
        name,
        nutrients: { ...emptyNutrients(), kcal },
      }),
    );
  }
  return { session, today };
}

const rowTexts = () =>
  within(screen.getByTestId('day-entries'))
    .getAllByTestId('day-entry')
    .map((li) => `${within(li).getByTestId('day-entry-time').textContent} ${li.textContent}`);

describe('Heute: one chronological list (LOG-4)', () => {
  it('shows every entry of the day sorted by time, with its time, in one list', async () => {
    await seedDay();
    renderToday();
    const list = await screen.findByTestId('day-entries');
    await within(list).findByText('Suppe');
    const times = within(list)
      .getAllByTestId('day-entry-time')
      .map((el) => el.textContent);
    expect(times).toEqual(['07:30', '07:40', '15:45', '19:05']);
    expect(rowTexts().map((r) => r.split(' ')[0])).toEqual(times);
    const names = within(list)
      .getAllByRole('button', { name: /bearbeiten$/ })
      .map((b) => b.textContent);
    expect(names).toEqual(['Haferflocken', 'Banane', 'Apfel', 'Suppe']);
    // one list holds the whole day
    expect(screen.getAllByTestId('day-entry')).toHaveLength(4);
  });

  it('shows an empty day with a single add button', async () => {
    renderToday();
    const list = await screen.findByTestId('day-entries');
    expect(within(list).getByText('Noch nichts eingetragen.')).toBeInTheDocument();
    expect(within(list).getByRole('button', { name: 'Eintragen' })).toBeInTheDocument();
    expect(within(list).queryByRole('button', { name: 'Auswählen' })).toBeNull();
  });
});

describe('Heute: selection mode', () => {
  it('copies only the selected entries to another date, keeping their times (LOG-6)', async () => {
    const { session, today } = await seedDay();
    const user = userEvent.setup();
    renderToday();
    const list = await screen.findByTestId('day-entries');
    await within(list).findByText('Suppe');

    await user.click(within(list).getByRole('button', { name: 'Auswählen' }));
    await user.click(within(list).getByLabelText('Banane um 07:40 auswählen'));
    await user.click(within(list).getByLabelText('Suppe um 19:05 auswählen'));
    const toolbar = within(list).getByRole('toolbar', { name: 'Aktionen für die Auswahl' });
    expect(within(toolbar).getByTestId('selection-count')).toHaveTextContent('2 ausgewählt');
    await user.click(within(toolbar).getByRole('button', { name: 'Kopieren' }));

    const dialog = await screen.findByRole('dialog', { name: '2 Einträge kopieren' });
    const target = addDays(today, 1);
    expect(within(dialog).getByLabelText('Zieldatum')).toHaveValue(target);
    await user.click(within(dialog).getByRole('button', { name: 'Kopieren' }));

    await waitFor(async () => {
      const copied = await session.repo('log_entries').byIndex('date', target);
      expect(
        copied
          .sort((a, b) => a.logged_at - b.logged_at)
          .map((e) => [e.name, timeOfDay(e.logged_at), e.input_method]),
      ).toEqual([
        ['Banane', '07:40', 'copy'],
        ['Suppe', '19:05', 'copy'],
      ]);
    });
    // selection mode ends after the action
    expect(within(list).queryByRole('toolbar')).toBeNull();
  });

  it('selects all entries at once and can clear the selection', async () => {
    await seedDay();
    const user = userEvent.setup();
    renderToday();
    const list = await screen.findByTestId('day-entries');
    await within(list).findByText('Suppe');
    await user.click(within(list).getByRole('button', { name: 'Auswählen' }));
    const toolbar = within(list).getByRole('toolbar');
    expect(within(toolbar).getByRole('button', { name: 'Kopieren' })).toBeDisabled();
    await user.click(within(toolbar).getByRole('button', { name: 'Alle auswählen' }));
    expect(within(toolbar).getByTestId('selection-count')).toHaveTextContent('4 ausgewählt');
    await user.click(within(toolbar).getByRole('button', { name: 'Auswahl aufheben' }));
    expect(within(toolbar).getByTestId('selection-count')).toHaveTextContent('0 ausgewählt');
    await user.click(within(list).getByRole('button', { name: 'Fertig' }));
    expect(within(list).queryByRole('checkbox')).toBeNull();
  });

  it('copies the whole day with "Tag kopieren"', async () => {
    const { session, today } = await seedDay();
    const user = userEvent.setup();
    renderToday();
    await within(await screen.findByTestId('day-entries')).findByText('Suppe');
    await user.click(screen.getByRole('button', { name: 'Tag kopieren' }));
    const dialog = await screen.findByRole('dialog', { name: 'Tag kopieren' });
    await user.click(within(dialog).getByRole('button', { name: 'Kopieren' }));
    const target = addDays(today, 1);
    await waitFor(async () => {
      expect(await session.repo('log_entries').byIndex('date', target)).toHaveLength(4);
    });
  });
});

describe('Heute: save selected entries as a Vorlage (DB-5)', () => {
  it('saves the selected foods, in time order, under a name', async () => {
    const { session } = await seedDay();
    const user = userEvent.setup();
    renderToday();
    const list = await screen.findByTestId('day-entries');
    await within(list).findByText('Suppe');

    await user.click(within(list).getByRole('button', { name: 'Auswählen' }));
    // picked in reverse order; the Vorlage keeps the time order
    await user.click(within(list).getByLabelText('Banane um 07:40 auswählen'));
    await user.click(within(list).getByLabelText('Haferflocken um 07:30 auswählen'));
    await user.click(within(list).getByRole('button', { name: 'Als Vorlage speichern' }));

    const dialog = await screen.findByRole('dialog', { name: 'Als Vorlage speichern' });
    const included = within(dialog).getByRole('region', { name: 'Enthaltene Einträge' });
    expect(within(included).getByText(/Haferflocken/)).toBeInTheDocument();
    expect(within(included).getByText(/Banane/)).toBeInTheDocument();
    expect(within(included).queryByText(/Suppe/)).toBeNull();
    expect(within(dialog).queryByLabelText('Mahlzeit')).toBeNull();

    await user.clear(within(dialog).getByLabelText('Name'));
    await user.type(within(dialog).getByLabelText('Name'), 'Müsli-Start');
    await user.click(within(dialog).getByRole('button', { name: 'Vorlage speichern' }));

    await screen.findByText('Vorlage gespeichert.');
    await waitFor(async () => {
      const templates = await session.repo('meal_templates').query();
      expect(templates).toHaveLength(1);
      expect(templates[0]!.name).toBe('Müsli-Start');
      expect(templates[0]).not.toHaveProperty('meal');
      expect(templates[0]!.items.map((i) => i.name)).toEqual(['Haferflocken', 'Banane']);
    });
  });

  it('requires a name', async () => {
    await seedDay();
    const user = userEvent.setup();
    renderToday();
    const list = await screen.findByTestId('day-entries');
    await within(list).findByText('Suppe');
    await user.click(within(list).getByRole('button', { name: 'Auswählen' }));
    await user.click(within(list).getByLabelText('Apfel um 15:45 auswählen'));
    await user.click(within(list).getByRole('button', { name: 'Als Vorlage speichern' }));
    const dialog = await screen.findByRole('dialog', { name: 'Als Vorlage speichern' });
    await user.clear(within(dialog).getByLabelText('Name'));
    await user.click(within(dialog).getByRole('button', { name: 'Vorlage speichern' }));
    expect(await within(dialog).findByText('Bitte gib einen Namen ein.')).toBeInTheDocument();
  });
});

describe('Heute: entries grouped per logging action (ADR-0075)', () => {
  async function seedGroups() {
    const session = sessionManager().get()!;
    const today = toLocalDate();
    const at = combineDateTime(today, '12:30');
    for (const [name, kcal] of [
      ['Reis', 350],
      ['Hähnchen', 250],
      ['Brokkoli', 40],
    ] as const) {
      await session.repo('log_entries').put(
        logEntryInput({
          date: today,
          logged_at: at,
          name,
          input_method: 'photo',
          nutrients: { ...emptyNutrients(), kcal },
        }),
      );
    }
    // a search entry in the same minute stays its own row
    await session
      .repo('log_entries')
      .put(logEntryInput({ date: today, logged_at: at, name: 'Wasser', input_method: 'search' }));
    return { session, today };
  }

  it('shows one row per photo with names, count and total kcal; expands to the items', async () => {
    await seedGroups();
    const user = userEvent.setup();
    renderToday();
    const list = await screen.findByTestId('day-entries');
    const group = await within(list).findByTestId('day-group');
    expect(group).toHaveAttribute('data-count', '3');
    expect(group).toHaveTextContent('Reis, Hähnchen, Brokkoli');
    expect(group).toHaveTextContent('Foto · 3 Zutaten');
    expect(within(group).getByTestId('day-group-kcal')).toHaveTextContent('640 kcal');
    // collapsed: the items are not listed; the separate search entry is
    expect(within(group).queryByRole('button', { name: 'Reis bearbeiten' })).toBeNull();
    expect(within(list).getByRole('button', { name: 'Wasser bearbeiten' })).toBeInTheDocument();
    expect(screen.getByTestId('day-entries-count')).toHaveTextContent('2 Einträge');

    const toggle = within(group).getByRole('button', { name: /Reis, Hähnchen, Brokkoli/ });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(within(group).getAllByTestId('day-entry')).toHaveLength(3);
    expect(within(group).getByRole('button', { name: 'Reis bearbeiten' })).toBeInTheDocument();
  });

  it('selecting the group selects all its entries', async () => {
    await seedGroups();
    const user = userEvent.setup();
    renderToday();
    const list = await screen.findByTestId('day-entries');
    await within(list).findByTestId('day-group');
    await user.click(within(list).getByRole('button', { name: 'Auswählen' }));
    await user.click(within(list).getByLabelText('Reis, Hähnchen, Brokkoli um 12:30 auswählen'));
    expect(screen.getByTestId('selection-count')).toHaveTextContent('3 ausgewählt');
    await user.click(within(list).getByLabelText('Reis, Hähnchen, Brokkoli um 12:30 auswählen'));
    expect(screen.getByTestId('selection-count')).toHaveTextContent('0 ausgewählt');
  });
});
