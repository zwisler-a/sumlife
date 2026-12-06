import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import type { ExportFormat } from '@sumlife/shared';
import { Button, Card, Dialog, Input, useToast } from '../../components/ui';
import { t } from '../../i18n';
import { useSyncStatus } from '../../data';
import { useSessionUser } from '../auth/session';
import {
  changePassword,
  deleteOwnAccount,
  exportData,
  exportErrorMessage,
  type PasswordErrors,
  type PasswordForm,
} from './accountApi';

function ExportCard() {
  const toast = useToast();
  const { pending } = useSyncStatus();
  const [busy, setBusy] = useState<ExportFormat | null>(null);
  const [error, setError] = useState('');
  const [missing, setMissing] = useState('');

  const run = async (format: ExportFormat) => {
    setBusy(format);
    setError('');
    setMissing('');
    try {
      const { missing } = await exportData(format);
      if (missing > 0) {
        setMissing(t('account.export.doneMissing', { count: missing }));
      } else {
        toast.show({ message: t('account.export.done'), variant: 'success' });
      }
    } catch (err) {
      setError(exportErrorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Card title={t('account.export.title')}>
      <div className="flex flex-col gap-3">
        <p className="text-sm text-muted">{t('account.export.hint')}</p>
        {pending > 0 && (
          <p className="text-sm text-warning" data-testid="export-pending">
            {t('account.export.pending', { count: pending })}
          </p>
        )}
        <Button
          variant="secondary"
          loading={busy === 'json'}
          disabled={busy !== null}
          onClick={() => void run('json')}
        >
          {t('account.export.json')}
        </Button>
        <Button
          variant="secondary"
          loading={busy === 'csv'}
          disabled={busy !== null}
          onClick={() => void run('csv')}
        >
          {t('account.export.csv')}
        </Button>
        <p className="text-sm text-muted">{t('account.export.csvHint')}</p>
        {missing && (
          <p role="alert" className="text-sm text-warning" data-testid="export-missing">
            {missing}
          </p>
        )}
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
      </div>
    </Card>
  );
}

const EMPTY_PASSWORDS: PasswordForm = { current: '', next: '', repeat: '' };

function PasswordCard() {
  const user = useSessionUser();
  const toast = useToast();
  const [form, setForm] = useState<PasswordForm>(EMPTY_PASSWORDS);
  const [errors, setErrors] = useState<PasswordErrors>({});
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setBusy(true);
    const result = await changePassword(user, form);
    setBusy(false);
    setErrors(result);
    if (Object.keys(result).length === 0) {
      setForm(EMPTY_PASSWORDS);
      toast.show({ message: t('account.password.saved'), variant: 'success' });
    }
  };

  const field = (key: keyof PasswordForm) => ({
    value: form[key],
    error: errors[key],
    onChange: (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value }),
  });

  return (
    <Card title={t('account.password.title')}>
      <form className="flex flex-col gap-3" onSubmit={(e) => void submit(e)} noValidate>
        <Input
          label={t('account.password.current')}
          type="password"
          autoComplete="current-password"
          {...field('current')}
        />
        <Input
          label={t('account.password.next')}
          type="password"
          autoComplete="new-password"
          {...field('next')}
        />
        <Input
          label={t('account.password.repeat')}
          type="password"
          autoComplete="new-password"
          {...field('repeat')}
        />
        {errors.form && (
          <p role="alert" className="text-sm text-danger">
            {errors.form}
          </p>
        )}
        <Button type="submit" variant="secondary" loading={busy}>
          {t('account.password.save')}
        </Button>
      </form>
    </Card>
  );
}

function DeleteCard() {
  const user = useSessionUser();
  const toast = useToast();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const close = () => {
    setOpen(false);
    setPassword('');
    setError('');
  };

  const confirm = async (e?: FormEvent) => {
    e?.preventDefault();
    setBusy(true);
    const message = await deleteOwnAccount(password);
    setBusy(false);
    if (message) {
      setError(message);
      return;
    }
    toast.show({ message: t('account.delete.done'), variant: 'success' });
    void navigate('/login', { replace: true });
  };

  return (
    <Card title={t('account.delete.title')}>
      <div className="flex flex-col gap-3">
        <p className="text-sm text-muted">{t('account.delete.hint')}</p>
        {user?.role === 'admin' && <p className="text-sm">{t('account.delete.adminHint')}</p>}
        <Button variant="danger" onClick={() => setOpen(true)}>
          {t('account.delete.open')}
        </Button>
      </div>
      <Dialog
        open={open}
        onClose={close}
        title={t('account.delete.dialogTitle')}
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={close}>
              {t('account.delete.cancel')}
            </Button>
            <Button variant="danger" loading={busy} onClick={() => void confirm()}>
              {t('account.delete.confirm')}
            </Button>
          </div>
        }
      >
        <form className="flex flex-col gap-3" onSubmit={(e) => void confirm(e)} noValidate>
          <p className="text-sm">{t('account.delete.dialogText')}</p>
          <Input
            label={t('account.delete.password')}
            type="password"
            autoComplete="current-password"
            value={password}
            error={error || undefined}
            onChange={(e) => setPassword(e.target.value)}
          />
        </form>
      </Dialog>
    </Card>
  );
}

/** Einstellungen → Konto & Daten (ACC-5): export, password change, account deletion. */
export default function AccountPage() {
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <Link to="/einstellungen" className="text-sm text-primary underline">
          {t('settings.title')}
        </Link>
        <h1 className="text-2xl font-bold">{t('account.title')}</h1>
      </div>
      <ExportCard />
      <PasswordCard />
      <DeleteCard />
    </div>
  );
}
