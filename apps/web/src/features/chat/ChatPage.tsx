import {
  Fragment,
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';
import { CHAT_MAX_MESSAGE_CHARS, type ChatProposal } from '@sumlife/shared';
import { Button, Spinner, cn } from '../../components/ui';
import { useOnlineStatus } from '../../app/SyncStatusIndicator';
import { t } from '../../i18n';
import { useSessionUser } from '../auth/session';
import { VoiceButton, appendTranscript } from '../voice';
import {
  DeleteProposalCard,
  LogProposalCard,
  RecipePortionProposalCard,
  RecipeProposalCard,
  UpdateProposalCard,
  WeightProposalCard,
} from './ProposalCards';
import { useChat, type ChatEntry, type ProposalState } from './useChat';

const EXAMPLES = ['week', 'training', 'log', 'recipe'] as const;

/** **bold** inside a line. */
function inline(text: string): ReactNode[] {
  return text
    .split(/(\*\*[^*]+\*\*)/g)
    .map((part, i) =>
      part.startsWith('**') && part.endsWith('**') && part.length > 4 ? (
        <strong key={i}>{part.slice(2, -2)}</strong>
      ) : (
        <Fragment key={i}>{part}</Fragment>
      ),
    );
}

/** Paragraphs and "- " lists of an assistant answer (no HTML is ever interpreted). */
export function MessageText({ text }: { text: string }) {
  const blocks: ReactNode[] = [];
  let list: string[] = [];
  let paragraph: string[] = [];
  const flushList = () => {
    if (list.length === 0) return;
    blocks.push(
      <ul key={blocks.length} className="list-disc pl-5">
        {list.map((item, i) => (
          <li key={i}>{inline(item)}</li>
        ))}
      </ul>,
    );
    list = [];
  };
  const flushParagraph = () => {
    if (paragraph.length === 0) return;
    blocks.push(<p key={blocks.length}>{inline(paragraph.join(' '))}</p>);
    paragraph = [];
  };
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    const item = /^(?:[-*•]|\d+\.)\s+(.*)$/.exec(line);
    if (item) {
      flushParagraph();
      list.push(item[1]!);
    } else if (line === '') {
      flushParagraph();
      flushList();
    } else {
      flushList();
      paragraph.push(line);
    }
  }
  flushParagraph();
  flushList();
  return <div className="flex flex-col gap-2">{blocks}</div>;
}

function ProposalCard({
  proposal,
  state,
  keyPrefix,
  onChange,
}: {
  proposal: ChatProposal;
  state: ProposalState;
  keyPrefix: string;
  onChange: (state: ProposalState) => void;
}) {
  const props = { state, onChange };
  switch (proposal.type) {
    case 'log':
      return <LogProposalCard proposal={proposal} keyPrefix={keyPrefix} {...props} />;
    case 'recipe':
      return <RecipeProposalCard proposal={proposal} keyPrefix={keyPrefix} {...props} />;
    case 'weight':
      return <WeightProposalCard proposal={proposal} {...props} />;
    case 'recipe_portion':
      return <RecipePortionProposalCard proposal={proposal} {...props} />;
    case 'delete':
      return <DeleteProposalCard proposal={proposal} {...props} />;
    case 'update':
      return <UpdateProposalCard proposal={proposal} {...props} />;
  }
}

function Bubble({ entry, children }: { entry: ChatEntry; children?: ReactNode }) {
  const mine = entry.role === 'user';
  return (
    <li
      className={cn('flex flex-col gap-2', mine ? 'items-end' : 'items-start')}
      data-testid={mine ? 'chat-user-message' : 'chat-assistant-message'}
    >
      <div
        className={cn(
          'max-w-[85%] rounded-2xl px-4 py-2',
          mine
            ? 'rounded-br-md bg-primary text-primary-fg'
            : entry.error
              ? 'rounded-bl-md border border-danger bg-surface text-fg'
              : 'rounded-bl-md border border-border bg-surface text-fg',
        )}
      >
        <span className="sr-only">{mine ? t('chat.you') : t('chat.assistant')}: </span>
        {mine ? (
          <p className="whitespace-pre-wrap">{entry.text}</p>
        ) : (
          <MessageText text={entry.text} />
        )}
      </div>
      {children}
    </li>
  );
}

