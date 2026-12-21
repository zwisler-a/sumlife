import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { ClientResponseError } from 'pocketbase';
import {
  chatResponseSchema,
  emptyNutrients,
  targetForDate,
  toLocalDate,
  type ChatTargetsProposal,
  type ChatRequest,
  type ChatResponse,
} from '@sumlife/shared';
import type * as ApiModule from '../../api/sumlife';
import {
  AiQueueProcessor,
  SumlifeDb,
  createRepoFactory,
  deleteUserDb,
  type DataSession,
} from '../../data';
import { ToastProvider } from '../../components/ui';

const USER = 'chatuser0000001';
let session: DataSession;

vi.mock('../../data', async (importOriginal) => {
  const actual: Record<string, unknown> = await importOriginal();
  return { ...actual, useDataSession: () => session };
});
vi.mock('../auth/session', async (importOriginal) => {
  const actual: Record<string, unknown> = await importOriginal();
  return { ...actual, useSessionUser: () => ({ id: USER }) };
});
const profileState = vi.hoisted(() => ({
  current: undefined as { no_numbers: boolean; show_calories: boolean } | null | undefined,
}));
vi.mock('../profile/useProfile', async (importOriginal) => {
  const actual: Record<string, unknown> = await importOriginal();
  return { ...actual, useProfile: () => profileState.current };
});
const sendChat = vi.hoisted(() =>
  vi.fn<(r: ChatRequest, signal?: AbortSignal) => Promise<ChatResponse>>(),
);
vi.mock('../../api/sumlife', async (importOriginal) => {
  const mod = await importOriginal<typeof ApiModule>();
  return { ...mod, sendChat };
});

// imported after the mocks
const { default: ChatPage, MessageText } = await import('./ChatPage');
const { loadChat, requestMessages } = await import('./useChat');
const { saveWeightProposal, deleteEntriesProposal, applyUpdateProposal, applyTargetsProposal } =
  await import('./actions');
const { logEntryInput } = await import('../../data/testing');

const per100 = (kcal: number, protein = 0) => ({ ...emptyNutrients(), kcal, protein_g: protein });

beforeEach(() => {
  sessionStorage.clear();
  sendChat.mockReset();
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
  profileState.current = undefined;
  session.ai.stop();
  session.db.close();
  await deleteUserDb(USER);
});

function renderChat() {
  return render(
    <ToastProvider>
      <MemoryRouter>
        <ChatPage />
      </MemoryRouter>
    </ToastProvider>,
  );
}

async function ask(text: string) {
  const user = userEvent.setup();
  await user.type(screen.getByLabelText('Nachricht an den Assistenten'), text);
  await user.click(screen.getByRole('button', { name: 'Senden' }));
  return user;
}

describe('MessageText', () => {
  it('renders paragraphs, lists and bold text without interpreting HTML', () => {
    const { container } = render(
      <MessageText
        text={'Hallo **Welt**\nzweite Zeile\n\n- eins\n- zwei\n1. drei\n<b>kein html</b>'}
      />,
    );
    const paragraphs = container.querySelectorAll('p');
    expect(paragraphs[0]!.textContent).toBe('Hallo Welt zweite Zeile');
    expect(container.querySelector('strong')!.textContent).toBe('Welt');
    expect([...container.querySelectorAll('li')].map((li) => li.textContent)).toEqual([
      'eins',
      'zwei',
      'drei',
    ]);
    expect(container.querySelector('b')).toBeNull();
    expect(container.textContent).toContain('<b>kein html</b>');
  });
});

describe('chat history', () => {
  it('sends only successful turns, at most the allowed number', () => {
    const entries = [
      { id: '1', role: 'user' as const, text: 'Frage' },
      { id: '2', role: 'assistant' as const, text: 'Fehler', error: true },
      { id: '3', role: 'assistant' as const, text: 'Antwort' },
      { id: '4', role: 'user' as const, text: '  ' },
    ];
    expect(requestMessages(entries)).toEqual([
      { role: 'user', text: 'Frage' },
      { role: 'assistant', text: 'Antwort' },
    ]);
    const many = Array.from({ length: 40 }, (_, i) => ({
      id: String(i),
      role: 'user' as const,
      text: `m${i}`,
    }));
    expect(requestMessages(many)).toHaveLength(30);
    expect(requestMessages(many)[0]!.text).toBe('m10');
  });

  it('ignores broken stored data', () => {
    sessionStorage.setItem(`sumlife.chat.${USER}`, '{kaputt');
    expect(loadChat(USER)).toEqual([]);
    sessionStorage.setItem(`sumlife.chat.${USER}`, '{"a":1}');
    expect(loadChat(USER)).toEqual([]);
  });

  it('drops stored recipe proposals from before ADR-0086', () => {
    const weight = { type: 'weight', date: '2026-12-07', time: '07:30', weight_kg: 80.5 };
    sessionStorage.setItem(
      `sumlife.chat.${USER}`,
      JSON.stringify([
        { id: '1', role: 'user', text: 'Rezept?' },
        {
          id: '2',
          role: 'assistant',
          text: 'Hier.',
          proposals: [
            {
              proposal: { type: 'recipe', name: 'Dal', servings: 2, items: [] },
              state: { status: 'open' },
            },
            { proposal: weight, state: { status: 'open' } },
          ],
        },
      ]),
    );
    const entries = loadChat(USER);
    expect(entries.map((e) => e.text)).toEqual(['Rezept?', 'Hier.']);
    expect(entries[1]!.proposals!.map((p) => p.proposal)).toEqual([weight]);
  });
});

