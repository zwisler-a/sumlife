import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { ClientResponseError } from 'pocketbase';
import {
  chatResponseSchema,
  emptyNutrients,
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
const { saveWeightProposal, logRecipePortionProposal, deleteEntriesProposal, applyUpdateProposal } =
  await import('./actions');
const { saveRecipe } = await import('../recipes/actions');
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

  it('saves a proposed recipe, or discards it', async () => {
    const recipe = {
      type: 'recipe' as const,
      name: 'Linsen-Curry',
      servings: 2,
      items: [
        {
          name_de: 'Rote Linsen',
          grams: 200,
          confidence: 'high' as const,
          nutrients_per_100: per100(340, 24),
        },
        {
          name_de: 'Kokosmilch',
          grams: 200,
          confidence: 'high' as const,
          nutrients_per_100: per100(180, 2),
        },
      ],
    };
    sendChat.mockResolvedValueOnce({ reply: 'Hier ist ein Rezept.', proposals: [recipe, recipe] });
    renderChat();
    const user = await ask('Ich will Curry kochen');
    const [first, second] = await screen.findAllByTestId('chat-recipe-proposal');
    expect(first!.textContent).toContain('2 Portionen');
    expect(first!.textContent).toContain('520 kcal');

    await user.click(within(second!).getByRole('button', { name: 'Verwerfen' }));
    await user.click(within(first!).getByRole('button', { name: 'Rezept speichern' }));
    await within(first!).findByRole('link', { name: 'Rezept öffnen' });
    const recipes = await session.repo('recipes').query();
    expect(recipes).toHaveLength(1);
    expect(recipes[0]).toMatchObject({ name: 'Linsen-Curry', yield_servings: 2 });
    expect(recipes[0]!.items).toHaveLength(2);
    expect(recipes[0]!.nutrients_per_serving!.kcal).toBeCloseTo(520, 6);
    expect(await session.repo('foods').query()).toHaveLength(2);
  });

  it('hides calories in no-numbers mode', async () => {
    profileState.current = { no_numbers: true, show_calories: false };
    sendChat.mockResolvedValueOnce({
      reply: 'Rezept',
      proposals: [
        {
          type: 'recipe',
          name: 'Suppe',
          servings: 1,
          items: [
            {
              name_de: 'Karotte',
              grams: 300,
              confidence: 'high',
              nutrients_per_100: per100(40),
            },
          ],
        },
      ],
    });
    renderChat();
    await ask('Suppe');
    const card = await screen.findByTestId('chat-recipe-proposal');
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

  it('logs servings of a saved recipe and fails for a missing one', async () => {
    const recipe = await saveRecipe(session.repo, {
      name: 'Chili',
      yield_servings: 4,
      items: [{ food_id: 'b', name: 'Bohnen', grams: 800, nutrients_per_100: per100(100, 7) }],
    });
    const proposal = {
      type: 'recipe_portion' as const,
      date: '2026-12-07',
      time: '19:00',
      recipe_id: recipe.id,
      recipe_name: 'Chili',
      servings: 1.5,
      kcal: 300,
    };
    const entry = await logRecipePortionProposal(session.repo, proposal);
    expect(entry).toMatchObject({ recipe: recipe.id, quantity: 1.5, date: '2026-12-07' });
    expect(entry.nutrients.kcal).toBeCloseTo(300, 6);
    await expect(
      logRecipePortionProposal(session.repo, { ...proposal, recipe_id: 'gibtesnicht0000' }),
    ).rejects.toThrow('recipe not found');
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
