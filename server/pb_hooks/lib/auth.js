// Registration, invites and household helpers (T02). Load inside handlers with:
//   const auth = require(`${__hooks}/lib/auth.js`);

/** Invites are valid for 7 days. */
const INVITE_DAYS = 7;
/** Unambiguous alphabet for invite codes (no 0/O, 1/I/L). */
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 10;
const MIN_PASSWORD = 8;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Normalises user input of an invite code: uppercase, without spaces and dashes. */
function normalizeCode(code) {
  return String(code || '')
    .toUpperCase()
    .replace(/[\s-]/g, '');
}

function newInviteCode() {
  return $security.randomStringWithAlphabet(CODE_LENGTH, CODE_ALPHABET);
}

/** PocketBase datetime string → epoch ms. */
function pbDateToMs(value) {
  if (!value) return 0;
  const ms = Date.parse(String(value).replace(' ', 'T'));
  return isNaN(ms) ? 0 : ms;
}

function fieldError(field, code, message) {
  const data = {};
  data[field] = new ValidationError(code, message);
  return new BadRequestError(message, data);
}

/**
 * Validates the registration body and returns the cleaned values. Throws BadRequestError with
 * German messages per field.
 */
function validateRegistration(body) {
  const email = String((body && body.email) || '')
    .trim()
    .toLowerCase();
  const password = String((body && body.password) || '');
  const name = String((body && body.name) || '').trim();
  const inviteCode = normalizeCode(body && body.invite_code);
  if (!name) throw fieldError('name', 'required', 'Bitte gib deinen Namen ein.');
  if (name.length > 255) throw fieldError('name', 'too_long', 'Der Name ist zu lang.');
  if (!EMAIL_RE.test(email)) {
    throw fieldError('email', 'invalid', 'Bitte gib eine gültige E-Mail-Adresse ein.');
  }
  if (password.length < MIN_PASSWORD) {
    throw fieldError(
      'password',
      'too_short',
      'Das Passwort muss mindestens ' + MIN_PASSWORD + ' Zeichen lang sein.',
    );
  }
  if (password.length > 71) {
    throw fieldError('password', 'too_long', 'Das Passwort darf höchstens 71 Zeichen lang sein.');
  }
  return { email: email, password: password, name: name, inviteCode: inviteCode };
}

function findInvite(app, code) {
  try {
    return app.findFirstRecordByData('invites', 'code', code);
  } catch {
    return null;
  }
}

/** The admin with the oldest account (or null); its household takes in auto-joined users. */
function findOldestAdmin(app) {
  try {
    const admins = app.findRecordsByFilter('users', 'role = "admin"', 'created', 1, 0);
    return admins.length > 0 ? admins[0] : null;
  } catch {
    return null;
  }
}

/**
 * Creates the user inside a transaction. The very first user becomes admin of a new household;
 * every later user needs a valid, unexpired, unused invite and joins the inviter's household.
 * With `input.autoJoin` (OIDC sign-in with OIDC_AUTO_JOIN, no invite code given) a later user
 * joins the household of the oldest admin instead. Returns the created user record.
 *
 * Order matters (ADR 0042): once users exist, the invite is checked first, and only then is the
 * email checked and the password hashed. Without a valid invite the answer is the same for known
 * and unknown addresses (no account enumeration), and no bcrypt work is done.
 */
