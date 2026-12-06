import { useState } from 'react';
import { Link } from 'react-router';
import { Button, Card, Spinner } from '../../components/ui';
import { t } from '../../i18n';
import { WeightChart } from './WeightChart';
import { WeightEntryDialog } from './WeightEntryDialog';
import { formatKg, pointsInRange, useWeightTrend } from './weightData';
import { SourceBadge } from './SourceBadge';

/** Weight overview on the Fortschritt page: latest value, trend, 30-day chart, add button. */
export function WeightCard() {
  const points = useWeightTrend();
  const [adding, setAdding] = useState(false);
  const last = points?.[points.length - 1];
  const recent = points ? pointsInRange(points, 'd30') : [];

  return (
    <Card
      title={t('weight.title')}
      actions={
        <Link to="/fortschritt/gewicht" className="text-sm text-primary underline">
          {t('weight.showAll')}
        </Link>
      }
      data-testid="weight-card"
    >
      {!points ? (
        <Spinner />
      ) : !last ? (
        <p className="mb-3 text-sm text-muted">{t('weight.emptyHint')}</p>
      ) : (
        <div className="mb-3 flex flex-col gap-3">
          <dl className="grid grid-cols-2 gap-3">
            <div>
              <dt className="text-sm text-muted">{t('weight.current')}</dt>
              <dd className="flex items-center gap-2 text-xl font-semibold">
                <span data-testid="weight-current">
                  {t('weight.kg', { value: formatKg(last.weight_kg) })}
                </span>
                <SourceBadge source={last.source} />
              </dd>
            </div>
            <div>
              <dt className="text-sm text-muted">{t('weight.trend')}</dt>
              <dd className="text-xl font-semibold" data-testid="weight-trend">
                {t('weight.kg', { value: formatKg(last.trend_kg) })}
              </dd>
            </div>
          </dl>
          {recent.length > 0 && <WeightChart points={recent} />}
        </div>
      )}
      <Button variant="secondary" block onClick={() => setAdding(true)}>
        {t('weight.add')}
      </Button>
      <WeightEntryDialog open={adding} onClose={() => setAdding(false)} />
    </Card>
  );
}
