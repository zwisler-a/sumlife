// Unit tests for the sign-in options (server/pb_hooks/lib/oauth.js) and the OIDC auto-join in
// registerUser (server/pb_hooks/lib/auth.js). The JSVM globals ($os, $security, __hooks, Record,
// BadRequestError, ValidationError) are stubbed on globalThis.
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

type Provider = {
  name: string;
  clientId: string;
  clientSecret: string;
  authURL?: string;
  tokenURL?: string;
  userInfoURL?: string;
  displayName?: string;
  pkce?: boolean;
};
type UsersCollection = {
  name: string;
  oauth2: { enabled: boolean; providers: Provider[] };
  passwordAuth: { enabled: boolean };
};
type OidcConfig = {
  enabled: boolean;
  clientId: string;
  displayName: string;
  autoJoin: boolean;
};
type OAuthLib = {
  DEFAULT_OIDC_NAME: string;
  envFlag: (name: string, fallback: boolean) => boolean;
  oidcConfig: () => OidcConfig;
  passwordConfig: () => { enabled: boolean; ignored: boolean };
  passwordLoginEnabled: () => boolean;
  providersFromEnv: () => Provider[];
  applyToCollection: (users: UsersCollection) => {
    google: boolean;
    oidc: boolean;
    password: boolean;
  };
  prepareOAuthUser: (e: OAuthEvent, app: unknown) => void;
};
type OAuthEvent = {
  providerName: string;
  record: FakeRecord | null;
  isNewRecord?: boolean;
  oAuth2User: { email?: string; name?: string; username?: string };
  createData?: Record<string, string>;
};

const require = createRequire(import.meta.url);
const hooksDir = fileURLToPath(new URL('../pb_hooks', import.meta.url));
const oauth = require('../pb_hooks/lib/oauth.js') as OAuthLib;

// ------------------------------------------------------------------ fake JSVM + PocketBase app

class FakeValidationError {
  constructor(
    public code: string,
    public message: string,
  ) {}
}
class FakeBadRequestError extends Error {
  constructor(
    message: string,
    public data: Record<string, FakeValidationError> = {},
  ) {
    super(message);
  }
}

let nextId = 1;
class FakeRecord {
  id = `rec${String(nextId++).padStart(12, '0')}`;
  data: Record<string, unknown> = {};
  constructor(public collection: { name: string }) {}
  getString(k: string) {
    const v = this.data[k];
    return v === undefined || v === null ? '' : String(v);
  }
  set(k: string, v: unknown) {
    this.data[k] = v;
  }
  setEmail(v: string) {
    this.data.email = v;
  }
  email() {
    return this.getString('email');
  }
  setPassword(v: string) {
    this.data.password = v;
  }
  setVerified(v: boolean) {
    this.data.verified = v;
  }
}

function fakeApp() {
  const tables = {
    users: [] as FakeRecord[],
    households: [] as FakeRecord[],
    invites: [] as FakeRecord[],
  };
  const table = (name: string) => (tables as Record<string, FakeRecord[]>)[name]!;
  const app = {
    tables,
    runInTransaction(fn: (tx: unknown) => void) {
      fn(app);
    },
    countRecords: (name: string) => table(name).length,
    findCollectionByNameOrId: (name: string) => ({ name }),
    findFirstRecordByData(name: string, field: string, value: string) {
      const r = table(name).find((x) => x.getString(field) === value);
      if (!r) throw new Error('not found');
      return r;
    },
    findRecordById(name: string, id: string) {
      const r = table(name).find((x) => x.id === id);
      if (!r) throw new Error('not found');
      return r;
    },
    findAuthRecordByEmail(name: string, email: string) {
      const r = table(name).find((x) => x.email() === email);
      if (!r) throw new Error('not found');
      return r;
    },
    findRecordsByFilter(name: string, filter: string, sort: string, limit: number) {
      expect(filter).toBe('role = "admin"');
      expect(sort).toBe('created');
      // insertion order = creation order
      return table(name)
        .filter((x) => x.getString('role') === 'admin')
        .slice(0, limit);
    },
    save(r: FakeRecord) {
      const list = table(r.collection.name);
      if (!list.includes(r)) list.push(r);
    },
  };
  return app;
}

