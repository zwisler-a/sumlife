/// <reference path="../pb_data/types.d.ts" />
// Registration with invites and household routes (T02, ACC-1, ACC-7).
// Normal PocketBase self-registration is disabled (users.createRule = null, T01 migration).

// POST /api/sumlife/register — no auth. First user becomes admin; later users need an invite.
routerAdd('POST', '/api/sumlife/register', (e) => {
  const auth = require(`${__hooks}/lib/auth.js`);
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

// Optional Google sign-in (ACC-1, ADR-0036): configured from GOOGLE_CLIENT_ID /
// GOOGLE_CLIENT_SECRET (off when unset). Every save of the `users` collection (migrations, the
// dashboard) gets the environment's OAuth2 options, and the server applies them on every start.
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
    if (oauth.applyOAuthConfig(e.app)) e.app.logger().info('Google sign-in enabled');
  } catch (err) {
    // fresh data dir before the first migration: the collection save in the migrations applies it
    console.log('Google sign-in config not applied yet: ' + String(err));
  }
});

// New Google accounts follow the registration rules (first user admin, later users need an
// invite code in createData.invite_code). Existing users sign in unchanged.
onRecordAuthWithOAuth2Request((e) => {
  const oauth = require(`${__hooks}/lib/oauth.js`);
  oauth.prepareOAuthUser(e, $app);
  e.next();
}, 'users');