describe('ChatPage', () => {
  it('sends the conversation with date and time zone and shows the answer', async () => {
    sendChat.mockResolvedValueOnce({ reply: 'Du hast **gut** gegessen.', proposals: [] });
    renderChat();
    expect(
      screen.getByRole('button', { name: 'Wie habe ich mich diese Woche ernährt?' }),
    ).toBeTruthy();
    await ask('Wie war meine Woche?');

    expect(await screen.findByText('gut')).toBeTruthy();
    const request = sendChat.mock.calls[0]![0];
    expect(request.messages).toEqual([{ role: 'user', text: 'Wie war meine Woche?' }]);
    expect(request.today).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(request.tz).toBeTruthy();
    // stored for this browser session only
    expect(loadChat(USER).map((e) => e.role)).toEqual(['user', 'assistant']);

    // the follow-up carries the history
    sendChat.mockResolvedValueOnce({ reply: 'Gern.', proposals: [] });
    await ask('Danke');
    await screen.findByText('Gern.');
    expect(sendChat.mock.calls[1]![0].messages.map((m) => m.text)).toEqual([
      'Wie war meine Woche?',
      'Du hast **gut** gegessen.',
      'Danke',
    ]);

    // new chat clears everything
    await userEvent.setup().click(screen.getByRole('button', { name: 'Neuer Chat' }));
    expect(screen.queryAllByTestId('chat-user-message')).toHaveLength(0);
    expect(sessionStorage.getItem(`sumlife.chat.${USER}`)).toBeNull();
  });

  it('shows a failed turn with a retry that sends the question again', async () => {
    sendChat.mockRejectedValueOnce(
      new ClientResponseError({ status: 503, response: { message: 'x' } }),
    );
    renderChat();
    const user = await ask('Hallo');
    const retry = await screen.findByRole('button', { name: 'Erneut senden' });
    sendChat.mockResolvedValueOnce({ reply: 'Jetzt klappt es.', proposals: [] });
    await user.click(retry);
    await screen.findByText('Jetzt klappt es.');
    expect(sendChat.mock.calls[1]![0].messages).toEqual([{ role: 'user', text: 'Hallo' }]);
    expect(screen.queryByRole('button', { name: 'Erneut senden' })).toBeNull();
  });

  it('saves proposed entries only after confirmation', async () => {
    sendChat.mockResolvedValueOnce({
      reply: 'Prüfe die Einträge unten.',
      proposals: [
        {
          type: 'log',
          date: '2026-12-06',
          time: '08:15',
          items: [
            {
              name_de: 'Ei, gekocht',
              grams: 120,
              confidence: 'high',
              nutrients_per_100: per100(155, 13),
            },
          ],
        },
      ],
    });
    renderChat();
    const user = await ask('Ich hatte zwei Eier');
    const card = await screen.findByTestId('chat-log-proposal');
    expect(await session.repo('log_entries').query()).toHaveLength(0);

    await user.click(within(card).getByRole('button', { name: /eintragen/i }));
    await within(card).findByRole('link', { name: 'Tag ansehen' });
    const saved = await session.repo('log_entries').query();
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ date: '2026-12-06', input_method: 'text' });
  });

  it('shows no example or card for recipes any more (ADR-0086)', async () => {
    renderChat();
    expect(screen.queryByText(/Rezept/)).toBeNull();
    // an older server's recipe proposals are dropped when the answer is parsed
    const parsed = chatResponseSchema.parse({
      reply: 'Hier ist ein Rezept.',
      proposals: [
        { type: 'recipe', name: 'Dal', servings: 2, items: [] },
        { type: 'recipe_portion', date: '2026-12-07', time: '19:00', recipe_id: 'r1' },
        { type: 'weight', date: '2026-12-07', time: '07:30', weight_kg: 80.5 },
      ],
    });
    expect(parsed.proposals.map((p) => p.type)).toEqual(['weight']);
  });

  it('hides calories in no-numbers mode', async () => {
    profileState.current = { no_numbers: true, show_calories: false };
    sendChat.mockResolvedValueOnce({
      reply: 'Soll ich das löschen?',
      proposals: [
        {
          type: 'delete',
          date: '2026-12-07',
          entries: [{ id: 'e1', name: 'Suppe', time: '12:00', grams: 300, kcal: 120 }],
        },
      ],
    });
    renderChat();
    await ask('Lösch die Suppe');
    const card = await screen.findByTestId('chat-delete-proposal');
    expect(card.textContent).toContain('Suppe');
    expect(card.textContent).not.toContain('kcal');
  });
});

