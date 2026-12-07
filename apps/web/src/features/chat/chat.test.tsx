import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { ClientResponseError } from 'pocketbase';
import { emptyNutrients, type ChatRequest, type ChatResponse } from '@sumlife/shared';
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
const sendChat = vi.hoisted(() => vi.fn<(r: ChatRequest) => Promise<ChatResponse>>());
vi.mock('../../api/sumlife', async (importOriginal) => {
  const mod = await importOriginal<typeof ApiModule>();
  return { ...mod, sendChat };
});

// imported after the mocks
const { default: ChatPage, MessageText } = await import('./ChatPage');
const { loadChat, requestMessages } = await import('./useChat');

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