function registerUser(app, input) {
  let created = null;
  // Errors are collected instead of thrown inside the transaction callback, so the German
  // message survives the round trip through Go unchanged. Nothing is saved before a check fails.
  let failure = null;
  const fail = (field, code, message) => {
    failure = { field: field, code: code, message: message };
  };
  app.runInTransaction((txApp) => {
    const isFirst = txApp.countRecords('users') === 0;
    let invite = null;
    let householdId = '';
    if (!isFirst && !input.inviteCode && input.autoJoin) {
      // SSO auto-join (OIDC_AUTO_JOIN): the identity provider decides who may sign in, so a
      // new account joins the household of the oldest admin as a member, without an invite.
      const admin = findOldestAdmin(txApp);
      householdId = admin ? admin.getString('household') : '';
      if (!householdId) {
        return fail(
          'form',
          'no_household',
          'Auf diesem Server gibt es keinen Haushalt zum Beitreten.',
        );
      }
    } else if (!isFirst) {
      if (!input.inviteCode) {
        return fail(
          'invite_code',
          'required',
          'Für die Registrierung brauchst du einen Einladungscode.',
        );
      }
      invite = findInvite(txApp, input.inviteCode);
      if (!invite) return fail('invite_code', 'invalid', 'Dieser Einladungscode ist ungültig.');
      if (invite.getString('used_by')) {
        return fail('invite_code', 'used', 'Dieser Einladungscode wurde bereits verwendet.');
      }
      if (pbDateToMs(invite.getString('expires_at')) <= Date.now()) {
        return fail('invite_code', 'expired', 'Dieser Einladungscode ist abgelaufen.');
      }
      try {
        const inviter = txApp.findRecordById('users', invite.getString('created_by'));
        householdId = inviter.getString('household');
      } catch {
        householdId = '';
      }
    }

    let existing = null;
    try {
      existing = txApp.findAuthRecordByEmail('users', input.email);
    } catch {
      existing = null;
    }
    if (existing) return fail('email', 'taken', 'Diese E-Mail-Adresse ist bereits registriert.');

    const users = txApp.findCollectionByNameOrId('users');
    const user = new Record(users);
    user.setEmail(input.email);
    user.setPassword(input.password);
    user.setVerified(true);
    user.set('name', input.name);

    if (isFirst) {
      const household = new Record(txApp.findCollectionByNameOrId('households'));
      household.set('name', 'Haushalt von ' + input.name);
      txApp.save(household);
      user.set('role', 'admin');
      user.set('household', household.id);
    } else {
      user.set('role', 'member');
      user.set('household', householdId);
    }

    txApp.save(user);
    if (invite) {
      invite.set('used_by', user.id);
      txApp.save(invite);
    }
    created = user;
  });
  if (failure) throw fieldError(failure.field, failure.code, failure.message);
  return created;
}

/** Public base URL of the app for invite links (Origin header → app URL setting → host). */
function appBaseUrl(e, app) {
  const headers = e.requestInfo().headers || {};
  const origin = headers['origin'];
  if (origin && /^https?:\/\//.test(origin)) return origin.replace(/\/$/, '');
  const settingsUrl = app.settings().meta.appURL;
  if (settingsUrl && /^https?:\/\//.test(settingsUrl)) return settingsUrl.replace(/\/$/, '');
  const proto = headers['x_forwarded_proto'] || 'http';
  return proto + '://' + e.request.host;
}

function inviteUrl(base, code) {
  return base + '/registrieren?code=' + encodeURIComponent(code);
}

/** Creates an invite valid for 7 days; returns `{ code, url, expires_at }`. */
function createInvite(e, app, admin) {
  const invites = app.findCollectionByNameOrId('invites');
  const expires = new Date(Date.now() + INVITE_DAYS * 86400000);
  let record = null;
  for (let attempt = 0; attempt < 5 && !record; attempt++) {
    const code = newInviteCode();
    if (findInvite(app, code)) continue;
    const r = new Record(invites);
    r.set('code', code);
    r.set('created_by', admin.id);
    r.set('expires_at', expires.toISOString().replace('T', ' '));
    app.save(r);
    record = r;
  }
  if (!record) throw new InternalServerError('Einladung konnte nicht erstellt werden.');
  const code = record.getString('code');
  return {
    code: code,
    url: inviteUrl(appBaseUrl(e, app), code),
    expires_at: expires.toISOString(),
  };
}

/** Members and (for admins) open invites of the caller's household. */
function householdOverview(e, app, user) {
  const householdId = user.getString('household');
  let household = null;
  let members = [];
  if (householdId) {
    try {
      const h = app.findRecordById('households', householdId);
      household = { id: h.id, name: h.getString('name') };
    } catch {
      household = null;
    }
    members = app.findRecordsByFilter('users', 'household = {:h}', 'created', 500, 0, {
      h: householdId,
    });
  } else {
    members = [user];
  }
  const result = {
    household: household,
    members: members.map((m) => ({
      id: m.id,
      name: m.getString('name'),
      email: m.email(),
      role: m.getString('role') || 'member',
    })),
    invites: [],
  };
  if (user.getString('role') === 'admin') {
    const base = appBaseUrl(e, app);
    const now = Date.now();
    const open = app.findRecordsByFilter(
      'invites',
      'created_by = {:u} && used_by = ""',
      '-created',
      100,
      0,
      { u: user.id },
    );
    result.invites = open
      .filter((r) => pbDateToMs(r.getString('expires_at')) > now)
      .map((r) => ({
        code: r.getString('code'),
        url: inviteUrl(base, r.getString('code')),
        expires_at: new Date(pbDateToMs(r.getString('expires_at'))).toISOString(),
      }));
  }
  return result;
}

module.exports = {
  INVITE_DAYS,
  normalizeCode,
  validateRegistration,
  registerUser,
  createInvite,
  householdOverview,
  appBaseUrl,
};
