import { Link } from 'react-router';
import { EmptyState, Spinner } from '../../components/ui';
import { useDataSession, useLiveRecords } from '../../data';
import { formatNumber, t } from '../../i18n';
import { useNumbersVisible } from '../numbers/useNumbersVisible';
import { CUSTOM_FOOD_NEW_PATH, OWN_FOODS_PATH, customFoodEditPath, ownFoods } from './actions';

const linkButton =
  'inline-flex min-h-tap items-center justify-center rounded-xl bg-primary px-4 font-medium text-primary-fg hover:opacity-90';

/** Einstellungen → Eigene Lebensmittel (DB-3; moved here from the Vorlagen page, ADR-0089). */
export default function OwnFoodsPage() {
  const session = useDataSession();
  const foods = useLiveRecords('foods', (repo) => (session ? ownFoods(repo, session.userId) : []), [
    session?.userId,
  ]);
  const numbers = useNumbersVisible();
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-bold">{t('foods.own.title')}</h1>
      <Link to={CUSTOM_FOOD_NEW_PATH} state={{ returnTo: OWN_FOODS_PATH }} className={linkButton}>
        {t('foods.own.newFood')}
      </Link>
      {foods === undefined ? (
        <div className="flex justify-center py-10">
          <Spinner />
        </div>
      ) : foods.length === 0 ? (
        <EmptyState title={t('foods.own.emptyTitle')} description={t('foods.own.emptyText')} />
      ) : (
        <ul className="flex flex-col gap-2" aria-label={t('foods.own.listLabel')}>
          {foods.map((f) => (
            <li
              key={f.id}
              className="relative flex min-h-tap flex-col rounded-card border border-border bg-surface px-4 py-3 hover:bg-surface-2"
            >
              <span className="font-medium">
                <Link
                  to={customFoodEditPath(f.id)}
                  state={{ returnTo: OWN_FOODS_PATH }}
                  aria-label={t('foods.own.editLabel', { name: f.name_de })}
                  className="stretched rounded-card"
                >
                  {f.name_de}
                </Link>
                {f.brand && <span className="text-muted"> · {f.brand}</span>}
              </span>
              <span className="text-sm text-muted">
                {numbers
                  ? t('foods.own.summary', {
                      kcal: formatNumber(Math.round(f.nutrients_per_100.kcal)),
                      unit: f.base_unit,
                    })
                  : t('foods.own.summaryNoNumbers', { unit: f.base_unit })}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
