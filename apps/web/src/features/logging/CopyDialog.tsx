import { useState, type FormEvent } from 'react';
import { addDays, isLocalDate, toLocalDate, type LogEntryRecord } from '@sumlife/shared';
import { Button, Dialog, Input, useToast } from '../../components/ui';
import { t } from '../../i18n';
import { useLogActions } from './data';

export type CopyRequest = {
  /** Date the entries come from. */
  fromDate: string;
  entries: LogEntryRecord[];
  /** True when the entries are a selection on Heute; otherwise the whole day is copied. */
  selection?: boolean;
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

/** Copy selected entries or a whole day to another date (LOG-6), keeping each entry's time. */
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
  const [busy, setBusy] = useState(false);
  const formId = 'copy-entries-form';
  const count = request.entries.length;
  const title = !request.selection
    ? t('logging.copy.dayTitle')
    : count === 1
      ? t('logging.copy.selectionTitleOne')
      : t('logging.copy.selectionTitle', { count });

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!isLocalDate(toDate)) return;
    setBusy(true);
    try {
      await copyTo(request.entries, toDate);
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
      </form>
    </Dialog>
  );
}
