import { templateTotals, type MealTemplateRecord } from '@sumlife/shared';
import { Spinner, useToast } from '../../components/ui';
import { useDataSession, useLiveRecords } from '../../data';
import { formatNumber, t } from '../../i18n';
import { useNumbersVisible } from '../numbers/useNumbersVisible';
import { byName, logTarget, logTemplate, undoEntries } from './actions';

export type TemplatesSectionProps = {
  /** Day and "HH:MM" time the add sheet logs to. */
  date: string;
  time: string;
  /** Called after a Vorlage was logged (the sheet closes). */
  onLogged: () => void;
  /** Opens the edit step for a Vorlage (rename, delete). */
  onEdit: (template: MealTemplateRecord) => void;
};

/**
 * Vorlagen in the add sheet's Zuletzt tab (ADR-0089): one tap logs every food of a Vorlage at the
 * sheet's date and time (with undo), the pencil opens rename/delete. Vorlagen are saved on Heute
 * ("Als Vorlage speichern").
 */
export function TemplatesSection({ date, time, onLogged, onEdit }: TemplatesSectionProps) {
  const session = useDataSession();
  const toast = useToast();
  const numbers = useNumbersVisible();
  const templates = useLiveRecords('meal_templates', async (repo) =>
    (await repo.query()).sort(byName),
  );

  const log = async (template: MealTemplateRecord) => {
    if (!session) return;
    const created = await logTemplate(session.repo, template, logTarget(date, time));
    toast.show({
      message: t('templates.list.logged', { name: template.name }),
      variant: 'success',
      action: {
        label: t('common.undo'),
        onAction: () => void undoEntries(session.repo, created),
      },
    });
    onLogged();
  };

  const title = t('templates.sheet.title');
  return (
    <section aria-label={title} data-testid="sheet-templates">
      <h3 className="mb-2 text-sm font-semibold uppercase tracking-wide text-muted">{title}</h3>
      {templates === undefined ? (
        <Spinner />
      ) : templates.length === 0 ? (
        <p className="text-sm text-muted">{t('templates.list.howTo')}</p>
      ) : (
        <ul className="divide-y divide-border rounded-xl border border-border">
          {templates.map((tpl) => (
            <li key={tpl.id} className="flex items-center">
              <div className="relative flex min-h-tap min-w-0 flex-1 items-center gap-3 px-3 py-2 hover:bg-surface-2">
                <span className="min-w-0">
                  <button
                    type="button"
                    onClick={() => void log(tpl)}
                    aria-label={t('templates.sheet.logLabel', { name: tpl.name })}
                    className="stretched block max-w-full text-left font-medium break-words"
                  >
                    {tpl.name}
                  </button>
                  <span className="block text-sm text-muted">
                    {numbers
                      ? t('templates.list.summary', {
                          count: tpl.items.length,
                          kcal: formatNumber(Math.round(templateTotals(tpl.items).kcal)),
                        })
                      : t('templates.list.summaryNoNumbers', { count: tpl.items.length })}
                  </span>
                </span>
              </div>
              <button
                type="button"
                onClick={() => onEdit(tpl)}
                aria-label={t('templates.sheet.editLabel', { name: tpl.name })}
                className="inline-flex size-tap shrink-0 items-center justify-center text-muted hover:bg-surface-2"
              >
                <svg
                  width="20"
                  height="20"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  aria-hidden="true"
                >
                  <path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
                </svg>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
