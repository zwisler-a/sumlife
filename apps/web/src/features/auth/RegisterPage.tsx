import { useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router';
import { Button, Input } from '../../components/ui';
import { t } from '../../i18n';
import { GoogleSignIn } from './GoogleSignIn';
import {
  authErrors,
  register,
  useSessionUser,
  validateCredentials,
  type FieldErrors,
} from './session';

export default function RegisterPage() {
  const user = useSessionUser();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const invited = params.get('code') ?? '';
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState(invited);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [busy, setBusy] = useState(false);

  if (user && !busy) return <Navigate to="/" replace />;

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const invalid = validateCredentials({ email, password, name }, 'register');
    setErrors(invalid);
    if (Object.keys(invalid).length > 0) return;
    setBusy(true);
    try {
      await register({
        name: name.trim(),
        email: email.trim(),
        password,
        ...(code.trim() ? { invite_code: code.trim() } : {}),
      });
      void navigate('/onboarding', { replace: true });
    } catch (err) {
      setErrors(authErrors(err, 'register'));
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-bold">{t('auth.register.title')}</h1>
        <p className="text-muted">
          {invited ? t('auth.register.introInvite') : t('auth.register.intro')}
        </p>
      </div>
      <form className="flex flex-col gap-4" onSubmit={onSubmit} noValidate>
        <Input
          label={t('auth.fields.name')}
          autoComplete="given-name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          error={errors.name}
          required
        />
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
          autoComplete="new-password"
          hint={t('auth.fields.passwordHint')}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          error={errors.password}
          required
        />
        <Input
          label={t('auth.fields.inviteCode')}
          autoComplete="off"
          autoCapitalize="characters"
          hint={t('auth.fields.inviteCodeHint')}
          value={code}
          onChange={(e) => setCode(e.target.value)}
          error={errors.invite_code}
        />
        {errors.form && (
          <p role="alert" className="text-sm text-danger">
            {errors.form}
          </p>
        )}
        <Button type="submit" block size="lg" loading={busy}>
          {t('auth.register.submit')}
        </Button>
      </form>
      <GoogleSignIn
        mode="register"
        createData={() => ({ inviteCode: code, name })}
        onSignedIn={({ isNew }) => void navigate(isNew ? '/onboarding' : '/', { replace: true })}
      />
      <p className="text-sm text-muted">
        {t('auth.register.haveAccount')}{' '}
        <Link className="font-medium text-primary underline" to="/login">
          {t('auth.register.toLogin')}
        </Link>
      </p>
    </div>
  );
}
