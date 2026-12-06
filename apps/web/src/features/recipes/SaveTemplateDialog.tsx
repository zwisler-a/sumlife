import { useState } from 'react';
import { formatDateDe, templateTotals, timeOfDay, type LogEntryRecord } from '@sumlife/shared';
import { Button, Dialog, Input, useToast } from '../../components/ui';
import { useDataSession } from '../../data';
import { formatNumber, t } from '../../i18n';
import { saveTemplate } from './actions';
import { useNumbersVisible } from '../numbers/useNumbersVisible';

export type SaveTemplateDialogProps = {
  open: boolean;
  onClose: () => void;
  /** The entries selected on Heute; the Vorlage is a snapshot of their foods and amounts. */
  entries: readonly LogEntryRecord[];
  onSaved?: (templateId: string) => void;
};

/** "Als Vorlage speichern" (DB-5, ADR-0070): names the selected Heute entries as a Vorlage. */
export function SaveTemplateDialog({ open, onClose, ...rest }: SaveTemplateDialogProps) {
  return (
    <Dialog open={open} onClose={onClose} title={t('recipes.templates.saveTitle')}>
      {open && <SaveTemplateForm onClose={onClose} {...rest} />}
    </Dialog>
  );
}

function SaveTemplateForm({
  onClose,
  entries: unsorted,
  onSaved,
}: Omit<SaveTemplateDialogProps, 'open'>) {
  const session = useDataSession();
  const toast = useToast();
  const entries = [...unsorted].sort((a, b) => a.logged_at - b.logged_at);
  const date = entries[0]?.date;
  const [name, setName] = useState(() =>
    date ? t('recipes.templates.defaultName', { date: formatDateDe(date) }) : '',
  );
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const numbers = useNumbersVisible();
  const kcal = templateTotals(entries).kcal;

  const submit = async () => {
    if (!session || entries.length === 0) return;
    if (name.trim() === '') {
      setError(t('recipes.templates.nameRequired'));
      return;
    }
    setSaving(true);
    try {
      const saved = await saveTemplate(session.repo, { name, entries });
      toast.show({ message: t('recipes.templates.saved'), variant: 'success' });
      onSaved?.(saved.id);
      onClose();
    } finally {
      setSaving(false);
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
      <section aria-label={t('recipes.templates.entries')}>
        <h3 className="mb-1 text-sm font-semibold">{t('recipes.templates.entries')}</h3>
        {entries.length === 0 ? (
          <p className="text-sm text-muted">{t('recipes.templates.noEntries')}</p>
        ) : (
          <ul className="flex flex-col gap-1 text-sm">
            {entries.map((e) => (
              <li key={e.id}>
                <span className="text-muted">{timeOfDay(e.logged_at)}</span>{' '}
                {numbers
                  ? t('recipes.entry', {
                      name: e.name,
                      kcal: formatNumber(Math.round(e.nutrients.kcal)),
                    })
                  : e.name}
              </li>
            ))}
          </ul>
        )}
        {entries.length > 0 && (
          <p className="mt-1 text-sm font-medium">
            {numbers
              ? t('recipes.templates.summary', {
                  count: entries.length,
                  kcal: formatNumber(Math.round(kcal)),
                })
              : t('recipes.templates.summaryNoNumbers', { count: entries.length })}
          </p>
        )}
      </section>
      <Input
        label={t('recipes.templates.name')}
        value={name}
        onChange={(e) => {
          setName(e.target.value);
          setError(undefined);
        }}
        error={error}
        autoComplete="off"
      />
      <div className="flex gap-2">
        <Button type="submit" className="flex-1" loading={saving} disabled={entries.length === 0}>
          {t('recipes.templates.save')}
        </Button>
        <Button variant="secondary" onClick={onClose}>
          {t('common.cancel')}
        </Button>
      </div>
    </form>
  );
}
