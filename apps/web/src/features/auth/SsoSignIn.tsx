import { useState } from 'react';
import { Button } from '../../components/ui';
import { t } from '../../i18n';
import { loginWithProvider, ssoError, type SessionUser, type SsoProvider } from './session';

type Props = {
  mode: 'login' | 'register';
  /** OAuth2 providers the server offers (Google, OIDC); renders nothing when empty. */
  providers: SsoProvider[];
  /** Shows the "oder" divider above the buttons (only next to the password form). */
  divider: boolean;
  /** Shows the hint to enter the invite code first (registration form). */
  inviteHint?: boolean;
  /** Extra data for a new account (registration page: invite code and name). */
  createData?: () => { inviteCode?: string; name?: string };
  onSignedIn: (result: { user: SessionUser; isNew: boolean }) => void;
};

function label(provider: SsoProvider, mode: Props['mode']): string {
  if (provider.name === 'google') {
    return mode === 'login' ? t('auth.google.login') : t('auth.google.register');
  }
  return mode === 'login'
    ? t('sso.login', { name: provider.displayName })
    : t('sso.register', { name: provider.displayName });
}

/**
 * Single sign-on buttons: "Mit Google anmelden" (ADR-0036) and "Mit <OIDC_DISPLAY_NAME>
 * anmelden" for the generic OIDC provider. The buttons stay clickable while the popup is open:
 * the SDK cannot tell when the user closes it, and a second click cancels the pending flow.
 */
export function SsoSignIn({ mode, providers, divider, inviteHint, createData, onSignedIn }: Props) {
  const [error, setError] = useState('');

  if (providers.length === 0) return null;

  const onClick = async (provider: SsoProvider) => {
    setError('');
    try {
      onSignedIn(await loginWithProvider(provider.name, createData?.() ?? {}));
    } catch (err) {
      setError(ssoError(err, provider));
    }
  };

  return (
    <div className="flex flex-col gap-3">
      {divider && (
        <div className="flex items-center gap-3 text-sm text-muted" aria-hidden="true">
          <span className="h-px flex-1 bg-border" />
          {t('auth.google.or')}
          <span className="h-px flex-1 bg-border" />
        </div>
      )}
      {providers.map((provider) => (
        <Button
          key={provider.name}
          type="button"
          variant={divider ? 'secondary' : 'primary'}
          block
          size="lg"
          onClick={() => void onClick(provider)}
        >
          {label(provider, mode)}
        </Button>
      ))}
      {inviteHint && <p className="text-sm text-muted">{t('auth.google.registerHint')}</p>}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
