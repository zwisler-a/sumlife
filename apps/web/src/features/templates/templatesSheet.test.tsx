// Vorlagen in the add sheet (ADR-0089): listed in the Zuletzt tab, one tap logs them at the
// sheet's date and time (with undo), the pencil opens rename and delete (with undo).
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as SessionModule from '../../data/session';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { emptyNutrients, timeOfDay, toLocalDate, type NutrientSet } from '@sumlife/shared';
import { ToastProvider } from '../../components/ui';
import { AddSheetProvider, useAddSheet } from '../../app/AddSheetContext';
import { AddSheet } from '../logging/AddSheet';
import { sessionManager } from '../../data';
import { logEntryInput } from '../../data/testing';
import { saveTemplate } from './actions';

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
  await sessionManager().setUser(`tplsheetuser${String(userNo).padStart(3, '0')}`);
});
afterEach(async () => {
  await sessionManager().setUser(null);
});

const n = (kcal: number): NutrientSet => ({ ...emptyNutrients(), kcal, kj: kcal * 4.184 });

async function seedTemplate(name = 'Frühstück') {
  const session = sessionManager().get()!;
  const logs = session.repo('log_entries');
  const entries = [
    await logs.put(logEntryInput({ name: 'Brot', logged_at: 1, nutrients: n(120) })),
    await logs.put(logEntryInput({ name: 'Kaffee', logged_at: 2, nutrients: n(40) })),
  ];
  const template = await saveTemplate(session.repo, { name, entries });
  for (const e of entries) await logs.softDelete(e.id);
  return template;
}

function Opener() {
  const sheet = useAddSheet();
  return (
    <button type="button" onClick={() => sheet.open({ tab: 'recent' })}>
      Öffnen
    </button>
  );
}

async function openSheet() {
  render(
    <ToastProvider>
      <AddSheetProvider>
        <MemoryRouter initialEntries={['/']}>
          <Opener />
          <AddSheet />
        </MemoryRouter>
      </AddSheetProvider>
    </ToastProvider>,
  );
  await userEvent.click(screen.getByRole('button', { name: 'Öffnen' }));
  const sheet = screen.getByRole('dialog', { name: 'Hinzufügen' });
  expect(within(sheet).getByRole('tab', { name: 'Zuletzt' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  return sheet;
}

const templates = async () =>
  (await sessionManager().get()!.repo('meal_templates').query()).map((t) => t.name);
const todaysEntries = () =>
  sessionManager().get()!.repo('log_entries').byIndex('date', toLocalDate());

describe('Vorlagen in the add sheet (ADR-0089)', () => {
  it('explains how to save one when there is none', async () => {
    const sheet = await openSheet();
    const section = within(sheet).getByRole('region', { name: 'Vorlagen' });
    expect(
      await within(section).findByText(/Als Vorlage speichern/, { exact: false }),
    ).toBeInTheDocument();
  });

  it('logs a Vorlage with one tap at the sheet time, with undo', async () => {
    await seedTemplate();
    const user = userEvent.setup();
    const sheet = await openSheet();
    fireEvent.change(within(sheet).getByLabelText('Uhrzeit'), { target: { value: '07:30' } });
    const section = within(sheet).getByRole('region', { name: 'Vorlagen' });
    expect(await within(section).findByText('2 Lebensmittel · 160 kcal')).toBeInTheDocument();
    await user.click(within(section).getByRole('button', { name: 'Vorlage Frühstück eintragen' }));

    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Hinzufügen' })).toBeNull());
    expect(screen.getByText('Frühstück eingetragen.')).toBeInTheDocument();
    const logged = await todaysEntries();
    expect(logged.map((e) => [e.name, timeOfDay(e.logged_at), e.input_method]).sort()).toEqual([
      ['Brot', '07:30', 'template'],
      ['Kaffee', '07:30', 'template'],
    ]);

    await user.click(screen.getByRole('button', { name: 'Rückgängig' }));
    await waitFor(async () => expect(await todaysEntries()).toHaveLength(0));
  });

  it('renames a Vorlage from the pencil and returns to the Zuletzt tab', async () => {
    await seedTemplate();
    const user = userEvent.setup();
    const sheet = await openSheet();
    await user.click(
      await within(sheet).findByRole('button', { name: 'Vorlage Frühstück bearbeiten' }),
    );
    expect(within(sheet).getByRole('heading', { name: 'Vorlage bearbeiten' })).toHaveFocus();
    const items = await within(sheet).findByRole('region', { name: 'Enthaltene Lebensmittel' });
    expect(items).toHaveTextContent('Brot · 120 kcal');
    expect(items).toHaveTextContent('Kaffee · 40 kcal');

    const name = within(sheet).getByLabelText('Name');
    await user.clear(name);
    await user.click(within(sheet).getByRole('button', { name: 'Speichern' }));
    expect(within(sheet).getByText('Bitte gib einen Namen ein.')).toBeInTheDocument();
    expect(await templates()).toEqual(['Frühstück']);

    await user.type(name, '  Zmorge ');
    await user.click(within(sheet).getByRole('button', { name: 'Speichern' }));
    await waitFor(async () => expect(await templates()).toEqual(['Zmorge']));
    expect(screen.getByText('Vorlage umbenannt.')).toBeInTheDocument();
    await waitFor(() => expect(within(sheet).getByRole('tab', { name: 'Zuletzt' })).toHaveFocus());
    expect(
      await within(sheet).findByRole('button', { name: 'Vorlage Zmorge eintragen' }),
    ).toBeInTheDocument();
  });

  it('deletes a Vorlage, and Rückgängig brings it back', async () => {
    await seedTemplate();
    await seedTemplate('Abendbrot');
    const user = userEvent.setup();
    const sheet = await openSheet();
    await user.click(
      await within(sheet).findByRole('button', { name: 'Vorlage Frühstück bearbeiten' }),
    );
    await user.click(await within(sheet).findByRole('button', { name: 'Vorlage löschen' }));
    await waitFor(async () => expect(await templates()).toEqual(['Abendbrot']));
    expect(screen.getByText('Vorlage gelöscht.')).toBeInTheDocument();
    const section = within(sheet).getByRole('region', { name: 'Vorlagen' });
    await waitFor(() =>
      expect(within(section).queryByRole('button', { name: /Frühstück/ })).toBeNull(),
    );

    await user.click(screen.getByRole('button', { name: 'Rückgängig' }));
    await waitFor(async () =>
      expect((await templates()).sort()).toEqual(['Abendbrot', 'Frühstück']),
    );
    expect(
      await within(section).findByRole('button', { name: 'Vorlage Frühstück eintragen' }),
    ).toBeInTheDocument();
  });
});
