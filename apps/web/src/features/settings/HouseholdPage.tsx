import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router';
import type { HouseholdResponse, InviteResponse } from '@sumlife/shared';
import { Button, Card, Spinner, useToast } from '../../components/ui';
import { t } from '../../i18n';
import { createInvite, fetchHousehold } from '../../api/sumlife';
import { useSessionUser } from '../auth/session';

const DATE_TIME = new Intl.DateTimeFormat('de-DE', { dateStyle: 'medium', timeStyle: 'short' });

function InviteView({ invite }: { invite: InviteResponse }) {
  const toast = useToast();
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(invite.url);
      toast.show({ message: t('settings.household.copied'), variant: 'success' });
    } catch {
      // clipboard blocked — the link stays visible for manual copying
    }
  };
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-border p-3" data-testid="invite">
      <p className="font-mono text-lg font-semibold tracking-wider">
        {t('settings.household.code', { code: invite.code })}
      </p>
      <label className="flex flex-col gap-1 text-sm">
        <span className="font-medium">{t('settings.household.link')}</span>
        <input
          readOnly
          value={invite.url}
          onFocus={(e) => e.target.select()}
          className="min-h-tap w-full rounded-xl border border-border bg-surface-2 px-3 text-sm"
        />
      </label>
      <p className="text-sm text-muted">
        {t('settings.household.validUntil', {
          date: DATE_TIME.format(new Date(invite.expires_at)),
        })}
      </p>
      <Button variant="secondary" onClick={() => void copy()}>
        {t('settings.household.copy')}
      </Button>
    </div>
  );
}

export default function HouseholdPage() {
  const user = useSessionUser();
  const [data, setData] = useState<HouseholdResponse | null>(null);
  const [error, setError] = useState(false);
  const [created, setCreated] = useState<InviteResponse | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setData(await fetchHousehold());
      setError(false);
    } catch {
      setError(true);
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial fetch
    void load();
  }, [load]);

  const invite = async () => {
    setBusy(true);
    try {
      setCreated(await createInvite());
      await load();
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  };

  const isAdmin = user?.role === 'admin';
  const openInvites = (data?.invites ?? []).filter((i) => i.code !== created?.code);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <Link to="/einstellungen" className="text-sm text-primary underline">
          {t('settings.title')}
        </Link>
        <h1 className="text-2xl font-bold">{t('settings.household.title')}</h1>
        {data?.household && <p className="text-muted">{data.household.name}</p>}
      </div>
      {error && (
        <p role="alert" className="text-danger">
          {t('settings.household.loadError')}
        </p>
      )}
      <Card title={t('settings.household.members')}>
        {!data ? (
          <Spinner />
        ) : (
          <ul className="flex flex-col divide-y divide-border" data-testid="members">
            {data.members.map((m) => (
              <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="flex min-w-0 flex-col">
                  <span className="font-medium">
                    {m.name} {m.id === user?.id && t('settings.household.you')}
                  </span>
                  <span className="text-sm text-muted [overflow-wrap:anywhere]">{m.email}</span>
                </span>
                <span className="text-sm text-muted">
                  {m.role === 'admin'
                    ? t('settings.household.roleAdmin')
                    : t('settings.household.roleMember')}
                </span>
              </li>
            ))}
          </ul>
        )}
        {isAdmin && (
          <Link
            to="/einstellungen/haushalt/mitglieder"
            className="mt-3 flex min-h-tap items-center text-primary underline"
          >
            {t('account.members.link')}
          </Link>
        )}
      </Card>
      <Card title={t('settings.household.invite')}>
        <div className="flex flex-col gap-3">
          <p className="text-sm text-muted">{t('settings.household.inviteHint')}</p>
          {isAdmin ? (
            <>
              <Button onClick={() => void invite()} loading={busy}>
                {t('settings.household.invite')}
              </Button>
              {created && (
                <div className="flex flex-col gap-2" role="status">
                  <p className="font-medium">{t('settings.household.inviteCreated')}</p>
                  <InviteView invite={created} />
                </div>
              )}
              {openInvites.length > 0 && (
                <div className="flex flex-col gap-2">
                  <h3 className="font-medium">{t('settings.household.openInvites')}</h3>
                  {openInvites.map((i) => (
                    <InviteView key={i.code} invite={i} />
                  ))}
                </div>
              )}
            </>
          ) : (
            <p className="text-sm">{t('settings.household.adminOnly')}</p>
          )}
        </div>
      </Card>
    </div>
  );
}