describe('applying the new proposals', () => {
  it('saves a weight as a manual measurement', async () => {
    const saved = await saveWeightProposal(session.repo, {
      type: 'weight',
      date: '2026-12-07',
      time: '07:30',
      weight_kg: 80.5,
    });
    expect(saved).toMatchObject({ weight_kg: 80.5, source: 'manual', body_fat_pct: 0 });
    expect(saved.measured_at).toBe(new Date(2026, 11, 7, 7, 30).getTime());
  });

  it('deletes and scales only entries that still exist', async () => {
    const pasta = await session.repo('log_entries').put(
      logEntryInput({
        name: 'Pasta',
        grams: 250,
        quantity: 250,
        unit: 'g',
        nutrients: { ...per100(280, 10), kcal: 700 },
      }),
    );
    const bread = await session.repo('log_entries').put(
      logEntryInput({
        name: 'Brot',
        grams: 90,
        quantity: 2,
        unit: 'piece',
        nutrients: per100(230),
      }),
    );
    const ref = (e: typeof pasta) => ({
      id: e.id,
      name: e.name,
      time: '12:00',
      grams: e.grams,
      kcal: e.nutrients.kcal,
    });

    expect(
      await applyUpdateProposal(session.repo, {
        type: 'update',
        date: pasta.date,
        changes: [
          { ...ref(pasta), new_grams: 125, new_kcal: 350 },
          { ...ref(bread), new_grams: 45, new_kcal: 115 },
          { ...ref(pasta), id: 'gibtesnicht0000', new_grams: 1, new_kcal: 1 },
        ],
      }),
    ).toBe(2);
    const p2 = (await session.repo('log_entries').get(pasta.id))!;
    expect(p2).toMatchObject({ grams: 125, quantity: 125 });
    expect(p2.nutrients.kcal).toBeCloseTo(350, 6);
    const b2 = (await session.repo('log_entries').get(bread.id))!;
    expect(b2).toMatchObject({ grams: 45, quantity: 1, unit: 'piece' });
    expect(b2.nutrients.kcal).toBeCloseTo(115, 6);

    const del = { type: 'delete' as const, date: pasta.date, entries: [ref(pasta)] };
    expect(await deleteEntriesProposal(session.repo, del)).toBe(1);
    expect(await session.repo('log_entries').get(pasta.id)).toBeUndefined();
    expect(await deleteEntriesProposal(session.repo, del)).toBe(0);
  });

  it('shows a delete card and deletes after confirmation', async () => {
    const entry = await session
      .repo('log_entries')
      .put(logEntryInput({ name: 'Kuchen', nutrients: per100(400) }));
    sendChat.mockResolvedValueOnce({
      reply: 'Soll ich den Kuchen löschen?',
      proposals: [
        {
          type: 'delete',
          date: entry.date,
          entries: [{ id: entry.id, name: 'Kuchen', time: '15:00', grams: 100, kcal: 400 }],
        },
      ],
    });
    renderChat();
    const user = await ask('Lösch den Kuchen');
    const card = await screen.findByTestId('chat-delete-proposal');
    expect(card.textContent).toContain('15:00 Kuchen');
    expect(await session.repo('log_entries').get(entry.id)).toBeDefined();
    await user.click(within(card).getByRole('button', { name: 'Löschen' }));
    await within(card).findByText('1 Eintrag gelöscht.');
    expect(await session.repo('log_entries').get(entry.id)).toBeUndefined();
  });

  it('drops proposal types this app version does not know', async () => {
    const parsed = chatResponseSchema.parse({
      reply: 'x',
      proposals: [
        { type: 'future_thing' },
        { type: 'weight', date: '2026-12-07', time: '07:00', weight_kg: 80 },
      ],
    });
    expect(parsed.proposals.map((p) => p.type)).toEqual(['weight']);
  });
});

