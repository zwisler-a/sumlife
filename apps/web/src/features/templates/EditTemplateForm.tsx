import { useState } from 'react';
import type { MealTemplateRecord } from '@sumlife/shared';
import { Button, EmptyState, Input, Spinner, useToast } from '../../components/ui';
import { useDataSession, useLiveRecords } from '../../data';
import { formatNumber, t } from '../../i18n';
import { useNumbersVisible } from '../numbers/useNumbersVisible';
import { deleteTemplate, renameTemplate, restoreTemplate } from './actions';

export type EditTemplateFormProps = {
  templateId: string;
  /** Back to the sheet's tabs (after saving, deleting or "Zurück"). */
  onBack: () => void;
};

/** Rename or delete a Vorlage, inside the add sheet (ADR-0089). Delete offers undo. */
export function EditTemplateForm({ templateId, onBack }: EditTemplateFormProps) {
  // undefined = loading, null = missing or deleted
  const template = useLiveRecords(
    'meal_templates',
    async (repo) => (await repo.get(templateId)) ?? null,
    [templateId],
  );
  if (template === undefined) return <Spinner />;
  if (template === null) {
    return (
      <div className="flex flex-col gap-3">
        <EmptyState title={t('templates.sheet.notFound')} />
        <div>
          <Button variant="ghost" onClick={onBack}>
            {t('logging.quantity.back')}
          </Button>
        </div>
      </div>
    );
  }
  return <EditForm key={template.id} template={template} onBack={onBack} />;
}

function EditForm({ template, onBack }: { template: MealTemplateRecord; onBack: () => void }) {
  const session = useDataSession();
  const toast = useToast();
  const numbers = useNumbersVisible();
  const [name, setName] = useState(template.name);
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);

  const save = async () => {
    if (!session) return;
    if (!name.trim()) {
      setError(t('templates.list.nameRequired'));
      return;
    }
    setBusy(true);
    try {
      await renameTemplate(session.repo, template.id, name);
      toast.show({ message: t('templates.sheet.renamed'), variant: 'success' });
      onBack();
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!session) return;
    await deleteTemplate(session.repo, template.id);
    toast.show({
      message: t('templates.sheet.deleted'),
      action: {
        label: t('common.undo'),
        onAction: () => void restoreTemplate(session.repo, template.id),
      },
    });
    onBack();
  };

  return (
    <form
      className="flex flex-col gap-3"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <section aria-label={t('templates.sheet.items')}>
        <h4 className="mb-1 text-sm font-semibold">{t('templates.sheet.items')}</h4>
        <ul className="flex flex-col gap-1 text-sm">
          {template.items.map((item, i) => (
            <li key={i}>
              {numbers
                ? t('templates.entry', {
                    name: item.name,
                    kcal: formatNumber(Math.round(item.nutrients.kcal)),
                  })
                : item.name}
            </li>
          ))}
        </ul>
      </section>
      <Input
        label={t('templates.list.name')}
        value={name}
        required
        maxLength={200}
        error={error}
        onChange={(e) => {
          setName(e.target.value);
          setError(undefined);
        }}
      />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" className="flex-1" loading={busy}>
          {t('templates.sheet.save')}
        </Button>
        <Button variant="secondary" onClick={onBack}>
          {t('logging.quantity.back')}
        </Button>
      </div>
      <Button variant="danger" onClick={() => void remove()}>
        {t('templates.sheet.delete')}
      </Button>
    </form>
  );
}
