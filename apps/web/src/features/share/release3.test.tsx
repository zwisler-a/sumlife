// T16 (Release 3) web unit tests: voice input, CSV weight import, recipe import helpers,
// training-day toggle/targets and the share report page.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as SessionModule from '../../data/session';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { emptyNutrients, toLocalDate, type FoodRecord } from '@sumlife/shared';
import { ToastProvider } from '../../components/ui';
import { sessionManager } from '../../data';
import { VoiceButton } from '../voice';
import {
  appendTranscript,
  getSpeechRecognition,
  speechErrorKey,
  transcriptOf,
  type SpeechRecognitionLike,
} from '../voice/speech';
import WeightImportPage from '../import/WeightImportPage';
import {
  confirmedItems,
  findCandidates,
  initialRows,
  selectFood,
  withCandidates,
} from '../import/recipeImport';
import { DayTypeToggle } from '../training-days/DayTypeToggle';
import ShareReportPage from './ShareReportPage';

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
  await sessionManager().setUser(`relthreeuser${String(userNo).padStart(3, '0')}`);
});

afterEach(async () => {
  await sessionManager().setUser(null);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function food(id: string, name: string, servings: { label: string; grams: number }[] = []) {
  return {
    id: id.padEnd(15, '0'),
    owner: '',
    modified_at: 1,
    deleted: false,
    source: 'usda',
    source_id: id,
    barcode: '',
    name_de: name,
    brand: '',
    base_unit: 'g',
    nutrients_per_100: { ...emptyNutrients(), kcal: 100 },
    servings,
    allergens: [],
    diet_flags: [],
    image_url: '',
    verified: true,
    search_text: name.toLowerCase(),
  } as unknown as FoodRecord;
}

// ---------------------------------------------------------------- voice

class FakeRecognition implements SpeechRecognitionLike {
  static last: FakeRecognition | null = null;
  lang = '';
  continuous = true;
  interimResults = false;
  maxAlternatives = 0;
  onresult: SpeechRecognitionLike['onresult'] = null;
  onerror: SpeechRecognitionLike['onerror'] = null;
  onend: SpeechRecognitionLike['onend'] = null;
  started = false;
  constructor() {
    FakeRecognition.last = this;
  }
  start() {
    this.started = true;
  }
  stop() {
    this.onend?.();
  }
  abort() {
    this.onend?.();
  }
  say(text: string, isFinal = true) {
    const result = Object.assign([{ transcript: text }], { isFinal });
    this.onresult?.({ resultIndex: 0, results: Object.assign([result], {}) });
  }
}

describe('voice input', () => {
  it('detects support via SpeechRecognition or webkitSpeechRecognition', () => {
    expect(getSpeechRecognition({})).toBeNull();
    expect(getSpeechRecognition(undefined)).toBeNull();
    expect(getSpeechRecognition({ webkitSpeechRecognition: FakeRecognition })).toBe(
      FakeRecognition,
    );
    expect(getSpeechRecognition({ SpeechRecognition: FakeRecognition })).toBe(FakeRecognition);
  });

  it('splits results, appends text and maps errors', () => {
    const final = Object.assign([{ transcript: ' zwei Eier ' }], { isFinal: true });
    const interim = Object.assign([{ transcript: 'und' }], { isFinal: false });
    expect(transcriptOf({ resultIndex: 0, results: [final, interim] })).toEqual({
      final: 'zwei Eier',
      interim: 'und',
    });
    expect(appendTranscript('Kaffee ', 'zwei Eier')).toBe('Kaffee zwei Eier');
    expect(appendTranscript('', ' Brot ')).toBe('Brot');
    expect(appendTranscript('x', '  ')).toBe('x');
    expect(speechErrorKey('aborted')).toBeNull();
    expect(speechErrorKey('not-allowed')).toBe('voice.errors.denied');
    expect(speechErrorKey('no-speech')).toBe('voice.errors.noSpeech');
    expect(speechErrorKey('network')).toBe('voice.errors.network');
    expect(speechErrorKey('other')).toBe('voice.errors.generic');
  });

  it('is hidden without speech recognition', () => {
    render(<VoiceButton onTranscript={() => {}} />);
    expect(screen.queryByRole('button', { name: 'Spracheingabe starten' })).toBeNull();
  });

  it('listens in German and hands over final text', async () => {
    vi.stubGlobal('webkitSpeechRecognition', FakeRecognition);
    const onTranscript = vi.fn();
    const user = userEvent.setup();
    render(<VoiceButton onTranscript={onTranscript} />);
    await user.click(screen.getByRole('button', { name: 'Spracheingabe starten' }));
    const rec = FakeRecognition.last!;
    expect(rec.started).toBe(true);
    expect(rec.lang).toBe('de-DE');
    expect(screen.getByRole('button', { name: 'Spracheingabe beenden' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    rec.say('zwei Eier', false);
    expect(await screen.findByText('Erkannt: „zwei Eier“')).toBeInTheDocument();
    rec.say('zwei Eier und ein Brötchen');
    expect(onTranscript).toHaveBeenCalledWith('zwei Eier und ein Brötchen');
    rec.onerror?.({ error: 'not-allowed' });
    rec.onend?.();
    expect(await screen.findByRole('alert')).toHaveTextContent('Kein Zugriff auf das Mikrofon');
    expect(screen.getByRole('button', { name: 'Spracheingabe starten' })).toBeInTheDocument();
  });
});

// ---------------------------------------------------------------- CSV weight import

describe('CSV weight import page', () => {
  it('previews rows, skips duplicates and imports the new ones', async () => {
    const session = sessionManager().get()!;
    await session.repo('weight_entries').put({
      measured_at: new Date(2026, 1, 1, 7, 0).getTime(),
      weight_kg: 81,
      body_fat_pct: 0,
      muscle_mass_kg: 0,
      source: 'manual',
      external_id: '',
    });
    const user = userEvent.setup();
    render(
      <ToastProvider>
        <MemoryRouter initialEntries={['/fortschritt/gewicht/import']}>
          <Routes>
            <Route path="/fortschritt/gewicht/import" element={<WeightImportPage />} />
            <Route path="/fortschritt/gewicht" element={<p>Gewichtsseite</p>} />
          </Routes>
        </MemoryRouter>
      </ToastProvider>,
    );
    const csv = 'Datum;Gewicht;Körperfett\n01.02.2026;81,0;\n02.02.2026;80,6;20,5\nkaputt;1;\n';
    const file = new File([csv], 'gewicht.csv', { type: 'text/csv' });
    await user.upload(screen.getByLabelText('CSV-Datei auswählen'), file);
    expect(await screen.findByTestId('csv-summary')).toHaveTextContent(
      '1 neu · 1 schon vorhanden · 1 ungültig',
    );
    const table = screen.getByTestId('csv-preview');
    expect(within(table).getByText('Schon vorhanden')).toBeInTheDocument();
    expect(within(table).getByText('Ungültiges Datum')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '1 Eintrag importieren' }));
    expect(await screen.findByText('Gewichtsseite')).toBeInTheDocument();
    expect(screen.getByText('1 Gewichtseintrag importiert')).toBeInTheDocument();
    const stored = await session.repo('weight_entries').query();
    expect(stored).toHaveLength(2);
    expect(stored.find((w) => w.source === 'csv')).toMatchObject({
      weight_kg: 80.6,
      body_fat_pct: 20.5,
      external_id: 'csv:2026-02-02T08:00:80.6',
    });
  });

  it('disables the import when nothing is new', async () => {
    const user = userEvent.setup();
    render(
      <ToastProvider>
        <MemoryRouter>
          <WeightImportPage />
        </MemoryRouter>
      </ToastProvider>,
    );
    await user.type(screen.getByLabelText('Oder Inhalt einfügen'), 'kein csv');
    expect(
      await screen.findByRole('button', { name: 'Keine neuen Einträge zum Importieren.' }),
    ).toBeDisabled();
  });
});

// ---------------------------------------------------------------- recipe import

describe('recipe import helpers', () => {
  const mehl = food('mehl', 'Weizenmehl');
  const ei = food('ei', 'Ei', [{ label: '1 Stück', grams: 60 }]);

  it('preselects the best match and converts amounts', () => {
    const [r1, r2, r3] = initialRows(['200 g Mehl', '3 Eier', 'Salz']);
    const a = withCandidates(r1!, [mehl]);
    expect(a).toMatchObject({ foodId: mehl.id, grams: 200 });
    const b = withCandidates(r2!, [ei]);
    expect(b.grams).toBe(180);
    const c = withCandidates(r3!, []);
    expect(c).toMatchObject({ foodId: '', grams: null });
    expect(confirmedItems([a, b, c]).map((i) => [i.name, i.grams])).toEqual([
      ['Weizenmehl', 200],
      ['Ei', 180],
    ]);
  });

  it('lets the user skip, switch foods and keeps edited grams', () => {
    const [row] = initialRows(['2 Eier']);
    let r = withCandidates(row!, [mehl]);
    expect(r.grams).toBeNull(); // count without serving → user enters grams
    r = selectFood(r, ei);
    expect(r).toMatchObject({ foodId: ei.id, grams: 120 });
    expect(r.candidates!.map((c) => c.id)).toEqual([ei.id, mehl.id]);
    r = { ...r, grams: 110, gramsEdited: true };
    r = selectFood(r, mehl);
    expect(r.grams).toBe(110);
    r = selectFood(r, null);
    expect(confirmedItems([r])).toEqual([]);
  });

  it('searches the cleaned ingredient name and falls back to local foods offline', async () => {
    const [row] = initialRows(['200 g Weizenmehl (Type 405), gesiebt']);
    const search = vi.fn().mockResolvedValue([mehl]);
    expect(await findCandidates(row!.parsed, [], 'u', search)).toEqual([mehl]);
    expect(search).toHaveBeenCalledWith('Weizenmehl', 5);
    const offline = vi.fn().mockRejectedValue(new TypeError('offline'));
    expect(await findCandidates(row!.parsed, [mehl], 'u', offline)).toEqual([mehl]);
  });
});

// ---------------------------------------------------------------- training days

async function storeProfile(patch: Record<string, unknown>) {
  const session = sessionManager().get()!;
  await session.repo('profiles').put({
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
    ...patch,
  });
  return session;
}

describe('day type toggle', () => {
  it('is hidden while training days are off', async () => {
    await storeProfile({});
    render(
      <ToastProvider>
        <DayTypeToggle date={toLocalDate()} />
      </ToastProvider>,
    );
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByTestId('day-type')).toBeNull();
  });

  it('shows the automatic type and stores a manual override', async () => {
    const today = toLocalDate();
    const session = await storeProfile({ training_days: true });
    await session.repo('workouts').put({
      start: Date.now(),
      end: Date.now() + 3_600_000,
      type: 'running',
      kcal: 400,
      distance_m: 5000,
      source: 'health_connect',
      external_id: 'w1',
    });
    const user = userEvent.setup();
    render(
      <ToastProvider>
        <DayTypeToggle date={today} />
      </ToastProvider>,
    );
    expect(await screen.findByRole('button', { name: 'Trainingstag' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByTestId('day-type-source')).toHaveTextContent('Training erkannt');
    await user.click(screen.getByRole('button', { name: 'Ruhetag' }));
    await waitFor(async () => {
      const [profile] = await session.repo('profiles').query();
      expect(profile!.day_type_overrides).toEqual({ [today]: 'rest' });
    });
    // The label re-renders from a live query after the write: wait for it, don't read it once.
    await waitFor(() => expect(screen.getByTestId('day-type-source')).toHaveTextContent('Manuell'));
    await user.click(screen.getByRole('button', { name: 'Automatisch' }));
    await waitFor(async () => {
      const [profile] = await session.repo('profiles').query();
      expect(profile!.day_type_overrides).toEqual({});
    });
  });
});

// ---------------------------------------------------------------- share report

function renderReport(token = 'abcdefghijklmnopqrstuvwxyz123456') {
  return render(
    <MemoryRouter initialEntries={[`/share/${token}`]}>
      <Routes>
        <Route path="/share/:token" element={<ShareReportPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

function jsonResponse(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('share report page', () => {
  it('renders days, weights and targets', async () => {
    const n = {
      kcal: 1850,
      protein_g: 95,
      carbs_g: 200,
      fat_g: 60,
      fibre_g: 25,
      sugar_g: 0,
      salt_g: 0,
    };
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse(200, {
        owner_name: 'Anna',
        from_date: '2026-03-01',
        to_date: '2026-03-02',
        expires_at: '2026-03-10 12:00:00.000Z',
        generated_at: '2026-03-03T10:00:00.000Z',
        days: [
          {
            date: '2026-03-01',
            day_type: 'training',
            nutrients: n,
            target: { kcal: 2400, protein_g: 120, carbs_g: 250, fat_g: 70, fibre_g: 30 },
            entries: [
              { time: '12:30', name: 'Reis', quantity: 150, unit: 'g', grams: 150, kcal: 200 },
            ],
          },
          {
            date: '2026-03-02',
            day_type: 'rest',
            nutrients: { ...n, kcal: 0 },
            target: { kcal: 1900, protein_g: 120, carbs_g: 200, fat_g: 60, fibre_g: 30 },
            entries: [],
          },
        ],
        weights: [{ measured_at: Date.UTC(2026, 2, 1, 7), weight_kg: 80.4, body_fat_pct: 21 }],
        targets: [
          {
            valid_from: '2026-01-01',
            day_type: 'training',
            kcal: 2400,
            protein_g: 120,
            carbs_g: 250,
            fat_g: 70,
            fibre_g: 30,
          },
        ],
      }),
    );
    renderReport();
    expect(await screen.findByTestId('share-report')).toHaveTextContent('von Anna');
    const days = screen.getByTestId('share-days');
    const first = within(days).getAllByRole('row')[1]!;
    expect(first).toHaveTextContent('01.03.2026');
    expect(first).toHaveTextContent('Trainingstag');
    expect(first).toHaveTextContent('1.850');
    expect(first).toHaveTextContent('2.400');
    expect(within(days).getAllByRole('row')[2]).toHaveTextContent('nichts erfasst');
    expect(screen.getByTestId('share-overview')).toHaveTextContent('1 von 2');
    expect(screen.getByTestId('share-weights')).toHaveTextContent('80,4 kg');
    expect(screen.getByTestId('share-targets')).toHaveTextContent('2.400 kcal');
    expect(screen.getByText('12:30 · Reis (150 g)')).toBeInTheDocument();
  });

  it.each([
    [404, 'Dieser Link existiert nicht oder wurde widerrufen.'],
    [410, 'Dieser Link ist abgelaufen.'],
    [500, 'Der Bericht konnte nicht geladen werden.'],
  ])('shows a German message for HTTP %s', async (status, message) => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse(status, { status, message: 'x', data: {} }),
    );
    renderReport();
    expect(await screen.findByTestId('share-error')).toHaveTextContent(message);
  });
});
