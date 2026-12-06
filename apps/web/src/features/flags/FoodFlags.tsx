import { flagConflicts, foodFlags, type FlagConflict, type FlaggedFood } from '@sumlife/shared';
import { t } from '../../i18n';

const listFormat = new Intl.ListFormat('de-DE', { style: 'long', type: 'conjunction' });

function allergenName(key: string): string {
  return t(`flags.allergens.${key as 'gluten'}`);
}

function dietName(key: string): string {
  return t(`flags.diet.${key as 'vegan'}`);
}

/** Short German name of a conflict, e.g. "vegan" or "Erdnüsse". */
export function conflictLabel(c: FlagConflict): string {
  return c.kind === 'diet' ? dietName(c.pref) : allergenName(c.allergen);
}

/** Full sentence for a conflict. */
export function conflictText(c: FlagConflict): string {
  return c.kind === 'diet'
    ? t('flags.conflictDiet', {
        pref: dietName(c.pref),
        allergens: listFormat.format(c.allergens.map(allergenName)),
      })
    : t('flags.conflictAllergen', { allergen: allergenName(c.allergen) });
}

/** Diet flags and allergens of a food as small chips (NUT-7). Renders nothing when unknown. */
export function FoodFlagChips({ food }: { food: FlaggedFood }) {
  const { allergens, diet } = foodFlags(food);
  if (allergens.length === 0 && diet.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-1 text-xs" data-testid="food-flags">
      {diet.map((d) => (
        <span key={d} className="rounded-full bg-primary-soft px-2 py-0.5 text-fg">
          {dietName(d)}
        </span>
      ))}
      {allergens.length > 0 && (
        <span className="text-muted">
          {t('flags.contains', { list: allergens.map(allergenName).join(', ') })}
        </span>
      )}
    </div>
  );
}

/** Compact marker for a search result that conflicts with the user's preferences. */
export function ConflictBadge({ food, prefs }: { food: FlaggedFood; prefs: readonly string[] }) {
  const conflicts = flagConflicts(food, prefs);
  if (conflicts.length === 0) return null;
  return (
    <span
      className="inline-flex items-center rounded-full bg-danger px-2 py-0.5 text-xs font-medium text-danger-fg"
      data-testid="flag-conflict-badge"
      title={conflicts.map(conflictText).join(' ')}
    >
      <span aria-hidden="true">{t('flags.conflictBadge')}</span>
      <span className="sr-only">
        {t('flags.conflictBadgeLabel', { list: conflicts.map(conflictLabel).join(', ') })}
      </span>
    </span>
  );
}

/** Warning on the quantity screen when a food conflicts with the user's preferences. */
export function ConflictWarning({ food, prefs }: { food: FlaggedFood; prefs: readonly string[] }) {
  const conflicts = flagConflicts(food, prefs);
  if (conflicts.length === 0) return null;
  return (
    <div
      role="alert"
      className="rounded-xl border border-danger p-3 text-sm"
      data-testid="flag-conflict-warning"
    >
      <p className="font-semibold text-danger">{t('flags.conflictTitle')}</p>
      <ul className="mt-1 list-disc pl-5">
        {conflicts.map((c) => (
          <li key={c.kind === 'diet' ? c.pref : c.allergen}>{conflictText(c)}</li>
        ))}
      </ul>
    </div>
  );
}
