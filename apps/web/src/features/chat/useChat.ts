import { useCallback, useEffect, useRef, useState } from 'react';
import {
  CHAT_MAX_MESSAGES,
  chatProposalSchema,
  toLocalDate,
  type ChatMessage,
  type ChatProposal,
} from '@sumlife/shared';
import { sendChat } from '../../api/sumlife';
import { describeAiError } from '../photo/queue';
import { t } from '../../i18n';

/** What happened to a proposal in this chat (shown on its card). */
export type ProposalState =
  { status: 'open' } | { status: 'saved'; count?: number } | { status: 'discarded' };

export type ChatProposalEntry = { proposal: ChatProposal; state: ProposalState };

export type ChatEntry = {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  proposals?: ChatProposalEntry[];
  /** A failed assistant turn: shown with a retry button, never sent back to the model. */
  error?: boolean;
};

const STORAGE_PREFIX = 'sumlife.chat.';
export const CHAT_CLIENT_TIMEOUT_MS = 85_000;

/**
 * The conversation is kept per user in sessionStorage only (ADR-0076): it survives navigation
 * and reloads but is never synced or stored on the server.
 */
export function loadChat(userId: string): ChatEntry[] {
  try {
    const raw = sessionStorage.getItem(STORAGE_PREFIX + userId);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return [];
    // proposal types this version no longer has (e.g. recipes, ADR-0086) are dropped
    return (parsed as ChatEntry[]).map((e) =>
      e.proposals
        ? {
            ...e,
            proposals: e.proposals.filter((p) => chatProposalSchema.safeParse(p.proposal).success),
          }
        : e,
    );
  } catch {
    return [];
  }
}

function storeChat(userId: string, entries: ChatEntry[]) {
  try {
    if (entries.length === 0) sessionStorage.removeItem(STORAGE_PREFIX + userId);
    else sessionStorage.setItem(STORAGE_PREFIX + userId, JSON.stringify(entries));
  } catch {
    // storage full or blocked: the chat still works for this page view
  }
}

/** The messages sent to the server: user and assistant texts, without failed turns. */
export function requestMessages(entries: readonly ChatEntry[]): ChatMessage[] {
  return entries
    .filter((e) => !e.error && e.text.trim() !== '')
    .map((e) => ({ role: e.role, text: e.text }))
    .slice(-CHAT_MAX_MESSAGES);
}

function browserTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Berlin';
  } catch {
    return 'Europe/Berlin';
  }
}

let counter = 0;
function newId() {
  counter += 1;
  return `${Date.now().toString(36)}-${counter}`;
}

export function useChat(userId: string | null) {
  const [entries, setEntries] = useState<ChatEntry[]>(() => (userId ? loadChat(userId) : []));
  const [busy, setBusy] = useState(false);
  const abort = useRef<AbortController | null>(null);

  useEffect(() => {
    if (userId) storeChat(userId, entries);
  }, [userId, entries]);
  useEffect(() => () => abort.current?.abort(), []);

  const ask = useCallback(async (history: ChatEntry[]) => {
    setBusy(true);
    const controller = new AbortController();
    abort.current = controller;
    // the server answers within ~70 s (ADR-0077); never leave the chat spinning
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, CHAT_CLIENT_TIMEOUT_MS);
    try {
      const response = await sendChat(
        { messages: requestMessages(history), today: toLocalDate(), tz: browserTimeZone() },
        controller.signal,
      );
      setEntries([
        ...history,
        {
          id: newId(),
          role: 'assistant',
          text: response.reply,
          proposals: response.proposals.map((proposal) => ({
            proposal,
            state: { status: 'open' },
          })),
        },
      ]);
    } catch (error) {
      if (controller.signal.aborted && !timedOut) return;
      const text = timedOut ? t('chat.timeout') : describeAiError(error).message;
      setEntries([...history, { id: newId(), role: 'assistant', text, error: true }]);
    } finally {
      clearTimeout(timer);
      if (abort.current === controller) abort.current = null;
      setBusy(false);
    }
  }, []);

  const send = useCallback(
    (text: string) => {
      const trimmed = text.trim();
      if (!trimmed || busy) return;
      const history = [
        ...entries.filter((e) => !e.error),
        { id: newId(), role: 'user' as const, text: trimmed },
      ];
      setEntries(history);
      void ask(history);
    },
    [ask, busy, entries],
  );

  /** Sends the conversation again after a failed turn. */
  const retry = useCallback(() => {
    if (busy) return;
    const history = entries.filter((e) => !e.error);
    if (history.at(-1)?.role !== 'user') return;
    setEntries(history);
    void ask(history);
  }, [ask, busy, entries]);

  const reset = useCallback(() => {
    abort.current?.abort();
    setBusy(false);
    setEntries([]);
  }, []);

  const updateProposal = useCallback((entryId: string, index: number, state: ProposalState) => {
    setEntries((current) =>
      current.map((e) =>
        e.id === entryId && e.proposals
          ? {
              ...e,
              proposals: e.proposals.map((p, i) => (i === index ? { ...p, state } : p)),
            }
          : e,
      ),
    );
  }, []);

  return { entries, busy, send, retry, reset, updateProposal };
}
