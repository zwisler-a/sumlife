// Sign-in options from the environment (ACC-1). Optional Google sign-in (ADR-0036), optional
// generic OpenID Connect sign-in (e.g. Authelia) and the password-login switch, applied to the
// `users` collection on every server start and every save of the collection. New OAuth2 accounts
// go through the same rules as /api/sumlife/register: the first user becomes admin of a new
// household, every later user needs a valid invite code (sent as `createData.invite_code`) —
// except OIDC accounts when OIDC_AUTO_JOIN is on: they join the household of the oldest admin.
// Load inside handlers with: const oauth = require(`${__hooks}/lib/oauth.js`);

/** Label of the OIDC button when OIDC_DISPLAY_NAME is not set. */
const DEFAULT_OIDC_NAME = 'SSO';

function env(name) {
  return String($os.getenv(name) || '').trim();
}

/** Reads a boolean env variable; empty or unknown values give `fallback`. */
function envFlag(name, fallback) {
  const value = env(name).toLowerCase();
  if (['1', 'true', 'yes', 'on'].indexOf(value) >= 0) return true;
  if (['0', 'false', 'no', 'off'].indexOf(value) >= 0) return false;
  return fallback;
}

/**
 * Google OAuth settings from the environment. Enabled only when both GOOGLE_CLIENT_ID and
 * GOOGLE_CLIENT_SECRET are set. GOOGLE_AUTH_URL / GOOGLE_TOKEN_URL / GOOGLE_USERINFO_URL override
 * Google's endpoints (tests with a mock provider only).
 */
function googleConfig() {
  const clientId = env('GOOGLE_CLIENT_ID');
  const clientSecret = env('GOOGLE_CLIENT_SECRET');
  return {
    enabled: clientId !== '' && clientSecret !== '',
    clientId: clientId,
    clientSecret: clientSecret,
    authURL: env('GOOGLE_AUTH_URL'),
    tokenURL: env('GOOGLE_TOKEN_URL'),
    userInfoURL: env('GOOGLE_USERINFO_URL'),
  };
}

/**
 * Generic OpenID Connect settings (PocketBase provider `oidc`). Enabled only when the client id,
 * the secret and all three endpoint URLs are set. OIDC_DISPLAY_NAME is the button label.
 */
function oidcConfig() {
  const cfg = {
    clientId: env('OIDC_CLIENT_ID'),
    clientSecret: env('OIDC_CLIENT_SECRET'),
    authURL: env('OIDC_AUTH_URL'),
    tokenURL: env('OIDC_TOKEN_URL'),
    userInfoURL: env('OIDC_USERINFO_URL'),
    displayName: env('OIDC_DISPLAY_NAME') || DEFAULT_OIDC_NAME,
    autoJoin: envFlag('OIDC_AUTO_JOIN', false),
    enabled: false,
  };
  cfg.enabled =
    cfg.clientId !== '' &&
    cfg.clientSecret !== '' &&
    cfg.authURL !== '' &&
    cfg.tokenURL !== '' &&
    cfg.userInfoURL !== '';
  return cfg;
}

/**
 * Password sign-in switch (PASSWORD_LOGIN, default on). It can only be switched off while at
 * least one OAuth2 provider is configured; otherwise nobody could sign in and it stays on.
 */
function passwordConfig() {
  const requested = envFlag('PASSWORD_LOGIN', true);
  const ssoAvailable = googleConfig().enabled || oidcConfig().enabled;
  return {
    enabled: requested || !ssoAvailable,
    /** PASSWORD_LOGIN=false was ignored because no OAuth2 provider is configured. */
    ignored: !requested && !ssoAvailable,
  };
}

/** True when password sign-in and registration with a password are allowed. */
function passwordLoginEnabled() {
  return passwordConfig().enabled;
}

