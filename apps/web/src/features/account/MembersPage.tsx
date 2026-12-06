import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router';
import type { HouseholdMember } from '@sumlife/shared';
import { Button, Card, Dialog, Spinner, useToast } from '../../components/ui';
import { t } from '../../i18n';
import { fetchHousehold, removeMember, resetMemberPassword } from '../../api/sumlife';
import { useSessionUser } from '../auth/session';

type Pending =
  | { kind: 'reset'; member: HouseholdMember }
  | { kind: 'remove'; member: HouseholdMember }
  | { kind: 'temp'; member: HouseholdMember; password: string };

/**
 * Einstellungen → Haushalt → Mitglieder verwalten (ACC-7, admin only): reset a member's password
 * to a temporary one (shown once) or remove a member with all their data.
 */
export default function MembersPage() {
  const user = useSessionUser();
  const toast = useToast();
  const [members, setMembers] = useState<HouseholdMember[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [pending, setPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState('');

  const isAdmin = user?.role === 'admin';

  const load = useCallback(async () => {
    try {
      const data = await fetchHousehold();
      setMembers(data.members);
      setLoadError(false);
    } catch {
      setLoadError(true);
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial fetch
    if (isAdmin) void load();
  }, [isAdmin, load]);

  const close = () => {
    setPending(null);
    setActionError('');
  };

  const confirm = async () => {
    if (!pending || pending.kind === 'temp') return;
    setBusy(true);
    setActionError('');
    try {
      if (pending.kind === 'reset') {
        const { password } = await resetMemberPassword(pending.member.id);
        setPending({ kind: 'temp', member: pending.member, password });
      } else {
        await removeMember(pending.member.id);
        toast.show({
          message: t('account.members.removed', { name: pending.member.name }),
          variant: 'success',
        });
        setPending(null);
        await load();
      }
    } catch {
      setActionError(t('account.members.actionError'));
    } finally {
      setBusy(false);
    }
  };

  const copy = async (password: string) => {
    try {
      await navigator.clipboard.writeText(password);
      toast.show({ message: t('account.members.copied'), variant: 'success' });
    } catch {
      // clipboard blocked — the password stays visible
    }
  };

  const others = (members ?? []).filter((m) => m.id !== user?.id);
  const name = pending?.member.name ?? '';

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <Link to="/einstellungen/haushalt" className="text-sm text-primary underline">
          {t('settings.household.title')}
        </Link>
        <h1 className="text-2xl font-bold">{t('account.members.title')}</h1>
      </div>
      {!isAdmin ? (
        <p>{t('account.members.adminOnly')}</p>
      ) : (
        <>
          <p className="text-sm text-muted">{t('account.members.hint')}</p>
          {loadError && (
            <p role="alert" className="text-danger">
              {t('account.members.loadError')}
            </p>
          )}
          <Card title={t('settings.household.members')}>
            {!members ? (
              loadError ? null : (
                <Spinner />
              )
            ) : others.length === 0 ? (
              <p className="text-sm">{t('account.members.none')}</p>
            ) : (
              <ul className="flex flex-col divide-y divide-border" data-testid="manage-members">
                {others.map((m) => (
                  <li key={m.id} className="flex flex-col gap-2 py-3">
                    <span className="flex flex-col">
                      <span className="font-medium">{m.name}</span>
                      <span className="text-sm text-muted">{m.email}</span>
                    </span>
                    <span className="flex flex-wrap gap-2">
                      <Button
                        variant="secondary"
                        aria-label={t('account.members.resetLabel', { name: m.name })}
                        onClick={() => setPending({ kind: 'reset', member: m })}
                      >
                        {t('account.members.reset')}
                      </Button>
                      <Button
                        variant="danger"
                        aria-label={t('account.members.removeLabel', { name: m.name })}
                        onClick={() => setPending({ kind: 'remove', member: m })}
                      >
                        {t('account.members.remove')}
                      </Button>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </>
      )}

      <Dialog
        open={pending !== null}
        onClose={close}
        title={
          pending?.kind === 'temp'
            ? t('account.members.tempTitle')
            : pending?.kind === 'remove'
              ? t('account.members.removeTitle')
              : t('account.members.resetTitle')
        }
        footer={
          pending?.kind === 'temp' ? (
            <div className="flex justify-end">
              <Button onClick={close}>{t('account.members.close')}</Button>
            </div>
          ) : (
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={close}>
                {t('account.members.cancel')}
              </Button>
              <Button
                variant={pending?.kind === 'remove' ? 'danger' : 'primary'}
                loading={busy}
                onClick={() => void confirm()}
              >
                {pending?.kind === 'remove'
                  ? t('account.members.removeConfirm')
                  : t('account.members.resetConfirm')}
              </Button>
            </div>
          )
        }
      >
        {pending?.kind === 'temp' ? (
          <div className="flex flex-col gap-3">
            <p className="text-sm">{t('account.members.tempText', { name })}</p>
            <label className="flex flex-col gap-1 text-sm">
              <span className="font-medium">{t('account.members.tempLabel', { name })}</span>
              <input
                readOnly
                value={pending.password}
                data-testid="temp-password"
                onFocus={(e) => e.target.select()}
                className="min-h-tap w-full rounded-xl border border-border bg-surface-2 px-3 font-mono text-lg tracking-wider"
              />
            </label>
            <Button variant="secondary" onClick={() => void copy(pending.password)}>
              {t('account.members.copy')}
            </Button>
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            <p className="text-sm">
              {pending?.kind === 'remove'
                ? t('account.members.removeText', { name })
                : t('account.members.resetText', { name })}
            </p>
            {actionError && (
              <p role="alert" className="text-sm text-danger">
                {actionError}
              </p>
            )}
          </div>
        )}
      </Dialog>
    </div>
  );
}