type Globals = Record<string, unknown>;
const g = globalThis as Globals;
let env: Record<string, string> = {};

const OIDC_ENV = {
  OIDC_CLIENT_ID: 'sumlife',
  OIDC_CLIENT_SECRET: 'geheim',
  OIDC_AUTH_URL: 'https://auth.example.invalid/api/oidc/authorization',
  OIDC_TOKEN_URL: 'https://auth.example.invalid/api/oidc/token',
  OIDC_USERINFO_URL: 'https://auth.example.invalid/api/oidc/userinfo',
};

beforeEach(() => {
  env = {};
  g.__hooks = hooksDir;
  g.$os = { getenv: (k: string) => env[k] ?? '' };
  g.$security = { randomString: (n: number) => 'x'.repeat(n) };
  g.Record = FakeRecord;
  g.BadRequestError = FakeBadRequestError;
  g.ValidationError = FakeValidationError;
});

afterEach(() => {
  for (const k of ['__hooks', '$os', '$security', 'Record', 'BadRequestError', 'ValidationError']) {
    delete g[k];
  }
});

function users(): UsersCollection {
  return {
    name: 'users',
    // as a dashboard edit might have left it: must be overwritten from the environment
    oauth2: {
      enabled: true,
      providers: [{ name: 'github', clientId: 'dashboard', clientSecret: 'dashboard' }],
    },
    passwordAuth: { enabled: true },
  };
}

// ------------------------------------------------------------------------------ configuration

describe('envFlag', () => {
  it('reads common true/false spellings and falls back otherwise', () => {
    for (const v of ['true', 'TRUE', '1', 'yes', 'on', ' true ']) {
      env.X = v;
      expect(oauth.envFlag('X', false), v).toBe(true);
    }
    for (const v of ['false', 'False', '0', 'no', 'off']) {
      env.X = v;
      expect(oauth.envFlag('X', true), v).toBe(false);
    }
    for (const v of ['', 'vielleicht']) {
      env.X = v;
      expect(oauth.envFlag('X', true), v).toBe(true);
      expect(oauth.envFlag('X', false), v).toBe(false);
    }
  });
});

describe('OIDC provider config', () => {
  it('is off by default and with any of the five variables missing', () => {
    expect(oauth.oidcConfig().enabled).toBe(false);
    for (const missing of Object.keys(OIDC_ENV)) {
      env = { ...OIDC_ENV, [missing]: '  ' };
      expect(oauth.oidcConfig().enabled, missing).toBe(false);
      expect(oauth.providersFromEnv(), missing).toEqual([]);
    }
  });

  it('adds the PocketBase `oidc` provider with PKCE, userinfo URL and display name', () => {
    env = { ...OIDC_ENV, OIDC_DISPLAY_NAME: 'Authelia' };
    expect(oauth.providersFromEnv()).toEqual([
      {
        name: 'oidc',
        clientId: 'sumlife',
        clientSecret: 'geheim',
        authURL: OIDC_ENV.OIDC_AUTH_URL,
        tokenURL: OIDC_ENV.OIDC_TOKEN_URL,
        userInfoURL: OIDC_ENV.OIDC_USERINFO_URL,
        displayName: 'Authelia',
        pkce: true,
      },
    ]);
  });

  it('labels the button "SSO" without OIDC_DISPLAY_NAME', () => {
    env = { ...OIDC_ENV };
    expect(oauth.oidcConfig().displayName).toBe('SSO');
    expect(oauth.providersFromEnv()[0]?.displayName).toBe(oauth.DEFAULT_OIDC_NAME);
  });

  it('auto-join is off unless OIDC_AUTO_JOIN is true', () => {
    env = { ...OIDC_ENV };
    expect(oauth.oidcConfig().autoJoin).toBe(false);
    env.OIDC_AUTO_JOIN = 'true';
    expect(oauth.oidcConfig().autoJoin).toBe(true);
  });

  it('coexists with Google (Google first)', () => {
    env = { ...OIDC_ENV, GOOGLE_CLIENT_ID: 'g-id', GOOGLE_CLIENT_SECRET: 'g-secret' };
    expect(oauth.providersFromEnv().map((p) => p.name)).toEqual(['google', 'oidc']);
  });
});

