import { useState } from 'react';
import { Link } from 'react-router';
import { formatDateDe, toLocalDate, type WeightEntryRecord } from '@sumlife/shared';
import { Button, Card, Dialog, EmptyState, Select, Spinner, useToast } from '../../components/ui';
import { useRepo } from '../../data';
import { formatNumber, t } from '../../i18n';
import { SourceBadge } from './SourceBadge';
import { WeightChart } from './WeightChart';
import { WeightEntryDialog } from './WeightEntryDialog';
import {
  WEIGHT_RANGES,
  formatKg,
  formatTime,
  pointsInRange,
  useWeightTrend,
  type WeightPointRecord,
  type WeightRange,
} from './weightData';

function EntryRow({
  entry,
  onEdit,
  onDelete,
}: {
  entry: WeightPointRecord;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const date = formatDateDe(toLocalDate(entry.measured_at));
  const extras = [
    entry.body_fat_pct > 0
      ? t('weight.bodyFatValue', { value: formatNumber(entry.body_fat_pct) })
      : null,
    entry.muscle_mass_kg > 0
      ? t('weight.muscleValue', { value: formatNumber(entry.muscle_mass_kg) })
      : null,
  ].filter(Boolean);
  return (
    <li className="relative flex items-center gap-2 py-2" data-testid="weight-entry">
      <div className="flex min-h-tap min-w-0 flex-1 flex-col items-start rounded-lg hover:bg-surface-2">
        <span className="flex items-center gap-2">
          <span className="font-semibold">
            {t('weight.kg', { value: formatKg(entry.weight_kg) })}
          </span>
          <SourceBadge source={entry.source} />
        </span>
        <span className="text-sm text-muted">
          {/* stretched over the row; its visible text (the date) is part of its name */}
          <button
            type="button"
            onClick={onEdit}
            className="stretched rounded-lg text-left"
            aria-label={t('weight.editEntry', { date })}
          >
            {date}
          </button>{' '}
          · {formatTime(entry.measured_at)}
          {extras.length > 0 && ` · ${extras.join(' · ')}`}
        </span>
      </div>
      <Button
        className="relative"
        variant="ghost"
        onClick={onDelete}
        aria-label={`${t('weight.delete')}: ${date}`}
      >
        {t('weight.delete')}
      </Button>
    </li>
  );
}

export default function WeightPage() {
  const points = useWeightTrend();
  const repo = useRepo('weight_entries');
  const toast = useToast();
  const [range, setRange] = useState<WeightRange>('d90');
  const [editing, setEditing] = useState<WeightEntryRecord | 'new' | null>(null);
  const [deleting, setDeleting] = useState<WeightEntryRecord | null>(null);

  const visible = points ? pointsInRange(points, range) : [];
  const newestFirst = points ? [...points].reverse() : [];

  const confirmDelete = async () => {
    if (!deleting || !repo) return;
    await repo.softDelete(deleting.id);
    setDeleting(null);
    toast.show({ message: t('weight.deleted'), variant: 'success' });
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <Link to="/fortschritt" className="text-sm text-primary underline">
          {t('weight.back')}
        </Link>
        <div className="flex items-center justify-between gap-2">
          <h1 className="text-2xl font-bold">{t('weight.title')}</h1>
          <Button onClick={() => setEditing('new')}>{t('weight.add')}</Button>
        </div>
        {/* T16 (ACC-9): CSV import */}
        <Link
          to="/fortschritt/gewicht/import"
          className="self-start text-sm text-primary underline"
        >
          {t('imports.weight.link')}
        </Link>
      </div>
      {!points ? (
        <Spinner />
      ) : points.length === 0 ? (
        <EmptyState title={t('weight.empty')} description={t('weight.emptyHint')} />
      ) : (
        <>
          <Card title={t('weight.chart.title')}>
            <div className="mb-3 max-w-48">
              <Select<WeightRange>
                label={t('weight.range.label')}
                value={range}
                onChange={setRange}
                options={WEIGHT_RANGES.map((r) => ({ value: r, label: t(`weight.range.${r}`) }))}
              />
            </div>
            {visible.length > 0 ? (
              <WeightChart points={visible} />
            ) : (
              <p className="text-sm text-muted">{t('weight.empty')}</p>
            )}
          </Card>
          <Card title={t('weight.list')}>
            <ul className="divide-y divide-border" data-testid="weight-list">
              {newestFirst.map((entry) => (
                <EntryRow
                  key={entry.id}
                  entry={entry}
                  onEdit={() => setEditing(entry)}
                  onDelete={() => setDeleting(entry)}
                />
              ))}
            </ul>
          </Card>
        </>
      )}
      <WeightEntryDialog
        open={editing !== null}
        entry={editing && editing !== 'new' ? editing : undefined}
        onClose={() => setEditing(null)}
      />
      <Dialog
        open={deleting !== null}
        onClose={() => setDeleting(null)}
        title={t('weight.deleteConfirmTitle')}
        footer={
          <>
            <Button variant="secondary" onClick={() => setDeleting(null)}>
              {t('weight.cancel')}
            </Button>
            <Button variant="danger" onClick={() => void confirmDelete()}>
              {t('weight.delete')}
            </Button>
          </>
        }
      >
        {deleting && (
          <p>
            {t('weight.deleteConfirm', { date: formatDateDe(toLocalDate(deleting.measured_at)) })}
          </p>
        )}
      </Dialog>
    </div>
  );
}
