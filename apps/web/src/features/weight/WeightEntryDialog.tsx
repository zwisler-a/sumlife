import { useId, useState, type FormEvent } from 'react';
import { toLocalDate, type WeightEntryRecord } from '@sumlife/shared';
import { Button, Dialog, Input, NumberField, useToast } from '../../components/ui';
import { useRepo } from '../../data';
import { t } from '../../i18n';
import { fromDateTimeInput, toTimeInput } from './weightData';

export const WEIGHT_MIN_KG = 20;
export const WEIGHT_MAX_KG = 400;

type Draft = {
  date: string;
  time: string;
  weight: number | null;
  bodyFat: number | null;
  muscle: number | null;
};

function draftFrom(entry: WeightEntryRecord | undefined, now: number): Draft {
  const ms = entry?.measured_at ?? now;
  return {
    date: toLocalDate(ms),
    time: toTimeInput(ms),
    weight: entry?.weight_kg ?? null,
    bodyFat: entry && entry.body_fat_pct > 0 ? entry.body_fat_pct : null,
    muscle: entry && entry.muscle_mass_kg > 0 ? entry.muscle_mass_kg : null,
  };
}

export type WeightEntryDialogProps = {
  open: boolean;
  onClose: () => void;
  /** Entry to edit; undefined = new entry. */
  entry?: WeightEntryRecord;
};

/** Add or edit a weight entry (weight required, body fat and muscle mass optional). */
export function WeightEntryDialog({ open, onClose, entry }: WeightEntryDialogProps) {
  if (!open) return null;
  // keyed so the draft resets per opened entry
  return <WeightEntryForm key={entry?.id ?? 'new'} onClose={onClose} entry={entry} />;
}

function WeightEntryForm({ onClose, entry }: { onClose: () => void; entry?: WeightEntryRecord }) {
  const repo = useRepo('weight_entries');
  const toast = useToast();
  const formId = useId();
  const [draft, setDraft] = useState<Draft>(() => draftFrom(entry, Date.now()));
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(undefined);
    if (draft.weight === null || draft.weight < WEIGHT_MIN_KG || draft.weight > WEIGHT_MAX_KG) {
      setError(t('weight.weightRequired'));
      return;
    }
    const measuredAt = fromDateTimeInput(draft.date, draft.time);
    if (measuredAt === null) {
      setError(t('weight.dateRequired'));
      return;
    }
    if (draft.date > toLocalDate()) {
      setError(t('weight.futureDate'));
      return;
    }
    if (!repo) return;
    setSaving(true);
    try {
      const values = {
        measured_at: measuredAt,
        weight_kg: draft.weight,
        body_fat_pct: draft.bodyFat ?? 0,
        muscle_mass_kg: draft.muscle ?? 0,
      };
      if (entry) {
        await repo.update(entry.id, values);
      } else {
        await repo.put({ ...values, source: 'manual', external_id: '' });
      }
      toast.show({ message: t('weight.saved'), variant: 'success' });
      onClose();
    } catch {
      setError(t('weight.saveError'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title={entry ? t('weight.edit') : t('weight.add')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('weight.cancel')}
          </Button>
          <Button type="submit" form={formId} loading={saving}>
            {t('weight.save')}
          </Button>
        </>
      }
    >
      <form id={formId} className="flex flex-col gap-4" onSubmit={onSubmit} noValidate>
        <NumberField
          label={t('weight.weight')}
          unit="kg"
          decimals={1}
          min={0}
          max={1000}
          value={draft.weight}
          onChange={(weight) => setDraft((d) => ({ ...d, weight }))}
          autoFocus
        />
        <div className="grid grid-cols-2 gap-3">
          <Input
            label={t('weight.date')}
            type="date"
            value={draft.date}
            max={toLocalDate()}
            onChange={(e) => setDraft((d) => ({ ...d, date: e.target.value }))}
          />
          <Input
            label={t('weight.time')}
            type="time"
            value={draft.time}
            onChange={(e) => setDraft((d) => ({ ...d, time: e.target.value }))}
          />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <NumberField
            label={t('weight.bodyFat')}
            unit="%"
            decimals={1}
            min={0}
            max={75}
            value={draft.bodyFat}
            onChange={(bodyFat) => setDraft((d) => ({ ...d, bodyFat }))}
          />
          <NumberField
            label={t('weight.muscle')}
            unit="kg"
            decimals={1}
            min={0}
            max={200}
            value={draft.muscle}
            onChange={(muscle) => setDraft((d) => ({ ...d, muscle }))}
          />
        </div>
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
      </form>
    </Dialog>
  );
}