describe('applyToCollection', () => {
  it('turns OAuth2 off and keeps password sign-in on without any variables', () => {
    const u = users();
    expect(oauth.applyToCollection(u)).toEqual({ google: false, oidc: false, password: true });
    expect(u.oauth2).toEqual({ enabled: false, providers: [] });
    expect(u.passwordAuth.enabled).toBe(true);
  });

  it('switches password sign-in off with PASSWORD_LOGIN=false and an OIDC provider', () => {
    env = { ...OIDC_ENV, PASSWORD_LOGIN: 'false' };
    const u = users();
    expect(oauth.applyToCollection(u)).toEqual({ google: false, oidc: true, password: false });
    expect(u.oauth2.enabled).toBe(true);
    expect(u.oauth2.providers.map((p) => p.name)).toEqual(['oidc']);
    expect(u.passwordAuth.enabled).toBe(false);
    expect(oauth.passwordLoginEnabled()).toBe(false);
  });

  it('turns password sign-in back on when PASSWORD_LOGIN is removed', () => {
    env = { ...OIDC_ENV };
    const u = users();
    u.passwordAuth.enabled = false;
    oauth.applyToCollection(u);
    expect(u.passwordAuth.enabled).toBe(true);
  });

  it('ignores PASSWORD_LOGIN=false when no SSO provider is configured (no lock-out)', () => {
    env = { PASSWORD_LOGIN: 'false', OIDC_CLIENT_ID: 'sumlife' };
    const u = users();
    expect(oauth.applyToCollection(u).password).toBe(true);
    expect(oauth.passwordConfig()).toEqual({ enabled: true, ignored: true });
  });

  it('also accepts Google alone as the only sign-in method', () => {
    env = { GOOGLE_CLIENT_ID: 'g', GOOGLE_CLIENT_SECRET: 's', PASSWORD_LOGIN: '0' };
    expect(oauth.passwordConfig()).toEqual({ enabled: false, ignored: false });
  });
});

// ------------------------------------------------------------------------- new OAuth2 users

function event(over: Partial<OAuthEvent>): OAuthEvent {
  return { providerName: 'oidc', record: null, oAuth2User: {}, createData: {}, ...over };
}

function signIn(app: ReturnType<typeof fakeApp>, over: Partial<OAuthEvent>): FakeRecord {
  const e = event(over);
  oauth.prepareOAuthUser(e, app);
  expect(e.isNewRecord).toBe(true);
  return e.record!;
}

