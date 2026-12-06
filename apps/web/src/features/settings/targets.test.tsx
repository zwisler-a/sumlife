// Targets screen is local-first: it reads targets/profile from Dexie and writes through
// repo('targets') / repo('profiles'), so viewing and editing work offline and a dirty local
// profile is never bypassed by a direct server write.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as SessionModule from '../../data/session';
import type { FakeRemote as FakeRemoteType } from '../../data/testing';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { macroPercentToGrams, toLocalDate } from '@sumlife/shared';
import { ToastProvider } from '../../components/ui';
import { sessionManager } from '../../data';
import TargetsPage from './TargetsPage';

const remotes = vi.hoisted(() => new Map<string, unknown>());
const pbCalls = vi.hoisted(() => [] as string[]);

vi.mock('../../data/session', async (importOriginal) => {
  const mod = await importOriginal<typeof SessionModule>();
  const { FakeRemote, FakeServer } = await import('../../data/testing');
  const server = new FakeServer();
  const manager = new mod.SessionManager((userId) => {
    const remote = new FakeRemote(server, userId);
    remotes.set(userId, remote);
    return mod.createSession(userId, remote);
  });
  return { ...mod, sessionManager: () => manager };
});

// Any direct PocketBase collection access from this screen is a bug (it fails offline).
vi.mock('../../api/pocketbase', async (importOriginal) => {
  const mod = await importOriginal<Record<string, unknown>>();
  const pb = mod.pb as object;
  return {
    ...mod,
    pb: new Proxy(pb, {
      get(target, prop, receiver) {
        if (prop === 'collection') {
          return (name: string) => {
            pbCalls.push(name);
            throw new Error(`direct PocketBase access to ${name}`);
          };
        }
        return Reflect.get(target, prop, receiver) as unknown;
      },
    }),
  };
});

let userNo = 0;
let userId = '';

function session() {
  return sessionManager().get()!;
}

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

async function seedTarget(kcal: number, day_type: 'all' | 'training' = 'all') {
  return session().repo('targets').put({
    valid_from: '2020-01-01',
    kcal,
    protein_g: 120,
    carbs_g: 230,
    fat_g: 67,
    fibre_g: 30,
    day_type,
  });
}

function renderPage() {
  return render(
    <ToastProvider>
      <MemoryRouter initialEntries={['/einstellungen/ziele']}>
        <TargetsPage />
      </MemoryRouter>
    </ToastProvider>,
  );
}

beforeEach(async () => {
  userNo += 1;
  pbCalls.length = 0;
  userId = `targetsuser${String(userNo).padStart(4, '0')}`;
  await sessionManager().setUser(userId);
  // offline from the start: every remote call fails like an unreachable server
  (remotes.get(userId) as FakeRemoteType).online = false;
});

afterEach(async () => {
  await sessionManager().setUser(null);
});

describe('Einstellungen → Ziele offline', () => {
  it('shows the stored targets and history from Dexie without a server', async () => {
    await seedProfile({ macro_mode: 'percent' });
    await seedTarget(2100);
    await seedTarget(2500, 'training'); // day-type targets are not general versions
    renderPage();

    expect(await screen.findByTestId('targets-current')).toHaveTextContent('Aktuell gültig seit');
    await waitFor(() => expect(screen.getByLabelText('Kalorien pro Tag')).toHaveValue('2100'));
    expect(screen.getByLabelText('Makros angeben in')).toHaveValue('percent');
    const history = within(screen.getByTestId('targets-history')).getAllByRole('listitem');
    expect(history).toHaveLength(1);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(pbCalls).toEqual([]);
  });

  it('saves a new version and the macro mode locally (dirty, pushed later)', async () => {
    const user = userEvent.setup();
    const profile = await seedProfile();
    const old = await seedTarget(2000);
    renderPage();
    await waitFor(() => expect(screen.getByLabelText('Kalorien pro Tag')).toHaveValue('2000'));

    await user.selectOptions(screen.getByLabelText('Makros angeben in'), 'percent');
    await user.clear(screen.getByLabelText('Kalorien pro Tag'));
    await user.type(screen.getByLabelText('Kalorien pro Tag'), '2200');
    for (const [label, v] of [
      ['Eiweiß', '30'],
      ['Kohlenhydrate', '40'],
      ['Fett', '30'],
    ] as const) {
      await user.clear(screen.getByLabelText(label));
      await user.type(screen.getByLabelText(label), v);
    }
    await user.click(screen.getByRole('button', { name: 'Neue Ziele speichern' }));
    expect(
      await screen.findByText('Neue Ziele gespeichert. Sie gelten ab heute.'),
    ).toBeInTheDocument();

    const targets = await session().repo('targets').query();
    expect(targets).toHaveLength(2);
    const created = targets.find((t) => t.id !== old.id)!;
    expect(created).toMatchObject({
      valid_from: toLocalDate(),
      day_type: 'all',
      kcal: 2200,
      ...macroPercentToGrams({ protein_pct: 30, carbs_pct: 40, fat_pct: 30 }, 2200),
    });
    expect(await session().repo('targets').get(old.id)).toMatchObject({ kcal: 2000 });

    const stored = await session().repo('profiles').get(profile.id);
    expect(stored?.macro_mode).toBe('percent');
    expect(stored!.modified_at).toBeGreaterThan(profile.modified_at);

    // both changes wait in the outbox for the sync engine; nothing went to PocketBase directly
    expect(await session().db.records('targets').get(created.id)).toMatchObject({ dirty: 1 });
    expect(await session().db.records('profiles').get(profile.id)).toMatchObject({ dirty: 1 });
    expect(pbCalls).toEqual([]);
    await waitFor(() =>
      expect(within(screen.getByTestId('targets-history')).getAllByRole('listitem')).toHaveLength(
        2,
      ),
    );
    expect(screen.getByLabelText('Makros angeben in')).toHaveValue('percent');
  });

  it('a save keeps unrelated unpushed profile edits (no server round trip)', async () => {
    const user = userEvent.setup();
    const profile = await seedProfile({ diet_prefs: ['vegetarian'] });
    await seedTarget(2000);
    // a newer local edit that has not reached the server yet
    await session()
      .repo('profiles')
      .update(profile.id, { diet_prefs: ['vegan'] });
    renderPage();
    await waitFor(() => expect(screen.getByLabelText('Kalorien pro Tag')).toHaveValue('2000'));
    await user.selectOptions(screen.getByLabelText('Makros angeben in'), 'percent');
    await user.click(screen.getByRole('button', { name: 'Neue Ziele speichern' }));
    await screen.findByText('Neue Ziele gespeichert. Sie gelten ab heute.');

    const stored = await session().repo('profiles').get(profile.id);
    expect(stored).toMatchObject({ macro_mode: 'percent', diet_prefs: ['vegan'] });
    expect(pbCalls).toEqual([]);
  });

  it('follows the stored target when it arrives after the first render (first sync)', async () => {
    await seedProfile();
    renderPage();
    expect(await screen.findByTestId('targets-current')).toHaveTextContent(
      'Noch keine Ziele gespeichert.',
    );
    await seedTarget(2300);
    await waitFor(() => expect(screen.getByLabelText('Kalorien pro Tag')).toHaveValue('2300'));
  });
});
