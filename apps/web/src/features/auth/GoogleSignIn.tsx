import { useEffect, useState } from 'react';
import { Button } from '../../components/ui';
import { t } from '../../i18n';
import { googleError, googleSignInAvailable, loginWithGoogle, type SessionUser } from './session';

type Props = {
  mode: 'login' | 'register';
  /** Extra data for a new account (registration page: invite code and name). */
  createData?: () => { inviteCode?: string; name?: string };
  onSignedIn: (result: { user: SessionUser; isNew: boolean }) => void;
};

/**
 * "Mit Google anmelden" (ACC-1, ADR-0036). Renders nothing unless the server offers Google
 * sign-in, which is off by default. The button stays clickable while the popup is open: the SDK
 * cannot tell when the user closes it, and a second click cancels the pending flow.
 */
export function GoogleSignIn({ mode, createData, onSignedIn }: Props) {
  const [available, setAvailable] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    void googleSignInAvailable().then((ok) => {
      if (active) setAvailable(ok);
    });
    return () => {
      active = false;
    };
  }, []);

  if (!available) return null;

  const onClick = async () => {
    setError('');
    try {
      onSignedIn(await loginWithGoogle(createData?.() ?? {}));
    } catch (err) {
      setError(googleError(err));
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-3 text-sm text-muted" aria-hidden="true">
        <span className="h-px flex-1 bg-border" />
        {t('auth.google.or')}
        <span className="h-px flex-1 bg-border" />
      </div>
      <Button type="button" variant="secondary" block size="lg" onClick={() => void onClick()}>
        {mode === 'login' ? t('auth.google.login') : t('auth.google.register')}
      </Button>
      {mode === 'register' && <p className="text-sm text-muted">{t('auth.google.registerHint')}</p>}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
