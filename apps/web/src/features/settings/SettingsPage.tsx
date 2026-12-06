import { Link, useNavigate } from 'react-router';
import { Button, Card } from '../../components/ui';
import { t } from '../../i18n';
import { logout, useSessionUser } from '../auth/session';
import { isAndroidShell } from '../health-connect/bridge';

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
];

export default function SettingsPage() {
  const user = useSessionUser();
  const navigate = useNavigate();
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
      <Card title={t('settings.sections.account')}>
        <div className="flex flex-col gap-3">
          {user && (
            <p className="text-sm text-muted">{t('settings.signedInAs', { email: user.email })}</p>
          )}
          <Button
            variant="secondary"
            onClick={() => {
              logout();
              void navigate('/login', { replace: true });
            }}
          >
            {t('auth.logout')}
          </Button>
        </div>
      </Card>
    </div>
  );
}
