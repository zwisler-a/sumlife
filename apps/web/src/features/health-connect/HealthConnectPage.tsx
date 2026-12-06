import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { Link } from 'react-router';
import type { HealthSources } from '@sumlife/shared';
import { Button, Card, Dialog, Select, Spinner, useToast } from '../../components/ui';
import { t } from '../../i18n';
import { useDataSession, useLiveRecords } from '../../data';
import {
  HEALTH_PERMISSION_KEYS,
  getHealthBridge,
  getShellBridge,
  type HealthOrigin,
  type HealthStatus,
} from './bridge';
import { healthSyncStore, runHealthSync } from './sync';

const DATE_TIME = new Intl.DateTimeFormat('de-DE', { dateStyle: 'medium', timeStyle: 'short' });

type SourceChoice = 'manual' | 'health_connect';
type DataType = 'weight' | 'activity';

const WEIGHT_PERMS = ['weight', 'body_fat', 'lean_body_mass', 'bone_mass'];
const ACTIVITY_PERMS = ['steps', 'active_calories', 'total_calories', 'exercise'];

/**
 * Sources chosen automatically after the first permission grant: a type that is still unset
 * switches to Health Connect when one of its permissions was granted (never overrides a choice).
 */
export function defaultSourcesAfterGrant(
  current: HealthSources | null,
  granted: readonly string[],
): HealthSources | null {
  const next: HealthSources = { ...(current ?? {}) };
  let changed = false;
  if (!next.weight && granted.some((p) => WEIGHT_PERMS.includes(p))) {
    next.weight = 'health_connect';
    changed = true;
  }
  if (!next.activity && granted.some((p) => ACTIVITY_PERMS.includes(p))) {
    next.activity = 'health_connect';
    changed = true;
  }
  return changed ? next : null;
}

function SourcePicker({
  type,
  sources,
  origins,
  onChange,
}: {
  type: DataType;
  sources: HealthSources | null;
  origins: HealthOrigin[];
  onChange: (next: HealthSources) => void;
}) {
  const choice: SourceChoice = sources?.[type] === 'health_connect' ? 'health_connect' : 'manual';
  const appKey = type === 'weight' ? 'weight_app' : 'activity_app';
  const app = sources?.[appKey] ?? '';
  const apps = origins.filter((o) => o.types.includes(type));
  // keep a chosen app selectable even when it wrote nothing recently
  if (app && !apps.some((o) => o.package === app))
    apps.push({ package: app, label: app, types: [type] });
  return (
    <fieldset className="flex flex-col gap-2" data-testid={`source-${type}`}>
      <legend className="mb-1 font-medium">{t(`healthConnect.sources.${type}`)}</legend>
      {(['manual', 'health_connect'] as const).map((value) => (
        <label key={value} className="flex min-h-tap items-center gap-3">
          <input
            type="radio"
            name={`source-${type}`}
            value={value}
            checked={choice === value}
            onChange={() => onChange({ ...(sources ?? {}), [type]: value })}
            className="size-5"
          />
          <span>
            {value === 'manual'
              ? t('healthConnect.sources.manual')
              : t('healthConnect.sources.healthConnect')}
          </span>
        </label>
      ))}
      {choice === 'health_connect' && (
        <Select
          label={t('healthConnect.sources.app')}
          hint={t(
            type === 'weight'
              ? 'healthConnect.sources.weightAppHint'
              : 'healthConnect.sources.activityAppHint',
          )}
          value={app}
          options={[
            { value: '', label: t('healthConnect.sources.allApps') },
            ...apps.map((o) => ({ value: o.package, label: o.label })),
          ]}
          onChange={(value) => onChange({ ...(sources ?? {}), [appKey]: value })}
        />
      )}
    </fieldset>
  );
}

