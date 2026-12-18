/// <reference path="../pb_data/types.d.ts" />
// Registration with invites and household routes (T02, ACC-1, ACC-7).
// Normal PocketBase self-registration is disabled (users.createRule = null, T01 migration).

// POST /api/sumlife/register — no auth. First user becomes admin; later users need an invite.
routerAdd('POST', '/api/sumlife/register', (e) => {
  const auth = require(`${__hooks}/lib/auth.js`);
  const oauth = require(`${__hooks}/lib/oauth.js`);
  if (!oauth.passwordLoginEnabled()) {
    // PASSWORD_LOGIN=false: accounts are created only through single sign-on.
    throw new ForbiddenError('Auf diesem Server meldest du dich nur über Single Sign-on an.');
  }
  if (e.auth) throw new BadRequestError('Du bist bereits angemeldet.');
  const input = auth.validateRegistration(e.requestInfo().body);
  const user = auth.registerUser($app, input);
  return $apis.recordAuthResponse(e, user, 'password');
});

// POST /api/sumlife/invites — admin only. Creates an invite code valid for 7 days.
routerAdd(
  'POST',
  '/api/sumlife/invites',
  (e) => {
    const auth = require(`${__hooks}/lib/auth.js`);
    if (e.auth.collection().name !== 'users' || e.auth.getString('role') !== 'admin') {
      throw new ForbiddenError('Nur Administratoren können Einladungen erstellen.');
    }
    return e.json(200, auth.createInvite(e, $app, e.auth));
  },
  $apis.requireAuth('users'),
);

// GET /api/sumlife/household — members of the caller's household (+ open invites for admins).
routerAdd(
  'GET',
  '/api/sumlife/household',
  (e) => {
    const auth = require(`${__hooks}/lib/auth.js`);
    return e.json(200, auth.householdOverview(e, $app, e.auth));
  },
  $apis.requireAuth('users'),
);

// Sign-in options from the environment (ACC-1, ADR-0036 and the OIDC ADR): Google
// (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET), generic OIDC (OIDC_* variables) and the password
// switch (PASSWORD_LOGIN). Every save of the `users` collection (migrations, the dashboard) gets
// the environment's options, and the server applies them on every start.
onCollectionUpdate((e) => {
  if (e.collection.name === 'users') {
    const oauth = require(`${__hooks}/lib/oauth.js`);
    oauth.applyToCollection(e.collection);
  }
  e.next();
});

onBootstrap((e) => {
  e.next();
  const oauth = require(`${__hooks}/lib/oauth.js`);
  try {
    const applied = oauth.applyOAuthConfig(e.app);
    if (applied.google) e.app.logger().info('Google sign-in enabled');
    if (applied.oidc) e.app.logger().info('OIDC sign-in enabled');
    if (!applied.password) e.app.logger().info('Password sign-in disabled (PASSWORD_LOGIN=false)');
    if (oauth.passwordConfig().ignored) {
      e.app
        .logger()
        .warn('PASSWORD_LOGIN=false ignored: no Google or OIDC sign-in is configured');
    }
  } catch (err) {
    // fresh data dir before the first migration: the collection save in the migrations applies it
    console.log('Sign-in config not applied yet: ' + String(err));
  }
});

// New OAuth2 accounts follow the registration rules (first user admin, later users need an
// invite code in createData.invite_code, or join the oldest admin's household with
// OIDC_AUTO_JOIN). Existing users sign in unchanged.
onRecordAuthWithOAuth2Request((e) => {
  const oauth = require(`${__hooks}/lib/oauth.js`);
  oauth.prepareOAuthUser(e, $app);
  e.next();
}, 'users');
