import { useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import {
  formatDateLongDe,
  reviewItemNutrients,
  reviewItemsFromResult,
  toLocalDate,
  type ChatLogProposal,
  type ChatRecipeProposal,
  type RecipeItem,
} from '@sumlife/shared';
import { Button, Card } from '../../components/ui';
import { useDataSession } from '../../data';
import { formatNumber, t } from '../../i18n';
import { AiReview } from '../photo/AiReview';
import { resolveFoodIds } from '../photo/confirm';
import { recipeEditPath, saveRecipe } from '../recipes';
import { useNumbersVisible } from '../numbers/useNumbersVisible';
import type { ProposalState } from './useChat';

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

/** A recipe the assistant suggests: ingredients and servings; "Rezept speichern" creates it. */
export function RecipeProposalCard({
  proposal,
  state,
  keyPrefix,
  onChange,
}: {
  proposal: ChatRecipeProposal;
  state: ProposalState;
  keyPrefix: string;
  onChange: (state: ProposalState) => void;
}) {
  const session = useDataSession();
  const numbers = useNumbersVisible();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const items = useMemo(
    () => reviewItemsFromResult({ items: proposal.items }, keyPrefix),
    [proposal.items, keyPrefix],
  );
  const kcalPerServing = useMemo(
    () => items.reduce((sum, i) => sum + reviewItemNutrients(i).kcal, 0) / proposal.servings,
    [items, proposal.servings],
  );

  const save = async () => {
    if (!session) return;
    setSaving(true);
    setError(null);
    try {
      const ids = await resolveFoodIds(session, items);
      const recipeItems: RecipeItem[] = items.map((item, i) => ({
        food_id: ids[i]!,
        name: item.name,
        grams: item.grams ?? 0,
        nutrients_per_100: item.nutrients_per_100,
      }));
      const recipe = await saveRecipe(session.repo, {
        name: proposal.name,
        yield_servings: proposal.servings,
        items: recipeItems.filter((i) => i.grams > 0),
        source_url: '',
      });
      onChange({ status: 'saved', recipeId: recipe.id, name: recipe.name });
    } catch {
      setError(t('chat.proposal.saveError'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card
      title={t('chat.proposal.recipeTitle')}
      aria-label={t('chat.proposal.recipeTitle')}
      data-testid="chat-recipe-proposal"
    >
      <div className="flex flex-col gap-3">
        <div>
          <p className="font-semibold">{proposal.name}</p>
          <p className="text-sm text-muted">
            {proposal.servings === 1
              ? t('chat.proposal.servingsOne')
              : t('chat.proposal.servings', { count: proposal.servings })}
            {numbers &&
              ` · ${t('chat.proposal.perServing', { kcal: formatNumber(Math.round(kcalPerServing)) })}`}
          </p>
        </div>
        <section aria-label={t('chat.proposal.ingredients')}>
          <h3 className="text-sm font-semibold">{t('chat.proposal.ingredients')}</h3>
          <ul className="mt-1 flex list-disc flex-col gap-0.5 pl-5 text-sm">
            {items.map((item) => (
              <li key={item.key}>
                {t('chat.proposal.ingredient', {
                  grams: formatNumber(item.grams ?? 0),
                  unit: item.base_unit,
                  name: item.name,
                })}
              </li>
            ))}
          </ul>
        </section>
        {state.status === 'open' ? (
          <div className="flex flex-wrap gap-2">
            <Button loading={saving} onClick={() => void save()}>
              {t('chat.proposal.saveRecipe')}
            </Button>
            <Button
              variant="secondary"
              disabled={saving}
              onClick={() => onChange({ status: 'discarded' })}
            >
              {t('chat.proposal.discard')}
            </Button>
          </div>
        ) : state.status === 'saved' ? (
          <Done>
            {t('chat.proposal.recipeSaved', { name: state.name ?? proposal.name })}
            {state.recipeId && (
              <Link
                to={recipeEditPath(state.recipeId)}
                className="font-medium text-primary underline"
              >
                {t('chat.proposal.openRecipe')}
              </Link>
            )}
          </Done>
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