export default function HealthConnectPage() {
  const bridge = getHealthBridge();
  const shell = getShellBridge();
  const session = useDataSession();
  const toast = useToast();
  const profile = useLiveRecords(
    'profiles',
    async (r) => (await r.query()).find((p) => p.owner === session?.userId) ?? null,
    [session?.userId],
  );
  const syncState = useSyncExternalStore(healthSyncStore.subscribe, healthSyncStore.get);
  const [status, setStatus] = useState<HealthStatus | null>(null);
  const [statusError, setStatusError] = useState(false);
  const [origins, setOrigins] = useState<HealthOrigin[]>([]);
  const [serverUrl, setServerUrl] = useState('');
  const [confirmServer, setConfirmServer] = useState(false);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    if (!bridge) return;
    try {
      const next = await bridge.getStatus();
      setStatus(next);
      setStatusError(false);
      if (next.availability === 'available' && next.permissions.length > 0) {
        setOrigins((await bridge.listOrigins()).origins);
      }
    } catch {
      setStatusError(true);
    }
    // bridge identity changes every render; the plugin itself is stable
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial status query
    void refresh();
    void shell
      ?.getServerUrl()
      .then((r) => setServerUrl(r.url))
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refresh]);

  // Status (last sync time) changes after every import.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- re-query the native status
    if (syncState.result?.kind === 'imported') void refresh();
  }, [syncState.result, refresh]);

  if (!bridge) {
    return (
      <div className="flex flex-col gap-4">
        <Header />
        <Card>
          <p>{t('healthConnect.notInShell')}</p>
        </Card>
      </div>
    );
  }

  const saveSources = async (next: HealthSources) => {
    if (!session || !profile) return;
    try {
      await session.repo('profiles').update(profile.id, { sources: next });
      toast.show({ message: t('healthConnect.sources.saved'), variant: 'success' });
      void runHealthSync(bridge, session);
    } catch {
      toast.show({ message: t('healthConnect.sources.saveError'), variant: 'error' });
    }
  };

  const grant = async () => {
    setBusy(true);
    try {
      const next = await bridge.requestHealthPermissions();
      setStatus(next);
      const defaults = defaultSourcesAfterGrant(profile?.sources ?? null, next.permissions);
      if (defaults) await saveSources(defaults);
      else if (session) void runHealthSync(bridge, session);
      if (next.permissions.length > 0) setOrigins((await bridge.listOrigins()).origins);
    } catch {
      setStatusError(true);
    } finally {
      setBusy(false);
    }
  };

  const result = syncState.result;
  return (
    <div className="flex flex-col gap-4">
      <Header />

      <Card title={t('healthConnect.status.title')} data-testid="hc-status">
        {!status && !statusError && (
          <p className="flex items-center gap-2 text-muted">
            <Spinner /> {t('healthConnect.loading')}
          </p>
        )}
        {statusError && <p className="text-danger">{t('healthConnect.status.error')}</p>}
        {status && (
          <div className="flex flex-col gap-3">
            <p>{t(`healthConnect.status.${status.availability}`)}</p>
            {status.availability !== 'available' ? (
              <Button onClick={() => void bridge.openHealthConnect()}>
                {status.availability === 'not_installed'
                  ? t('healthConnect.status.install')
                  : t('healthConnect.status.update')}
              </Button>
            ) : (
              <>
                <p data-testid="hc-permissions">
                  {status.permissions.length === 0
                    ? t('healthConnect.status.noPermissions')
                    : t('healthConnect.status.permissions', {
                        granted: status.permissions.length,
                        total: HEALTH_PERMISSION_KEYS.length,
                      })}
                </p>
                {status.permissions.length > 0 && (
                  <ul className="flex flex-wrap gap-2 text-sm">
                    {status.permissions.map((p) => (
                      <li key={p} className="rounded-full border border-border px-2 py-0.5">
                        {t(`healthConnect.permission.${p}`)}
                      </li>
                    ))}
                  </ul>
                )}
                {status.permissions.length > 0 && (
                  <p className="text-sm text-muted">
                    {status.background
                      ? t('healthConnect.status.backgroundOn')
                      : t('healthConnect.status.backgroundOff')}
                  </p>
                )}
                {status.lastError === 'auth' && (
                  <p className="text-sm text-danger">{t('healthConnect.status.lastErrorAuth')}</p>
                )}
                {status.lastError === 'network' && (
                  <p className="text-sm text-muted">{t('healthConnect.status.lastErrorNetwork')}</p>
                )}
                {status.lastError === 'permission' && (
                  <p className="text-sm text-danger">
                    {t('healthConnect.status.lastErrorPermission')}
                  </p>
                )}
                {(status.permissions.length < HEALTH_PERMISSION_KEYS.length ||
                  !status.background) && (
                  <Button loading={busy} onClick={() => void grant()}>
                    {t('healthConnect.status.grant')}
                  </Button>
                )}
                <Button variant="secondary" onClick={() => void bridge.openHealthConnect()}>
                  {t('healthConnect.status.manage')}
                </Button>
              </>
            )}
          </div>
        )}
      </Card>

      <Card title={t('healthConnect.sources.title')}>
        <div className="flex flex-col gap-4">
          <p className="text-sm text-muted">{t('healthConnect.sources.intro')}</p>
          {profile === undefined || profile === null ? (
            <p className="text-muted">{t('healthConnect.sources.noProfile')}</p>
          ) : (
            <>
              <SourcePicker
                type="weight"
                sources={profile.sources}
                origins={origins}
                onChange={(next) => void saveSources(next)}
              />
              <SourcePicker
                type="activity"
                sources={profile.sources}
                origins={origins}
                onChange={(next) => void saveSources(next)}
              />
            </>
          )}
        </div>
      </Card>

      <Card title={t('healthConnect.sync.title')} data-testid="hc-sync">
        <div className="flex flex-col gap-3">
          <p data-testid="hc-last-sync">
            {status?.lastSyncAt
              ? t('healthConnect.sync.last', {
                  date: DATE_TIME.format(new Date(status.lastSyncAt)),
                })
              : t('healthConnect.sync.never')}
          </p>
          {result?.kind === 'imported' && (
            <p className="text-sm text-muted" role="status">
              {t('healthConnect.sync.result', {
                created: result.counts.created,
                updated: result.counts.updated,
              })}
            </p>
          )}
          {result?.kind === 'no_sources' && (
            <p className="text-sm text-muted">{t('healthConnect.sync.noSources')}</p>
          )}
          {result?.kind === 'no_permissions' && (
            <p className="text-sm text-muted">{t('healthConnect.sync.noPermissions')}</p>
          )}
          {result?.kind === 'unavailable' && (
            <p className="text-sm text-muted">{t('healthConnect.sync.unavailable')}</p>
          )}
          {syncState.error && (
            <p className="text-sm text-danger" role="alert">
              {t('healthConnect.sync.failed', { message: syncState.error })}
            </p>
          )}
          <Button
            variant="secondary"
            loading={syncState.running}
            disabled={!session || syncState.running}
            onClick={() => session && void runHealthSync(bridge, session)}
          >
            {syncState.running ? t('healthConnect.sync.running') : t('healthConnect.sync.now')}
          </Button>
        </div>
      </Card>

      {shell && (
        <Card title={t('healthConnect.server.title')}>
          <div className="flex flex-col gap-3">
            {serverUrl && (
              <p className="break-all">{t('healthConnect.server.current', { url: serverUrl })}</p>
            )}
            <Button variant="secondary" onClick={() => setConfirmServer(true)}>
              {t('healthConnect.server.change')}
            </Button>
          </div>
        </Card>
      )}

      <Dialog
        open={confirmServer}
        onClose={() => setConfirmServer(false)}
        title={t('healthConnect.server.confirmTitle')}
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirmServer(false)}>
              {t('healthConnect.server.cancel')}
            </Button>
            <Button variant="danger" onClick={() => void shell?.resetServer()}>
              {t('healthConnect.server.change')}
            </Button>
          </>
        }
      >
        <p>{t('healthConnect.server.confirm')}</p>
      </Dialog>
    </div>
  );
}

function Header() {
  return (
    <div className="flex flex-col gap-1">
      <Link to="/einstellungen" className="text-sm text-primary underline">
        {t('settings.title')}
      </Link>
      <h1 className="text-2xl font-bold">{t('healthConnect.title')}</h1>
    </div>
  );
}
