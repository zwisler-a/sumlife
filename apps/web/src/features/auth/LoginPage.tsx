import { useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router';
import { Button, Input } from '../../components/ui';
import { t } from '../../i18n';
import { SsoSignIn } from './SsoSignIn';
import { safeNext } from './redirects';
import {
  authErrors,
  login,
  useSessionUser,
  validateCredentials,
  wasSessionExpired,
  type FieldErrors,
} from './session';
import { useSignInOptions } from './useSignInOptions';

export default function LoginPage() {
  const user = useSessionUser();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const next = safeNext(params.get('next'));
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<FieldErrors>({});
  const [busy, setBusy] = useState(false);
  const options = useSignInOptions();

  if (user && !busy) return <Navigate to={next} replace />;

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const invalid = validateCredentials({ email, password }, 'login');
    setErrors(invalid);
    if (Object.keys(invalid).length > 0) return;
    setBusy(true);
    try {
      await login(email, password);
      void navigate(next, { replace: true });
    } catch (err) {
      setErrors(authErrors(err, 'login'));
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-bold">{t('auth.login.title')}</h1>
        <p className="text-muted">
          {options.password ? t('auth.login.intro') : t('sso.loginIntro')}
        </p>
      </div>
      {wasSessionExpired() && (
        <p role="status" className="rounded-card border border-border bg-surface-2 p-3 text-sm">
          {t('auth.sessionExpired')}
        </p>
      )}
      {options.password && (
        <form className="flex flex-col gap-4" onSubmit={onSubmit} noValidate>
          <Input
            label={t('auth.fields.email')}
            type="email"
            autoComplete="email"
            inputMode="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            error={errors.email}
            required
          />
          <Input
            label={t('auth.fields.password')}
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            error={errors.password}
            required
          />
          {errors.form && (
            <p role="alert" className="text-sm text-danger">
              {errors.form}
            </p>
          )}
          <Button type="submit" block size="lg" loading={busy}>
            {t('auth.login.submit')}
          </Button>
        </form>
      )}
      <SsoSignIn
        mode="login"
        providers={options.providers}
        divider={options.password}
        onSignedIn={() => void navigate(next, { replace: true })}
      />
      {options.password && (
        <p className="text-sm text-muted">
          {t('auth.login.noAccount')}{' '}
          <Link className="font-medium text-primary underline" to="/registrieren">
            {t('auth.login.toRegister')}
          </Link>
        </p>
      )}
    </div>
  );
}
