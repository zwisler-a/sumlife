// Optional Google sign-in (ACC-1, ADR-0036). Off by default; switched on only by environment
// variables, applied to the `users` collection on every server start. New Google accounts go
// through the same rules as /api/sumlife/register: the first user becomes admin of a new
// household, every later user needs a valid invite code (sent as `createData.invite_code`).
// Load inside handlers with: const oauth = require(`${__hooks}/lib/oauth.js`);

/**
 * Google OAuth settings from the environment. Enabled only when both GOOGLE_CLIENT_ID and
 * GOOGLE_CLIENT_SECRET are set. GOOGLE_AUTH_URL / GOOGLE_TOKEN_URL / GOOGLE_USERINFO_URL override
 * Google's endpoints (tests with a mock provider only).
 */
function googleConfig() {
  const clientId = String($os.getenv('GOOGLE_CLIENT_ID') || '').trim();
  const clientSecret = String($os.getenv('GOOGLE_CLIENT_SECRET') || '').trim();
  return {
    enabled: clientId !== '' && clientSecret !== '',
    clientId: clientId,
    clientSecret: clientSecret,
    authURL: String($os.getenv('GOOGLE_AUTH_URL') || '').trim(),
    tokenURL: String($os.getenv('GOOGLE_TOKEN_URL') || '').trim(),
    userInfoURL: String($os.getenv('GOOGLE_USERINFO_URL') || '').trim(),
  };
}

/**
 * Sets the OAuth2 options of the given `users` collection (not saved) from the environment. The
 * environment is the single source of truth: without both Google variables OAuth2 stays off, even
 * if someone enables it in the PocketBase dashboard or an older migration touches it.
 */
function applyToCollection(users) {
  const cfg = googleConfig();
  if (cfg.enabled) {
    const provider = {
      name: 'google',
      clientId: cfg.clientId,
      clientSecret: cfg.clientSecret,
    };
    if (cfg.authURL) provider.authURL = cfg.authURL;
    if (cfg.tokenURL) provider.tokenURL = cfg.tokenURL;
    if (cfg.userInfoURL) provider.userInfoURL = cfg.userInfoURL;
    users.oauth2.providers = [provider];
    users.oauth2.enabled = true;
  } else {
    users.oauth2.providers = [];
    users.oauth2.enabled = false;
  }
  return cfg.enabled;
}

/** Saves the `users` collection so its OAuth2 options match the environment (server start). */
function applyOAuthConfig(app) {
  const users = app.findCollectionByNameOrId('users');
  const enabled = applyToCollection(users);
  app.save(users);
  return enabled;
}

/**
 * onRecordAuthWithOAuth2Request handler body. Existing (or email-matched) users sign in as usual.
 * For an unknown Google account the user is created here with the registration rules (invite,
 * household, role) and assigned to `e.record`, so PocketBase only links the Google identity and
 * never creates a user on its own. Throws BadRequestError with German messages.
 */
function prepareOAuthUser(e, app) {
  if (e.record) return;
  const auth = require(`${__hooks}/lib/auth.js`);
  const user = e.oAuth2User || {};
  const data = e.createData || {};
  const email = String(user.email || '')
    .trim()
    .toLowerCase();
  if (!email) {
    const message = 'Dein Google-Konto hat keine E-Mail-Adresse.';
    throw new BadRequestError(message, { email: new ValidationError('invalid', message) });
  }
  const name =
    String(data.name || '').trim() || String(user.name || '').trim() || email.split('@')[0];
  e.record = auth.registerUser(app, {
    email: email,
    // Google accounts have no password; a random one keeps the required field filled.
    password: $security.randomString(48),
    name: name.slice(0, 255),
    inviteCode: auth.normalizeCode(data.invite_code),
  });
  e.isNewRecord = true;
}

module.exports = { googleConfig, applyToCollection, applyOAuthConfig, prepareOAuthUser };
