import { useId, useMemo, useState, type ChangeEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { CSV_MAX_ROWS, formatDateDe, parseWeightCsv, type WeightCsvRow } from '@sumlife/shared';
import { Button, Card, cn, useToast } from '../../components/ui';
import { useDataSession, useLiveRecords } from '../../data';
import { formatNumber, t } from '../../i18n';
import { importWeightRows } from './weightImport';

/** Weight log route (T09); the import returns there. */
const WEIGHT_PATH = '/fortschritt/gewicht';

/** Reads a text file (FileReader: older Safari and test environments lack Blob.text()). */
function readFileText(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(reader.error ?? new Error('read failed'));
    reader.readAsText(file);
  });
}

/** Fortschritt → Gewicht → CSV importieren (ACC-9): file or pasted text → preview → import. */
export default function WeightImportPage() {
  const id = useId();
  const session = useDataSession();
  const toast = useToast();
  const navigate = useNavigate();
  const existing = useLiveRecords('weight_entries', (r) => r.query(), []);
  const [text, setText] = useState('');
  const [readError, setReadError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const result = useMemo(
    () => (text.trim() && existing ? parseWeightCsv(text, existing) : null),
    [text, existing],
  );
  const newCount = result?.counts.new ?? 0;

  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    setReadError(false);
    if (!file) return;
    try {
      setText(await readFileText(file));
    } catch {
      setReadError(true);
    }
  };

  const runImport = async () => {
    if (!session || !result) return;
    setBusy(true);
    setError(null);
    try {
      const count = await importWeightRows(session, result.rows);
      toast.show({
        message: count === 1 ? t('imports.weight.doneOne') : t('imports.weight.done', { count }),
        variant: 'success',
      });
      void navigate(WEIGHT_PATH);
    } catch {
      setError(t('imports.weight.error'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <Link to={WEIGHT_PATH} className="text-sm text-primary underline">
          {t('imports.weight.back')}
        </Link>
        <h1 className="text-2xl font-bold">{t('imports.weight.title')}</h1>
      </div>
      <p className="text-sm text-muted">{t('imports.weight.intro')}</p>
      <Card>
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-1">
            <label htmlFor={`${id}-file`} className="text-sm font-medium">
              {t('imports.weight.file')}
            </label>
            <input
              id={`${id}-file`}
              type="file"
              accept=".csv,.txt,text/csv,text/plain"
              onChange={(e) => void onFile(e)}
              className="min-h-tap text-sm"
            />
            {readError && (
              <p role="alert" className="text-sm text-danger">
                {t('imports.weight.readError')}
              </p>
            )}
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor={`${id}-text`} className="text-sm font-medium">
              {t('imports.weight.paste')}
            </label>
            <textarea
              id={`${id}-text`}
              rows={5}
              value={text}
              placeholder={t('imports.weight.pastePlaceholder')}
              onChange={(e) => setText(e.target.value)}
              className="w-full rounded-xl border border-border bg-surface px-3 py-2 font-mono text-sm text-fg focus-visible:outline-2 focus-visible:outline-focus"
            />
          </div>
        </div>
      </Card>
      {result && (
        <Card title={t('imports.weight.preview')}>
          <p className="mb-3 text-sm" data-testid="csv-summary">
            {t('imports.weight.summary', result.counts)}
          </p>
          {result.truncated && (
            <p className="mb-3 text-sm text-warning">
              {t('imports.weight.truncated', { max: CSV_MAX_ROWS })}
            </p>
          )}
          {result.rows.length === 0 ? (
            <p className="text-sm text-muted">{t('imports.weight.empty')}</p>
          ) : (
            <div className="max-h-96 overflow-auto">
              <table className="w-full text-left text-sm" data-testid="csv-preview">
                <thead>
                  <tr className="text-muted">
                    <th className="py-1 pr-2 font-medium">{t('imports.weight.columns.line')}</th>
                    <th className="py-1 pr-2 font-medium">{t('imports.weight.columns.date')}</th>
                    <th className="py-1 pr-2 font-medium">{t('imports.weight.columns.weight')}</th>
                    <th className="py-1 pr-2 font-medium">{t('imports.weight.columns.fat')}</th>
                    <th className="py-1 font-medium">{t('imports.weight.columns.status')}</th>
                  </tr>
                </thead>
                <tbody>
                  {result.rows.map((row) => (
                    <PreviewRow key={row.line} row={row} />
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      {result && (
        <Button block loading={busy} disabled={newCount === 0} onClick={() => void runImport()}>
          {newCount === 0
            ? t('imports.weight.nothingNew')
            : newCount === 1
              ? t('imports.weight.importOne')
              : t('imports.weight.import', { count: newCount })}
        </Button>
      )}
    </div>
  );
}

function PreviewRow({ row }: { row: WeightCsvRow }) {
  if (row.status === 'invalid') {
    return (
      <tr className="border-t border-border" data-status="invalid">
        <td className="py-1 pr-2">{row.line}</td>
        <td className="py-1 pr-2 truncate" colSpan={3} title={row.raw}>
          {row.raw}
        </td>
        <td className="py-1 text-danger">{t(`imports.weight.invalid.${row.reason}`)}</td>
      </tr>
    );
  }
  const status =
    row.status === 'new'
      ? t('imports.weight.status.new')
      : row.duplicateOf === 'file'
        ? t('imports.weight.status.duplicateFile')
        : t('imports.weight.status.duplicateExisting');
  return (
    <tr className="border-t border-border" data-status={row.status}>
      <td className="py-1 pr-2">{row.line}</td>
      <td className="py-1 pr-2">
        {formatDateDe(row.date)} {row.time}
      </td>
      <td className="py-1 pr-2">
        {t('imports.weight.kg', { value: formatNumber(row.weight_kg) })}
      </td>
      <td className="py-1 pr-2">
        {row.body_fat_pct > 0
          ? t('imports.weight.pct', { value: formatNumber(row.body_fat_pct) })
          : '–'}
      </td>
      <td className={cn('py-1', row.status === 'new' ? 'text-success' : 'text-muted')}>{status}</td>
    </tr>
  );
}
