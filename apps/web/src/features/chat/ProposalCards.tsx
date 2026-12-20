import { useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import {
  formatDateLongDe,
  reviewItemsFromResult,
  toLocalDate,
  type ChatDeleteProposal,
  type ChatLogProposal,
  type ChatUpdateProposal,
  type ChatWeightProposal,
} from '@sumlife/shared';
import { Button, Card } from '../../components/ui';
import { useDataSession } from '../../data';
import { formatNumber, t } from '../../i18n';
import { AiReview } from '../photo/AiReview';
import { useNumbersVisible } from '../numbers/useNumbersVisible';
import type { ProposalState } from './useChat';
import { applyUpdateProposal, deleteEntriesProposal, saveWeightProposal } from './actions';

function dayLink(date: string) {
  return date === toLocalDate() ? '/' : `/?datum=${date}`;
}

function Done({ children }: { children: ReactNode }) {
  return (
    <p className="flex flex-wrap items-center gap-x-2 text-sm" role="status">
      <span aria-hidden="true" className="text-primary">
        ✓
      </span>
      {children}
    </p>
  );
}

/**
 * Entries the assistant suggests: the regular AI review list (edit amounts, remove or add items),
 * saved only when the user confirms (ADR-0076). Entries get input method "text".
 */
export function LogProposalCard({
  proposal,
  state,
  keyPrefix,
  onChange,
}: {
  proposal: ChatLogProposal;
  state: ProposalState;
  keyPrefix: string;
  onChange: (state: ProposalState) => void;
}) {
  const items = useMemo(
    () => reviewItemsFromResult({ items: proposal.items }, keyPrefix),
    [proposal.items, keyPrefix],
  );
  const title = t('chat.proposal.logTitle', {
    date: formatDateLongDe(proposal.date),
    time: proposal.time,
  });
  return (
    <Card title={title} aria-label={title} data-testid="chat-log-proposal">
      {state.status === 'open' ? (
        <AiReview
          initialItems={items}
          date={proposal.date}
          time={proposal.time}
          inputMethod="text"
          onConfirmed={(saved) => onChange({ status: 'saved', count: saved.length })}
          onDiscard={() => onChange({ status: 'discarded' })}
        />
      ) : state.status === 'saved' ? (
        <Done>
          {state.count === 1
            ? t('chat.proposal.logSavedOne')
            : t('chat.proposal.logSaved', { count: state.count ?? 0 })}
          <Link to={dayLink(proposal.date)} className="font-medium text-primary underline">
            {t('chat.proposal.openDay')}
          </Link>
        </Done>
      ) : (
        <p className="text-sm text-muted">{t('chat.proposal.discarded')}</p>
      )}
    </Card>
  );
}

function whenText(date: string, time: string) {
  return t('chat.proposal.when', { date: formatDateLongDe(date), time });
}

/**
 * A short proposal (weight, delete, change amounts): what will happen, then
 * one confirm button and "Verwerfen". `apply` returns the state to show afterwards.
 */
function ActionProposalCard({
  title,
  testId,
  state,
  confirmLabel,
  danger,
  apply,
  onChange,
  done,
  children,
}: {
  title: string;
  testId: string;
  state: ProposalState;
  confirmLabel: string;
  danger?: boolean;
  apply: () => Promise<ProposalState>;
  onChange: (state: ProposalState) => void;
  done: (state: Extract<ProposalState, { status: 'saved' }>) => ReactNode;
  children: ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      onChange(await apply());
    } catch (e) {
      setError(e instanceof ProposalError ? e.message : t('chat.proposal.saveError'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card title={title} aria-label={title} data-testid={testId}>
      <div className="flex flex-col gap-3">
        {children}
        {state.status === 'open' ? (
          <div className="flex flex-wrap gap-2">
            <Button
              variant={danger ? 'danger' : 'primary'}
              loading={busy}
              onClick={() => void run()}
            >
              {confirmLabel}
            </Button>
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => onChange({ status: 'discarded' })}
            >
              {t('chat.proposal.discard')}
            </Button>
          </div>
        ) : state.status === 'saved' ? (
          <Done>{done(state)}</Done>
        ) : (
          <p className="text-sm text-muted">{t('chat.proposal.discarded')}</p>
        )}
        {error && (
          <p className="text-sm text-danger" role="alert">
            {error}
          </p>
        )}
      </div>
    </Card>
  );
}

/** An error whose (German) message is shown as is. */
class ProposalError extends Error {}

type CardProps<P> = {
  proposal: P;
  state: ProposalState;
  onChange: (state: ProposalState) => void;
};

function DayLink({ date }: { date: string }) {
  return (
    <Link to={dayLink(date)} className="font-medium text-primary underline">
      {t('chat.proposal.openDay')}
    </Link>
  );
}

export function WeightProposalCard({ proposal, state, onChange }: CardProps<ChatWeightProposal>) {
  const session = useDataSession();
  return (
    <ActionProposalCard
      title={t('chat.proposal.weightTitle')}
      testId="chat-weight-proposal"
      state={state}
      onChange={onChange}
      confirmLabel={t('chat.proposal.confirm')}
      apply={async () => {
        await saveWeightProposal(session!.repo, proposal);
        return { status: 'saved' };
      }}
      done={() => (
        <>
          {t('chat.proposal.weightSaved')}
          <Link to="/fortschritt/gewicht" className="font-medium text-primary underline">
            {t('chat.proposal.openWeight')}
          </Link>
        </>
      )}
    >
      <p>
        <span className="text-xl font-semibold">
          {t('chat.proposal.weightValue', { kg: formatNumber(proposal.weight_kg) })}
        </span>
        <span className="block text-sm text-muted">{whenText(proposal.date, proposal.time)}</span>
      </p>
    </ActionProposalCard>
  );
}

export function DeleteProposalCard({ proposal, state, onChange }: CardProps<ChatDeleteProposal>) {
  const session = useDataSession();
  const numbers = useNumbersVisible();
  return (
    <ActionProposalCard
      title={t('chat.proposal.deleteTitle')}
      testId="chat-delete-proposal"
      state={state}
      onChange={onChange}
      danger
      confirmLabel={t('chat.proposal.deleteConfirm')}
      apply={async () => {
        const count = await deleteEntriesProposal(session!.repo, proposal);
        if (count === 0) throw new ProposalError(t('chat.proposal.nothingLeft'));
        return { status: 'saved', count };
      }}
      done={(s) => (
        <>
          {s.count === 1
            ? t('chat.proposal.deletedOne')
            : t('chat.proposal.deleted', { count: s.count ?? 0 })}
          <DayLink date={proposal.date} />
        </>
      )}
    >
      <div>
        <p className="text-sm text-muted">{formatDateLongDe(proposal.date)}</p>
        <ul className="mt-1 flex flex-col gap-0.5">
          {proposal.entries.map((e) => (
            <li key={e.id} className="flex justify-between gap-3">
              <span className="min-w-0 break-words">
                {t('chat.proposal.entryLine', { time: e.time, name: e.name })}
              </span>
              {numbers && <span className="shrink-0 text-muted">{formatNumber(e.kcal)} kcal</span>}
            </li>
          ))}
        </ul>
      </div>
    </ActionProposalCard>
  );
}

export function UpdateProposalCard({ proposal, state, onChange }: CardProps<ChatUpdateProposal>) {
  const session = useDataSession();
  const numbers = useNumbersVisible();
  return (
    <ActionProposalCard
      title={t('chat.proposal.updateTitle')}
      testId="chat-update-proposal"
      state={state}
      onChange={onChange}
      confirmLabel={t('chat.proposal.updateConfirm')}
      apply={async () => {
        const count = await applyUpdateProposal(session!.repo, proposal);
        if (count === 0) throw new ProposalError(t('chat.proposal.nothingLeft'));
        return { status: 'saved', count };
      }}
      done={() => (
        <>
          {t('chat.proposal.updated')}
          <DayLink date={proposal.date} />
        </>
      )}
    >
      <div>
        <p className="text-sm text-muted">{formatDateLongDe(proposal.date)}</p>
        <ul className="mt-1 flex flex-col gap-0.5">
          {proposal.changes.map((c) => (
            <li key={c.id} className="flex justify-between gap-3">
              <span className="min-w-0 break-words">
                {t('chat.proposal.updateLine', {
                  name: c.name,
                  from: formatNumber(c.grams),
                  to: formatNumber(c.new_grams),
                })}
              </span>
              {numbers && (
                <span className="shrink-0 text-muted">
                  {formatNumber(c.kcal)} → {formatNumber(c.new_kcal)} kcal
                </span>
              )}
            </li>
          ))}
        </ul>
      </div>
    </ActionProposalCard>
  );
}
