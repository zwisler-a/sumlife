import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as SessionModule from '../../data/session';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { smoothWeights, toLocalDate } from '@sumlife/shared';
import { ToastProvider } from '../../components/ui';
import { sessionManager } from '../../data';
import WeightPage from './WeightPage';
import { WeightChart, weightChartSummary } from './WeightChart';
import { formatSignedKg, fromDateTimeInput, pointsInRange } from './weightData';

vi.mock('../../data/session', async (importOriginal) => {
  const mod = await importOriginal<typeof SessionModule>();
  const { FakeRemote, FakeServer } = await import('../../data/testing');
  const server = new FakeServer();
  const manager = new mod.SessionManager((userId) =>
    mod.createSession(userId, new FakeRemote(server, userId)),
  );
  return { ...mod, sessionManager: () => manager };
});

// a fresh user per test: the fake server keeps records pushed by earlier tests
let userNo = 0;
const DAY = 86_400_000;

function at(date: string, time = '07:30'): number {
  return new Date(`${date}T${time}`).getTime();
}

function renderPage() {
  return render(
    <ToastProvider>
      <MemoryRouter>
        <WeightPage />
      </MemoryRouter>
    </ToastProvider>,
  );
}

beforeEach(async () => {
  userNo += 1;
  await sessionManager().setUser(`weightuser0${String(userNo).padStart(4, '0')}`);
});

afterEach(async () => {
  await sessionManager().setUser(null);
});

describe('weightData helpers', () => {
  it('filters points by range ending today', () => {
    const today = '2026-12-06';
    const points = [
      { measured_at: at('2026-01-01') },
      { measured_at: at('2026-09-10') },
      { measured_at: at('2026-11-07') },
      { measured_at: at('2026-12-06') },
    ];
    expect(pointsInRange(points, 'd30', today)).toHaveLength(2);
    expect(pointsInRange(points, 'd90', today)).toHaveLength(3);
    expect(pointsInRange(points, 'all', today)).toHaveLength(4);
  });

  it('formats signed kg with a real minus sign', () => {
    expect(formatSignedKg(-0.64)).toBe('−0,6');
    expect(formatSignedKg(0.25)).toBe('+0,3');
    expect(formatSignedKg(0.01)).toBe('±0,0');
  });

  it('parses local date + time inputs', () => {
    expect(fromDateTimeInput('2026-12-06', '07:30')).toBe(at('2026-12-06'));
    expect(fromDateTimeInput('', '07:30')).toBeNull();
    expect(fromDateTimeInput('2026-12-06', '')).toBeNull();
  });
});

describe('WeightChart', () => {
  const points = smoothWeights([
    { measured_at: at('2026-11-01'), weight_kg: 80 },
    { measured_at: at('2026-11-02'), weight_kg: 79 },
    { measured_at: at('2026-11-03'), weight_kg: 78.5 },
  ]);

  it('draws dots, a trend line and a text summary', () => {
    render(<WeightChart points={points} />);
    expect(screen.getAllByTestId('weight-point')).toHaveLength(3);
    expect(screen.getByTestId('weight-trend-line').getAttribute('d')).toMatch(/^M[\d.]+,[\d.]+ L/);
    const img = screen.getByRole('img', { name: 'Gewichtsverlauf' });
    expect(img).toHaveAccessibleDescription(weightChartSummary(points));
    expect(screen.getByTestId('weight-chart-summary')).toHaveTextContent(
      'Gewichtsverlauf vom 01.11.2026 bis 03.11.2026: 3 Messungen zwischen 78,5 und 80,0 kg.',
    );
    expect(screen.getByTestId('weight-chart-summary')).toHaveTextContent(
      `Aktueller Trend ${points[2]!.trend_kg.toFixed(1).replace('.', ',')} kg.`,
    );
  });

  it('summarises a single measurement without a trend line', () => {
    render(<WeightChart points={points.slice(0, 1)} />);
    expect(screen.queryByTestId('weight-trend-line')).toBeNull();
    expect(screen.getByTestId('weight-chart-summary')).toHaveTextContent(
      'Eine Messung am 01.11.2026: 80,0 kg.',
    );
  });
});

