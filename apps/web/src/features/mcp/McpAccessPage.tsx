import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { ClientResponseError } from 'pocketbase';
import {
  MCP_TOKEN_NAME_MAX,
  mcpEndpointUrl,
  type McpToken,
  type McpTokenScope,
} from '@sumlife/shared';
import { Button, Card, Dialog, Input, Spinner, cn, useToast } from '../../components/ui';
import { t } from '../../i18n';
import { createMcpToken, listMcpTokens, revokeMcpToken } from './mcpApi';

function localTimeZone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined;
  } catch {
    return undefined;
  }
}

function formatDateTime(value: string): string {
  const ms = Date.parse(value.replace(' ', 'T'));
  if (Number.isNaN(ms)) return value;
  return new Intl.DateTimeFormat('de-DE', { dateStyle: 'medium', timeStyle: 'short' }).format(ms);
}

const SCOPES: { value: McpTokenScope; label: () => string; hint: () => string }[] = [
  { value: 'read', label: () => t('mcp.scopeRead'), hint: () => t('mcp.scopeReadHint') },
  { value: 'write', label: () => t('mcp.scopeWrite'), hint: () => t('mcp.scopeWriteHint') },
];

/**
 * Einstellungen → KI-Zugang (MCP), ADR-0087: shows the MCP server address and manages personal
 * access tokens (create with name + scope, shown once; list with last use; revoke).
 */