/** The OAuth2 provider list for the `users` collection (empty when nothing is configured). */
function providersFromEnv() {
  const providers = [];
  const google = googleConfig();
  if (google.enabled) {
    const provider = {
      name: 'google',
      clientId: google.clientId,
      clientSecret: google.clientSecret,
    };
    if (google.authURL) provider.authURL = google.authURL;
    if (google.tokenURL) provider.tokenURL = google.tokenURL;
    if (google.userInfoURL) provider.userInfoURL = google.userInfoURL;
    providers.push(provider);
  }
  const oidc = oidcConfig();
  if (oidc.enabled) {
    providers.push({
      name: 'oidc',
      clientId: oidc.clientId,
      clientSecret: oidc.clientSecret,
      authURL: oidc.authURL,
      tokenURL: oidc.tokenURL,
      // claims (sub, email, email_verified, name) come from the userinfo endpoint
      userInfoURL: oidc.userInfoURL,
      displayName: oidc.displayName,
      pkce: true,
    });
  }
  return providers;
}

/**
 * Sets the OAuth2 and password options of the given `users` collection (not saved) from the
 * environment. The environment is the single source of truth: changes in the PocketBase
 * dashboard or older migrations are overwritten. Returns a summary for the start-up log.
 */
function applyToCollection(users) {
  const providers = providersFromEnv();
  users.oauth2.providers = providers;
  users.oauth2.enabled = providers.length > 0;
  users.passwordAuth.enabled = passwordLoginEnabled();
  return {
    google: providers.some((p) => p.name === 'google'),
    oidc: providers.some((p) => p.name === 'oidc'),
    password: users.passwordAuth.enabled,
  };
}

/** Saves the `users` collection so its sign-in options match the environment (server start). */
function applyOAuthConfig(app) {
  const users = app.findCollectionByNameOrId('users');
  const summary = applyToCollection(users);
  app.save(users);
  return summary;
}

/** German error for an account without a (verified) email address, per provider. */
function missingEmailMessage(providerName) {
  if (providerName === 'google') return 'Dein Google-Konto hat keine E-Mail-Adresse.';
  return (
    'Dein ' +
    oidcConfig().displayName +
    '-Konto hat keine bestätigte E-Mail-Adresse. Bitte wende dich an die Verwaltung der Anmeldung.'
  );
}

/**
 * onRecordAuthWithOAuth2Request handler body. Existing (or email-matched) users sign in as usual.
 * For an unknown account the user is created here with the registration rules (invite or
 * OIDC auto-join, household, role) and assigned to `e.record`, so PocketBase only links the
 * identity and never creates a user on its own. Throws BadRequestError with German messages.
 */
function prepareOAuthUser(e, app) {
  if (e.record) return;
  const auth = require(`${__hooks}/lib/auth.js`);
  const providerName = String(e.providerName || '');
  const user = e.oAuth2User || {};
  const data = e.createData || {};
  // PocketBase fills the email only when the provider marks it as verified (email_verified).
  const email = String(user.email || '')
    .trim()
    .toLowerCase();
  if (!email) {
    const message = missingEmailMessage(providerName);
    throw new BadRequestError(message, { email: new ValidationError('invalid', message) });
  }
  const name =
    String(data.name || '').trim() ||
    String(user.name || '').trim() ||
    String(user.username || '').trim() ||
    email.split('@')[0];
  e.record = auth.registerUser(app, {
    email: email,
    // OAuth2 accounts have no password; a random one keeps the required field filled.
    password: $security.randomString(48),
    name: name.slice(0, 255),
    inviteCode: auth.normalizeCode(data.invite_code),
    autoJoin: providerName === 'oidc' && oidcConfig().autoJoin,
  });
  e.isNewRecord = true;
}

module.exports = {
  DEFAULT_OIDC_NAME,
  envFlag,
  googleConfig,
  oidcConfig,
  passwordConfig,
  passwordLoginEnabled,
  providersFromEnv,
  applyToCollection,
  applyOAuthConfig,
  prepareOAuthUser,
};
