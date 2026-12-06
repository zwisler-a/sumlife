import { useState } from 'react';
import { isLocalDate, timeOfDay, toLocalDate, type MealTemplateRecord } from '@sumlife/shared';
import { Button, Dialog, Input, useToast } from '../../components/ui';
import { useDataSession } from '../../data';
import { t } from '../../i18n';
import { logTarget, logTemplate, undoEntries } from './actions';

export type LogTemplateDialogProps = {
  template: MealTemplateRecord | null;
  onClose: () => void;
};

/** Logs every food of a Vorlage at a chosen date and time (DB-5; defaults: today, now). */
export function LogTemplateDialog({ template, onClose }: LogTemplateDialogProps) {
  return (
    <Dialog
      open={template !== null}
      onClose={onClose}
      title={template ? t('recipes.templates.logTitle', { name: template.name }) : ''}
    >
      {template && <LogTemplateForm key={template.id} template={template} onClose={onClose} />}
    </Dialog>
  );
}

function LogTemplateForm({
  template,
  onClose,
}: {
  template: MealTemplateRecord;
  onClose: () => void;
}) {
  const session = useDataSession();
  const toast = useToast();
  const [now] = useState(() => timeOfDay(Date.now()));
  const [date, setDate] = useState(toLocalDate());
  const [time, setTime] = useState(now);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (!session || !isLocalDate(date)) return;
    setBusy(true);
    try {
      const created = await logTemplate(session.repo, template, logTarget(date, time));
      toast.show({
        message: t('recipes.templates.logged', { name: template.name }),
        variant: 'success',
        action: {
          label: t('common.undo'),
          onAction: () => void undoEntries(session.repo, created),
        },
      });
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
      noValidate
    >
      <div className="grid grid-cols-2 gap-3">
        <Input
          type="date"
          label={t('recipes.templates.date')}
          value={date}
          required
          onChange={(e) => setDate(e.target.value)}
        />
        <Input
          type="time"
          label={t('recipes.templates.time')}
          value={time}
          required
          onChange={(e) => setTime(e.target.value || now)}
        />
      </div>
      <div className="flex gap-2">
        <Button type="submit" className="flex-1" loading={busy}>
          {t('recipes.templates.logSubmit')}
        </Button>
        <Button variant="secondary" onClick={onClose}>
          {t('common.cancel')}
        </Button>
      </div>
    </form>
  );
}