describe('targets proposals', () => {
  const before = {
    goal: 'maintain' as const,
    pace_kg_week: 0,
    target_weight_kg: 0,
    activity: 'light' as const,
    kcal: 2000,
    protein_g: 120,
    carbs_g: 230,
    fat_g: 67,
    fibre_g: 30,
  };
  const proposal: ChatTargetsProposal = {
    type: 'targets',
    before,
    profile: { goal: 'lose', pace_kg_week: 0.5, target_weight_kg: 72 },
    targets: { kcal: 1800, protein_g: 140 },
  };

  function seedProfile() {
    return session.repo('profiles').put({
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
    });
  }

  async function seedTarget(validFrom: string, kcal: number) {
    return session.repo('targets').put({
      valid_from: validFrom,
      kcal,
      protein_g: 110,
      carbs_g: 240,
      fat_g: 70,
      fibre_g: 32,
      day_type: 'all',
    });
  }

  it('parses as a proposal; out-of-range values are dropped', () => {
    const parsed = chatResponseSchema.parse({
      reply: 'x',
      proposals: [proposal, { ...proposal, targets: { kcal: 100 } }],
    });
    expect(parsed.proposals).toEqual([proposal]);
  });

  it('shows old → new values and saves like Einstellungen → Ziele after confirmation', async () => {
    const profile = await seedProfile();
    const old = await seedTarget('2020-01-01', 2000);
    sendChat.mockResolvedValueOnce({
      reply: 'Hier sind deine neuen Ziele.',
      proposals: [proposal],
    });
    renderChat();
    const user = await ask('Stell mein Ziel auf abnehmen, 1800 kcal und 140 g Eiweiß');
    const card = await screen.findByTestId('chat-targets-proposal');
    const lines = within(card)
      .getAllByRole('listitem')
      .map((li) => li.textContent);
    expect(lines).toEqual([
      'Ziel: Gewicht halten → Abnehmen',
      'Tempo: – → 0,5 kg pro Woche',
      'Zielgewicht: keins → 72 kg',
      'Kalorien: 2.000 kcal → 1.800 kcal',
      'Eiweiß: 120 g → 140 g',
    ]);
    expect(await session.repo('targets').query()).toHaveLength(1);

    await user.click(within(card).getByRole('button', { name: 'Übernehmen' }));
    await within(card).findByText('Ziele gespeichert. Die Tagesziele gelten ab heute.');
    expect(within(card).getByRole('link', { name: 'Ziele ansehen' }).getAttribute('href')).toBe(
      '/einstellungen/ziele',
    );
    // a new version from today; values not in the proposal come from the local current target
    const targets = await session.repo('targets').query();
    expect(targets).toHaveLength(2);
    const current = targetForDate(targets, toLocalDate())!;
    expect(current.id).not.toBe(old.id);
    expect(current).toMatchObject({
      valid_from: toLocalDate(),
      day_type: 'all',
      kcal: 1800,
      protein_g: 140,
      carbs_g: 240,
      fat_g: 70,
      fibre_g: 32,
    });
    expect(await session.repo('profiles').get(profile.id)).toMatchObject({
      goal: 'lose',
      pace_kg_week: 0.5,
      target_weight_kg: 72,
      activity: 'light',
      sex: 'female',
    });
  });

  it('hides nutrient numbers in no-numbers mode', async () => {
    profileState.current = { no_numbers: true, show_calories: false };
    sendChat.mockResolvedValueOnce({ reply: 'Vorschlag unten.', proposals: [proposal] });
    renderChat();
    await ask('Neue Ziele bitte');
    const card = await screen.findByTestId('chat-targets-proposal');
    expect(card.textContent).toContain('Ziel: Gewicht halten → Abnehmen');
    expect(card.textContent).toContain('Kalorien: wird geändert');
    expect(card.textContent).not.toContain('kcal');
    expect(card.textContent).not.toContain('140');
  });

  it('refuses without a profile or without any target, before writing anything', async () => {
    expect(await applyTargetsProposal(session.repo, proposal)).toBe('no_profile');
    expect(await session.repo('targets').query()).toHaveLength(0);
    const noTargets: ChatTargetsProposal = {
      ...proposal,
      before: { ...before, kcal: null, protein_g: null, carbs_g: null, fat_g: null, fibre_g: null },
      profile: {},
    };
    expect(await applyTargetsProposal(session.repo, noTargets)).toBe('no_targets');
    // without a local target the values the server saw are used
    expect(await applyTargetsProposal(session.repo, { ...proposal, profile: {} })).toBe('saved');
    expect(await session.repo('targets').query()).toEqual([
      expect.objectContaining({ kcal: 1800, protein_g: 140, carbs_g: 230, fat_g: 67, fibre_g: 30 }),
    ]);
  });
});

describe('chat timeout', () => {
  it('gives up after the client timeout with a hint and a retry', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      sendChat.mockImplementationOnce(
        (_r, signal?: AbortSignal) =>
          new Promise((_, reject) =>
            signal?.addEventListener('abort', () => reject(new DOMException('x', 'AbortError'))),
          ),
      );
      renderChat();
      await ask('Hallo');
      await vi.advanceTimersByTimeAsync(86_000);
      expect(await screen.findByText(/zu lange gedauert/)).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Erneut senden' })).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });
});