describe('WeightPage', () => {
  it('adds, edits and deletes weight entries', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText('Noch keine Gewichtseinträge.');

    // add: validation first
    await user.click(screen.getByRole('button', { name: 'Gewicht eintragen' }));
    const dialog = await screen.findByRole('dialog', { name: 'Gewicht eintragen' });
    await user.click(within(dialog).getByRole('button', { name: 'Speichern' }));
    expect(within(dialog).getByRole('alert')).toHaveTextContent(
      'Bitte ein Gewicht zwischen 20 und 400 kg eingeben.',
    );
    await user.type(within(dialog).getByLabelText('Gewicht'), '78,4');
    await user.type(within(dialog).getByLabelText('Körperfett (optional)'), '22,5');
    await user.click(within(dialog).getByRole('button', { name: 'Speichern' }));
    expect(await screen.findByText('Gewicht gespeichert.')).toBeInTheDocument();

    const repo = sessionManager().get()!.repo('weight_entries');
    const [stored] = await repo.query();
    expect(stored).toMatchObject({
      weight_kg: 78.4,
      body_fat_pct: 22.5,
      muscle_mass_kg: 0,
      source: 'manual',
      external_id: '',
    });
    expect(toLocalDate(stored!.measured_at)).toBe(toLocalDate());

    const row = await screen.findByTestId('weight-entry');
    expect(row).toHaveTextContent('78,4 kg');
    expect(row).toHaveTextContent('22,5 % Fett');
    expect(within(row).getByTestId('weight-source')).toHaveTextContent('manuell');
    expect(screen.getByTestId('weight-chart')).toBeInTheDocument();

    // edit
    await user.click(within(row).getByRole('button', { name: /bearbeiten/ }));
    const edit = await screen.findByRole('dialog', { name: 'Eintrag bearbeiten' });
    const field = within(edit).getByLabelText('Gewicht');
    expect(field).toHaveValue('78,4');
    await user.clear(field);
    await user.type(field, '77,9');
    await user.click(within(edit).getByRole('button', { name: 'Speichern' }));
    await vi.waitFor(async () => expect((await repo.query())[0]!.weight_kg).toBe(77.9));
    expect(await repo.query()).toHaveLength(1);

    // delete with confirmation
    await user.click(screen.getByRole('button', { name: /^Löschen:/ }));
    const confirm = await screen.findByRole('dialog', { name: 'Eintrag löschen?' });
    await user.click(within(confirm).getByRole('button', { name: 'Löschen' }));
    await screen.findByText('Noch keine Gewichtseinträge.');
    expect(await repo.query()).toHaveLength(0);
    expect(await repo.query(null, { includeDeleted: true })).toHaveLength(1);
  });

  it('rejects future dates', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('button', { name: 'Gewicht eintragen' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText('Gewicht'), '80');
    const date = within(dialog).getByLabelText('Datum');
    await user.clear(date);
    await user.type(date, toLocalDate(Date.now() + 3 * DAY));
    await user.click(within(dialog).getByRole('button', { name: 'Speichern' }));
    expect(within(dialog).getByRole('alert')).toHaveTextContent(
      'Das Datum darf nicht in der Zukunft liegen.',
    );
  });

  it('shows source badges for synced entries and lists newest first', async () => {
    const repo = sessionManager().get()!.repo('weight_entries');
    const now = Date.now();
    await repo.put({
      measured_at: now - 2 * DAY,
      weight_kg: 81,
      body_fat_pct: 0,
      muscle_mass_kg: 0,
      source: 'csv',
      external_id: 'csv-1',
    });
    await repo.put({
      measured_at: now - DAY,
      weight_kg: 80.2,
      body_fat_pct: 21,
      muscle_mass_kg: 35.5,
      source: 'health_connect',
      external_id: 'hc-1',
    });
    renderPage();
    const rows = await screen.findAllByTestId('weight-entry');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent('80,2 kg');
    expect(rows[0]).toHaveTextContent('Health Connect');
    expect(rows[0]).toHaveTextContent('35,5 kg Muskeln');
    expect(rows[1]).toHaveTextContent('CSV');
    expect(screen.getAllByTestId('weight-point')).toHaveLength(2);
    expect(screen.getByTestId('weight-trend-line')).toBeInTheDocument();
  });
});
