import { useEffect, type ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router';
import { Spinner } from '../../components/ui';
import { t } from '../../i18n';
import { useOnboardingStatus } from '../onboarding/profileApi';
import { refreshSession, useSessionUser, wasSignedOutExplicitly } from './session';
import { loginRedirect } from './redirects';

export function FullPageSpinner() {
  return (
    <div className="flex min-h-dvh items-center justify-center" role="status">
      <Spinner />
      <span className="sr-only">{t('auth.checking')}</span>
    </div>
  );
}

/**
 * Route guard for the main app: signed-out users go to /login, users without a finished
 * onboarding go to /onboarding.
 */
export function RequireAuth({ children }: { children: ReactNode }) {
  const user = useSessionUser();
  const location = useLocation();
  const onboarding = useOnboardingStatus(user?.id);

  useEffect(() => {
    if (user) void refreshSession();
  }, [user]);

  if (!user) {
    const to = wasSignedOutExplicitly()
      ? '/login'
      : loginRedirect(location.pathname, location.search);
    return <Navigate to={to} replace />;
  }
  if (onboarding === 'loading') return <FullPageSpinner />;
  if (onboarding === 'pending') return <Navigate to="/onboarding" replace />;
  return <>{children}</>;
}