describe('prepareOAuthUser', () => {
  it('leaves existing (email-matched) users alone', () => {
    const app = fakeApp();
    const existing = new FakeRecord({ name: 'users' });
    const e = event({ record: existing, oAuth2User: { email: 'a@x.invalid' } });
    oauth.prepareOAuthUser(e, app);
    expect(e.record).toBe(existing);
    expect(e.isNewRecord).toBeUndefined();
    expect(app.tables.users).toHaveLength(0);
  });

  it('makes the first OIDC user admin of a new household', () => {
    env = { ...OIDC_ENV, OIDC_AUTO_JOIN: 'true' };
    const app = fakeApp();
    const anna = signIn(app, { oAuth2User: { email: 'Anna@X.invalid', name: 'Anna' } });
    expect(anna.getString('role')).toBe('admin');
    expect(anna.email()).toBe('anna@x.invalid');
    expect(anna.getString('name')).toBe('Anna');
    expect(app.tables.households).toHaveLength(1);
    expect(anna.getString('household')).toBe(app.tables.households[0]?.id);
  });

  it('with OIDC_AUTO_JOIN, later users join the oldest admin household without invite', () => {
    env = { ...OIDC_ENV, OIDC_AUTO_JOIN: 'true' };
    const app = fakeApp();
    const anna = signIn(app, { oAuth2User: { email: 'anna@x.invalid', name: 'Anna' } });
    // a second household with a younger admin must not take in auto-joined users
    const other = new FakeRecord({ name: 'households' });
    app.save(other);
    const younger = new FakeRecord({ name: 'users' });
    younger.set('role', 'admin');
    younger.set('household', other.id);
    app.save(younger);

    const ben = signIn(app, { oAuth2User: { email: 'ben@x.invalid', username: 'ben' } });
    expect(ben.getString('role')).toBe('member');
    expect(ben.getString('household')).toBe(anna.getString('household'));
    expect(ben.getString('name')).toBe('ben');
    expect(app.tables.households).toHaveLength(2);
  });

  it('with OIDC_AUTO_JOIN, a given invite code still decides the household', () => {
    env = { ...OIDC_ENV, OIDC_AUTO_JOIN: 'true' };
    const app = fakeApp();
    signIn(app, { oAuth2User: { email: 'anna@x.invalid' } });
    const e = event({ oAuth2User: { email: 'ben@x.invalid' }, createData: { invite_code: 'X' } });
    expect(() => oauth.prepareOAuthUser(e, app)).toThrow('Dieser Einladungscode ist ungültig.');
  });

  it('without OIDC_AUTO_JOIN, later OIDC users need an invite (as with Google)', () => {
    env = { ...OIDC_ENV };
    const app = fakeApp();
    signIn(app, { oAuth2User: { email: 'anna@x.invalid' } });
    const e = event({ oAuth2User: { email: 'ben@x.invalid' } });
    expect(() => oauth.prepareOAuthUser(e, app)).toThrow(
      'Für die Registrierung brauchst du einen Einladungscode.',
    );
    expect(app.tables.users).toHaveLength(1);
  });

  it('never auto-joins Google accounts', () => {
    env = { ...OIDC_ENV, OIDC_AUTO_JOIN: 'true', GOOGLE_CLIENT_ID: 'g', GOOGLE_CLIENT_SECRET: 's' };
    const app = fakeApp();
    signIn(app, { oAuth2User: { email: 'anna@x.invalid' } });
    const e = event({ providerName: 'google', oAuth2User: { email: 'ben@x.invalid' } });
    expect(() => oauth.prepareOAuthUser(e, app)).toThrow(
      'Für die Registrierung brauchst du einen Einladungscode.',
    );
  });

  it('fails in German when no admin household exists to join', () => {
    env = { ...OIDC_ENV, OIDC_AUTO_JOIN: 'true' };
    const app = fakeApp();
    const orphan = new FakeRecord({ name: 'users' });
    orphan.set('role', 'member');
    app.save(orphan);
    const e = event({ oAuth2User: { email: 'ben@x.invalid' } });
    expect(() => oauth.prepareOAuthUser(e, app)).toThrow(
      'Auf diesem Server gibt es keinen Haushalt zum Beitreten.',
    );
  });

  it('refuses accounts without a verified email, naming the provider', () => {
    env = { ...OIDC_ENV, OIDC_AUTO_JOIN: 'true', OIDC_DISPLAY_NAME: 'Authelia' };
    const app = fakeApp();
    let error: FakeBadRequestError | null = null;
    try {
      oauth.prepareOAuthUser(event({ oAuth2User: { name: 'Anna' } }), app);
    } catch (err) {
      error = err as FakeBadRequestError;
    }
    expect(error?.message).toBe(
      'Dein Authelia-Konto hat keine bestätigte E-Mail-Adresse. Bitte wende dich an die Verwaltung der Anmeldung.',
    );
    expect(error?.data.email?.code).toBe('invalid');
    expect(app.tables.users).toHaveLength(0);
    expect(() =>
      oauth.prepareOAuthUser(event({ providerName: 'google', oAuth2User: {} }), app),
    ).toThrow('Dein Google-Konto hat keine E-Mail-Adresse.');
  });
});