export default function McpAccessPage() {
  const toast = useToast();
  const endpoint = mcpEndpointUrl(window.location.origin);
  const [name, setName] = useState('');
  const [scope, setScope] = useState<McpTokenScope>('read');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<string | null>(null);
  const [tokens, setTokens] = useState<McpToken[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [revoking, setRevoking] = useState<McpToken | null>(null);

  const load = useCallback(async () => {
    try {
      setTokens(await listMcpTokens());
      setLoadError(false);
    } catch {
      setLoadError(true);
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial fetch
    void load();
  }, [load]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const trimmed = name.trim();
    if (!trimmed || trimmed.length > MCP_TOKEN_NAME_MAX) {
      setError(t('mcp.nameRequired'));
      return;
    }
    setBusy(true);
    try {
      const token = await createMcpToken({ name: trimmed, scope, tz: localTimeZone() });
      setCreated(token.token);
      setName('');
      toast.show({ message: t('mcp.created'), variant: 'success' });
      await load();
    } catch (err) {
      const tooMany =
        err instanceof ClientResponseError &&
        (err.response?.data as Record<string, { code?: string }> | undefined)?.name?.code ===
          'too_many';
      setError(
        err instanceof ClientResponseError && err.status === 0
          ? t('mcp.offline')
          : tooMany
            ? t('mcp.tooMany')
            : t('mcp.createError'),
      );
    } finally {
      setBusy(false);
    }
  };

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.show({ message: t('mcp.copied'), variant: 'success' });
    } catch {
      toast.show({ message: t('mcp.copyFailed') });
    }
  };

  const revoke = async () => {
    if (!revoking) return;
    const token = revoking;
    setRevoking(null);
    try {
      await revokeMcpToken(token.id);
      toast.show({ message: t('mcp.revoked'), variant: 'success' });
      await load();
    } catch {
      toast.show({ message: t('mcp.revokeError'), variant: 'error' });
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <Link to="/einstellungen" className="text-sm text-primary underline">
          {t('settings.title')}
        </Link>
        <h1 className="text-2xl font-bold">{t('mcp.title')}</h1>
      </div>
      <p className="text-sm text-muted">{t('mcp.intro')}</p>
      <Card title={t('mcp.endpoint')}>
        <p className="mb-2 break-all font-mono text-sm" data-testid="mcp-endpoint">
          {endpoint}
        </p>
        <p className="mb-3 text-sm text-muted">{t('mcp.endpointHint')}</p>
        <Button variant="secondary" onClick={() => void copy(endpoint)}>
          {t('mcp.copyEndpoint')}
        </Button>
      </Card>
      <Card title={t('mcp.createTitle')}>
        <form className="flex flex-col gap-3" onSubmit={(e) => void submit(e)} noValidate>
          <Input
            label={t('mcp.name')}
            placeholder={t('mcp.namePlaceholder')}
            value={name}
            maxLength={MCP_TOKEN_NAME_MAX}
            onChange={(e) => setName(e.target.value)}
          />
          <fieldset className="flex flex-col gap-2" data-testid="mcp-scope">
            <legend className="mb-1 font-medium">{t('mcp.scope')}</legend>
            {SCOPES.map((option) => (
              <label
                key={option.value}
                className={cn(
                  'flex min-h-tap cursor-pointer items-start gap-3 rounded-xl border px-4 py-2',
                  scope === option.value
                    ? 'border-primary bg-primary-soft'
                    : 'border-border bg-surface hover:bg-surface-2',
                )}
              >
                <input
                  type="radio"
                  name="mcp-scope"
                  value={option.value}
                  checked={scope === option.value}
                  onChange={() => setScope(option.value)}
                  className="mt-1 accent-primary"
                />
                <span className="flex flex-col">
                  <span className="font-medium">{option.label()}</span>
                  <span className="text-sm text-muted">{option.hint()}</span>
                </span>
              </label>
            ))}
          </fieldset>
          {error && (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          )}
          <Button type="submit" loading={busy} className="self-start">
            {t('mcp.create')}
          </Button>
        </form>
      </Card>
      {created && (
        <Card title={t('mcp.newToken')}>
          <p className="mb-2 text-sm font-medium text-danger">{t('mcp.newTokenWarning')}</p>
          <p className="mb-3 break-all font-mono text-sm" data-testid="mcp-new-token">
            {created}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => void copy(created)}>
              {t('mcp.copyToken')}
            </Button>
            <Button variant="ghost" onClick={() => setCreated(null)}>
              {t('mcp.done')}
            </Button>
          </div>
        </Card>
      )}
      <Card title={t('mcp.list')}>
        {loadError && (
          <p role="alert" className="text-sm text-danger">
            {t('mcp.loadError')}
          </p>
        )}
        {tokens === null && !loadError ? (
          <Spinner />
        ) : tokens && tokens.length === 0 ? (
          <p className="text-sm text-muted">{t('mcp.none')}</p>
        ) : (
          <ul className="flex flex-col divide-y divide-border" data-testid="mcp-tokens">
            {(tokens ?? []).map((token) => (
              <li key={token.id} className="flex items-center justify-between gap-2 py-2">
                <span className="flex min-w-0 flex-col">
                  <span className="font-medium [overflow-wrap:anywhere]">{token.name}</span>
                  <span className="text-sm text-muted">
                    {token.scope === 'write' ? t('mcp.scopeWrite') : t('mcp.scopeRead')} ·{' '}
                    <span className="font-mono">{token.prefix}</span>
                  </span>
                  <span className="text-sm text-muted">
                    {t('mcp.createdAt', { date: formatDateTime(token.created) })} ·{' '}
                    {token.last_used
                      ? t('mcp.lastUsed', { date: formatDateTime(token.last_used) })
                      : t('mcp.neverUsed')}
                  </span>
                </span>
                <Button variant="ghost" className="shrink-0" onClick={() => setRevoking(token)}>
                  {t('mcp.revoke')}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Dialog
        open={revoking !== null}
        onClose={() => setRevoking(null)}
        title={t('mcp.revokeTitle')}
        footer={
          <>
            <Button variant="secondary" onClick={() => setRevoking(null)}>
              {t('mcp.cancel')}
            </Button>
            <Button variant="danger" onClick={() => void revoke()}>
              {t('mcp.revokeConfirm')}
            </Button>
          </>
        }
      >
        <p>{t('mcp.revokeText')}</p>
      </Dialog>
    </div>
  );
}