/**
 * Assistent (ADR-0076): a chat with Gemini about the user's own data. Answers may carry
 * proposals (entries, a recipe) that are saved only after confirmation.
 */
export default function ChatPage() {
  const user = useSessionUser();
  const online = useOnlineStatus();
  const { entries, busy, send, retry, reset, updateProposal } = useChat(user?.id ?? null);
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const inputId = useId();
  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView?.({ block: 'end', behavior: 'smooth' });
  }, [entries.length, busy]);

  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    if (text.trim().length > CHAT_MAX_MESSAGE_CHARS) {
      setError(t('chat.tooLong', { max: CHAT_MAX_MESSAGE_CHARS }));
      return;
    }
    if (!text.trim() || busy || !online) return;
    setError(null);
    send(text);
    setText('');
  };

  const last = entries.at(-1);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-bold">{t('chat.title')}</h1>
        {entries.length > 0 && (
          <Button
            variant="ghost"
            onClick={() => {
              reset();
              inputRef.current?.focus();
            }}
          >
            {t('chat.newChat')}
          </Button>
        )}
      </div>

      {entries.length === 0 && (
        <section className="flex flex-col gap-3" aria-label={t('chat.examplesLabel')}>
          <p className="text-muted">{t('chat.intro')}</p>
          <ul className="flex flex-col gap-2">
            {EXAMPLES.map((key) => (
              <li key={key}>
                <button
                  type="button"
                  disabled={!online || busy}
                  onClick={() => send(t(`chat.examples.${key}`))}
                  className="min-h-tap w-full rounded-xl border border-border bg-surface px-4 py-2 text-left hover:bg-surface-2 disabled:opacity-60"
                >
                  {t(`chat.examples.${key}`)}
                </button>
              </li>
            ))}
          </ul>
          <p className="text-xs text-muted">{t('chat.privacy')}</p>
        </section>
      )}

      <ol className="flex flex-col gap-4" aria-live="polite" data-testid="chat-messages">
        {entries.map((entry) => (
          <Bubble key={entry.id} entry={entry}>
            {entry.proposals?.map((p, i) => {
              const onChange = (state: Parameters<typeof updateProposal>[2]) =>
                updateProposal(entry.id, i, state);
              const keyPrefix = `${entry.id}-${i}`;
              return (
                <div key={keyPrefix} className="w-full">
                  <ProposalCard
                    proposal={p.proposal}
                    state={p.state}
                    keyPrefix={keyPrefix}
                    onChange={onChange}
                  />
                </div>
              );
            })}
            {entry.error && entry === last && (
              <Button variant="secondary" disabled={busy || !online} onClick={retry}>
                {t('chat.retry')}
              </Button>
            )}
          </Bubble>
        ))}
      </ol>
      {busy && (
        <div className="flex items-center gap-2 text-sm text-muted" role="status">
          <Spinner />
          {t('chat.thinking')}
        </div>
      )}
      <div ref={endRef} />

      <form
        onSubmit={submit}
        className="sticky bottom-24 flex flex-col gap-2 rounded-card border border-border bg-surface p-3 shadow-sm"
      >
        {!online && (
          <p className="text-sm text-warning" role="status">
            {t('chat.offline')}
          </p>
        )}
        <label htmlFor={inputId} className="sr-only">
          {t('chat.inputLabel')}
        </label>
        <textarea
          id={inputId}
          ref={inputRef}
          value={text}
          rows={2}
          placeholder={t('chat.placeholder')}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            // Enter sends on a keyboard; Shift+Enter adds a line
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              submit();
            }
          }}
          className="w-full resize-none rounded-xl border border-border bg-bg px-3 py-2"
        />
        {error && (
          <p className="text-sm text-danger" role="alert">
            {error}
          </p>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0 max-w-full [overflow-wrap:anywhere]">
            <VoiceButton
              disabled={busy}
              onTranscript={(transcript) =>
                setText((current) => appendTranscript(current, transcript))
              }
            />
          </div>
          <Button type="submit" disabled={!online || busy || text.trim() === ''}>
            {t('chat.send')}
          </Button>
        </div>
      </form>
    </div>
  );
}
