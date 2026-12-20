import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { Button, Card, Dialog, cn } from '../../components/ui';
import { sessionManager } from '../../data/session';
import { t } from '../../i18n';
import { logout, useSessionUser } from '../auth/session';
import { isAndroidShell } from '../health-connect/bridge';
import { readThemeChoice, saveThemeChoice, THEME_CHOICES, type ThemeChoice } from '../../app/theme';

/**
 * Settings hub. Sections link to sub pages; later tasks (account T10, push T13, activity T15)
 * append their own entries to SETTINGS_LINKS or add cards below.
 */
const SETTINGS_LINKS: {
  to: string;
  label: () => string;
  hint: () => string;
  /** Only show the link when this returns true (e.g. inside the Android shell). */
  visible?: () => boolean;
}[] = [
  {
    to: '/einstellungen/ziele',
    label: () => t('settings.sections.targets'),
    hint: () => t('settings.sections.targetsHint'),
  },
  {
    to: '/einstellungen/haushalt',
    label: () => t('settings.sections.household'),
    hint: () => t('settings.sections.householdHint'),
  },
  {
    to: '/einstellungen/konto',
    label: () => t('account.settingsLink'),
    hint: () => t('account.settingsLinkHint'),
  },
  {
    to: '/einstellungen/ernaehrung',
    label: () => t('quality.settings.link'),
    hint: () => t('quality.settings.linkHint'),
  },
  {
    to: '/einstellungen/health-connect',
    label: () => t('healthConnect.settingsLink'),
    hint: () => t('healthConnect.settingsLinkHint'),
    visible: isAndroidShell,
  },
  {
    to: '/einstellungen/erinnerungen',
    label: () => t('push.settingsLink'),
    hint: () => t('push.settingsLinkHint'),
  },
  {
    to: '/einstellungen/aktivitaet',
    label: () => t('activity.settings.link'),
    hint: () => t('activity.settings.linkHint'),
  },
  {
    to: '/einstellungen/trainingstage',
    label: () => t('trainingDays.settingsLink'),
    hint: () => t('trainingDays.settingsLinkHint'),
  },
  {
    to: '/einstellungen/teilen',
    label: () => t('share.settingsLink'),
    hint: () => t('share.settingsLinkHint'),
  },
  {
    to: '/einstellungen/ki-zugang',
    label: () => t('mcp.settingsLink'),
    hint: () => t('mcp.settingsLinkHint'),
  },
  // ADR-0089: moved here from the former Vorlagen page
  {
    to: '/einstellungen/lebensmittel',
    label: () => t('foods.own.settingsLink'),
    hint: () => t('foods.own.settingsLinkHint'),
  },
];

export default function SettingsPage() {
  const user = useSessionUser();
  const navigate = useNavigate();
  /** Unsynced changes waiting for confirmation; null = no dialog. */
  const [unsynced, setUnsynced] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);

  const signOutNow = async () => {
    setBusy(true);
    await logout();
    void navigate('/login', { replace: true });
  };
  const requestSignOut = async () => {
    // Unsynced changes would be deleted with the local database (ADR-0044). Push them first;
    // whatever is still unsynced afterwards (offline, failing push, AI queue) needs a
    // confirmation (ADR-0045).
    setBusy(true);
    const count = await sessionManager().pushAndCountUnsynced();
    if (count > 0) {
      setBusy(false);
      setUnsynced(count);
    } else await signOutNow();
  };

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-bold">{t('settings.title')}</h1>
      <nav aria-label={t('settings.title')}>
        <ul className="flex flex-col gap-2">
          {SETTINGS_LINKS.filter((link) => link.visible?.() ?? true).map((link) => (
            <li key={link.to}>
              <Link
                to={link.to}
                className="flex min-h-tap flex-col rounded-card border border-border bg-surface px-4 py-3 hover:bg-surface-2"
              >
                <span className="font-medium">{link.label()}</span>
                <span className="text-sm text-muted">{link.hint()}</span>
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      <ThemeCard />
      <Card title={t('settings.sections.account')}>
        <div className="flex flex-col gap-3">
          {user && (
            <p className="text-sm text-muted [overflow-wrap:anywhere]">
              {t('settings.signedInAs', { email: user.email })}
            </p>
          )}
          <Button
            variant="secondary"
            loading={busy && unsynced === null}
            disabled={busy}
            onClick={() => void requestSignOut()}
          >
            {t('auth.logout')}
          </Button>
        </div>
      </Card>
      <Dialog
        open={unsynced !== null}
        onClose={() => setUnsynced(null)}
        title={t('auth.logoutConfirm.title')}
        footer={
          <>
            <Button variant="secondary" onClick={() => setUnsynced(null)}>
              {t('auth.logoutConfirm.cancel')}
            </Button>
            <Button variant="danger" loading={busy} onClick={() => void signOutNow()}>
              {t('auth.logoutConfirm.confirm')}
            </Button>
          </>
        }
      >
        <p>
          {unsynced === 1
            ? t('auth.logoutConfirm.bodyOne')
            : t('auth.logoutConfirm.body', { count: String(unsynced ?? 0) })}
        </p>
      </Dialog>
    </div>
  );
}

/** Hell / Dunkel / Wie System, stored per device (ADR-0073). */
function ThemeCard() {
  const [choice, setChoice] = useState<ThemeChoice>(readThemeChoice);
  return (
    <Card title={t('settings.theme.title')}>
      <fieldset className="flex flex-wrap gap-2" data-testid="theme-choice">
        <legend className="sr-only">{t('settings.theme.title')}</legend>
        {THEME_CHOICES.map((option) => (
          <label
            key={option}
            className={cn(
              'flex min-h-tap cursor-pointer items-center gap-2 rounded-xl border px-4 py-2 font-medium',
              choice === option
                ? 'border-primary bg-primary-soft'
                : 'border-border bg-surface hover:bg-surface-2',
            )}
          >
            <input
              type="radio"
              name="theme"
              value={option}
              checked={choice === option}
              onChange={() => {
                setChoice(option);
                saveThemeChoice(option);
              }}
              className="accent-primary"
            />
            {t(`settings.theme.${option}`)}
          </label>
        ))}
      </fieldset>
    </Card>
  );
}
