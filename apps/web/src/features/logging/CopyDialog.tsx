import { useState, type FormEvent } from 'react';
import {
  MEALS,
  addDays,
  isLocalDate,
  toLocalDate,
  type LogEntryRecord,
  type Meal,
} from '@sumlife/shared';
import { Button, Dialog, Input, Select, useToast } from '../../components/ui';
import { t } from '../../i18n';
import { useLogActions } from './data';

export type CopyRequest = {
  /** Date the entries come from. */
  fromDate: string;
  entries: LogEntryRecord[];
  /** Set when copying one meal; undefined = whole day. */
  meal?: Meal;
};

export type CopyDialogProps = {
  request: CopyRequest | null;
  onClose: () => void;
  onCopied?: (toDate: string) => void;
};

/** Default target: today when copying from another day, otherwise tomorrow. */
export function defaultCopyTarget(fromDate: string): string {
  const today = toLocalDate();
  return fromDate === today ? addDays(today, 1) : today;
}

/** Copy a meal or a whole day to another date (LOG-6). */
export function CopyDialog({ request, onClose, onCopied }: CopyDialogProps) {
  return request ? (
    <CopyDialogOpen
      key={request.fromDate}
      request={request}
      onClose={onClose}
      onCopied={onCopied}
    />
  ) : null;
}

function CopyDialogOpen({
  request,
  onClose,
  onCopied,
}: {
  request: CopyRequest;
  onClose: () => void;
  onCopied?: (toDate: string) => void;
}) {
  const { copyTo } = useLogActions();
  const toast = useToast();
  const [toDate, setToDate] = useState(() => defaultCopyTarget(request.fromDate));
  const [meal, setMeal] = useState<Meal | undefined>(request.meal);
  const [busy, setBusy] = useState(false);
  const formId = 'copy-entries-form';
  const title = request.meal
    ? t('logging.copy.mealTitle', { meal: t(`common.meals.${request.meal}`) })
    : t('logging.copy.dayTitle');

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!isLocalDate(toDate)) return;
    setBusy(true);
    try {
      await copyTo(request.entries, toDate, meal);
      onClose();
      onCopied?.(toDate);
    } catch {
      toast.show({ message: t('logging.errorSave'), variant: 'error' });
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title={title}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            type="submit"
            form={formId}
            loading={busy}
            disabled={request.entries.length === 0}
          >
            {t('logging.copy.submit')}
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={submit} className="flex flex-col gap-4">
        {request.entries.length === 0 && <p className="text-muted">{t('logging.copy.nothing')}</p>}
        <Input
          label={t('logging.copy.toDate')}
          type="date"
          required
          value={toDate}
          onChange={(e) => setToDate(e.target.value)}
        />
        {request.meal && meal && (
          <Select<Meal>
            label={t('logging.copy.toMeal')}
            value={meal}
            options={MEALS.map((m) => ({ value: m, label: t(`common.meals.${m}`) }))}
            onChange={setMeal}
          />
        )}
      </form>
    </Dialog>
  );
}
