import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { ClientResponseError } from 'pocketbase';
import {
  SHARE_VALIDITY_OPTIONS,
  addDays,
  diffDays,
  formatDateDe,
  isLocalDate,
  isShareLinkExpired,
  sharePath,
  toLocalDate,
  type ShareLinkRecord,
} from '@sumlife/shared';
import { createShareLink, listShareLinks, revokeShareLink } from '../../api/sumlife';
import { Button, Card, Dialog, Input, Select, Spinner, useToast } from '../../components/ui';
import { t } from '../../i18n';
import { useSessionUser } from '../auth/session';

const MAX_RANGE_DAYS = 366;

function localTimeZone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined;
  } catch {
    return undefined;
  }
}

/** Absolute URL of a report in this app (the server's URL may name another host behind a proxy). */
function shareUrlFor(token: string): string {
  return `${window.location.origin}${sharePath(token)}`;
}

function formatDateTime(value: string): string {
  const ms = Date.parse(value.replace(' ', 'T'));
  if (Number.isNaN(ms)) return value;
  return new Intl.DateTimeFormat('de-DE', { dateStyle: 'medium', timeStyle: 'short' }).format(ms);
}

/** Einstellungen → Bericht teilen (ACC-10): create, copy and revoke time-limited report links. */
export default function ShareLinksPage() {
  const user = useSessionUser();
  const toast = useToast();
  const today = toLocalDate();
  const [from, setFrom] = useState(addDays(today, -13));
  const [to, setTo] = useState(today);
  const [validity, setValidity] = useState('7');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<string | null>(null);
  const [links, setLinks] = useState<ShareLinkRecord[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [revoking, setRevoking] = useState<ShareLinkRecord | null>(null);

  const load = useCallback(async () => {
    if (!user) return;
    try {
      setLinks(await listShareLinks(user.id));
      setLoadError(false);
    } catch {
      setLoadError(true);
    }
  }, [user]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial fetch
    void load();
  }, [load]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (
      !isLocalDate(from) ||
      !isLocalDate(to) ||
      from > to ||
      diffDays(from, to) + 1 > MAX_RANGE_DAYS
    ) {
      setError(t('share.rangeError'));
      return;
    }
    setBusy(true);
    try {
      const link = await createShareLink({
        from_date: from,
        to_date: to,
        days_valid: Number(validity),
        tz: localTimeZone(),
      });
      setCreated(shareUrlFor(link.token));
      toast.show({ message: t('share.created'), variant: 'success' });
      await load();
    } catch (err) {
      setError(
        err instanceof ClientResponseError && err.status === 0
          ? t('share.offline')
          : t('share.createError'),
      );
    } finally {
      setBusy(false);
    }
  };

  const copy = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      toast.show({ message: t('share.copied'), variant: 'success' });
    } catch {
      toast.show({ message: t('share.copyFailed') });
    }
  };

  const revoke = async () => {
    if (!revoking) return;
    const link = revoking;
    setRevoking(null);
    try {
      await revokeShareLink(link.id);
      if (created === shareUrlFor(link.token)) setCreated(null);
      toast.show({ message: t('share.revoked'), variant: 'success' });
      await load();
    } catch {
      toast.show({ message: t('share.revokeError'), variant: 'error' });
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <Link to="/einstellungen" className="text-sm text-primary underline">
          {t('settings.title')}
        </Link>
        <h1 className="text-2xl font-bold">{t('share.title')}</h1>
      </div>
      <p className="text-sm text-muted">{t('share.intro')}</p>
      <Card>
        <form className="flex flex-col gap-3" onSubmit={(e) => void submit(e)} noValidate>
          <div className="grid grid-cols-2 gap-3">
            <Input
              type="date"
              label={t('share.from')}
              value={from}
              max={to}
              onChange={(e) => setFrom(e.target.value)}
            />
            <Input
              type="date"
              label={t('share.to')}
              value={to}
              min={from}
              onChange={(e) => setTo(e.target.value)}
            />
          </div>
          <Select
            label={t('share.validity')}
            value={validity}
            onChange={setValidity}
            options={SHARE_VALIDITY_OPTIONS.map((d) => ({
              value: String(d),
              label: d === 1 ? t('share.day') : t('share.days', { count: d }),
            }))}
          />
          {error && (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          )}
          <Button type="submit" loading={busy} className="self-start">
            {t('share.create')}
          </Button>
        </form>
      </Card>
      {created && (
        <Card title={t('share.newLink')}>
          <p className="mb-3 break-all font-mono text-sm" data-testid="share-url">
            {created}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => void copy(created)}>
              {t('share.copy')}
            </Button>
            <a
              href={created}
              target="_blank"
              rel="noreferrer"
              className="inline-flex min-h-tap items-center px-3 text-primary underline"
            >
              {t('share.open')}
            </a>
          </div>
        </Card>
      )}
      <Card title={t('share.active')}>
        {loadError && (
          <p role="alert" className="text-sm text-danger">
            {t('share.loadError')}
          </p>
        )}
        {links === null && !loadError ? (
          <Spinner />
        ) : links && links.length === 0 ? (
          <p className="text-sm text-muted">{t('share.none')}</p>
        ) : (
          <ul className="flex flex-col divide-y divide-border" data-testid="share-links">
            {(links ?? []).map((link) => {
              const expired = isShareLinkExpired(link.expires_at);
              return (
                <li key={link.id} className="flex items-center justify-between gap-2 py-2">
                  <span className="flex min-w-0 flex-col">
                    <span className="font-medium">
                      {t('share.linkRange', {
                        from: formatDateDe(link.from_date),
                        to: formatDateDe(link.to_date),
                      })}
                    </span>
                    <span className={expired ? 'text-sm text-danger' : 'text-sm text-muted'}>
                      {expired
                        ? t('share.expired')
                        : t('share.expiresAt', { date: formatDateTime(link.expires_at) })}
                    </span>
                  </span>
                  <span className="flex shrink-0 gap-1">
                    {!expired && (
                      <Button variant="ghost" onClick={() => void copy(shareUrlFor(link.token))}>
                        {t('share.copy')}
                      </Button>
                    )}
                    <Button variant="ghost" onClick={() => setRevoking(link)}>
                      {t('share.revoke')}
                    </Button>
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
      <Dialog
        open={revoking !== null}
        onClose={() => setRevoking(null)}
        title={t('share.revokeTitle')}
        footer={
          <>
            <Button variant="secondary" onClick={() => setRevoking(null)}>
              {t('share.cancel')}
            </Button>
            <Button variant="danger" onClick={() => void revoke()}>
              {t('share.revokeConfirm')}
            </Button>
          </>
        }
      >
        <p>{t('share.revokeText')}</p>
      </Dialog>
    </div>
  );
}
