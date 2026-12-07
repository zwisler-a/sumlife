import type { QualityItem, QualityLevel } from '@sumlife/shared';
import { Card, cn } from '../../components/ui';
import { t } from '../../i18n';

/** What needs attention first; "passt" last. */
const ORDER: Record<QualityLevel, number> = { improve: 0, ok: 1, good: 2 };

const DOT: Record<QualityLevel, string> = {
  good: 'bg-primary',
  ok: 'bg-carbs',
  improve: 'bg-danger',
};

/** Food-quality feedback without numbers (NUT-8): one line per rule with a coloured level. */
export function QualityFeedback({
  title,
  items,
  testId,
  bare = false,
}: {
  title: string;
  items: QualityItem[];
  testId?: string;
  /** Render without the card frame (inside another card). */
  bare?: boolean;
}) {
  const body =
    items.length === 0 ? (
      <p className="text-sm text-muted">{t('quality.empty')}</p>
    ) : (
      <ul className="flex flex-col gap-2 text-sm">
        {[...items]
          .sort((a, b) => ORDER[a.level] - ORDER[b.level])
          .map((item) => (
            <li
              key={item.kind}
              className="flex items-start gap-3"
              data-testid={`quality-${item.kind}`}
              data-level={item.level}
            >
              <span
                className={cn('mt-1.5 inline-block size-2 shrink-0 rounded-full', DOT[item.level])}
                aria-hidden="true"
              />
              <span>
                <span className="sr-only">{t(`quality.levels.${item.level}`)}: </span>
                {t(`quality.items.${item.kind}.${item.level}`)}
              </span>
            </li>
          ))}
      </ul>
    );
  if (bare) {
    return (
      <section aria-label={title} data-testid={testId} className="flex flex-col gap-2">
        <h3 className="font-semibold">{title}</h3>
        {body}
      </section>
    );
  }
  return (
    <Card title={title} aria-label={title} data-testid={testId}>
      {body}
    </Card>
  );
}
