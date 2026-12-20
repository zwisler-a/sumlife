// T17: security suite. For every collection and every custom route: a second user can neither
// read nor change the first user's data, and requests without a session are rejected (except
// the public routes register, share and health).
import crypto from 'node:crypto';
import { expect, test } from '@playwright/test';
import { SYNCED_COLLECTIONS, emptyNutrients, toLocalDate } from '@sumlife/shared';
import {
  api,
  assignHousehold,
  createOnboardedUser,
  createUser,
  newId,
  superuserToken,
  type ListResult,
  type TestUser,
} from './fixtures';

type Field = {
  name: string;
  type: string;
  required?: boolean;
  system?: boolean;
  values?: string[];
  pattern?: string;
  min?: number | null;
  max?: number | null;
  onlyInt?: boolean;
};
type CollectionInfo = { name: string; fields: Field[] };

const SKIP_FIELDS = new Set(['id', 'owner', 'modified_at', 'deleted', 'created', 'updated']);

/** A value that passes the field's validation (derived from the live collection schema). */
function sampleValue(field: Field): unknown {
  switch (field.type) {
    case 'text':
      if (field.pattern?.includes('\\d{4}')) return toLocalDate();
      if (field.pattern?.includes(':')) return '08:00';
      return `Geheim ${field.name}`;
    case 'number':
      return Math.max(1, field.min ?? 0);
    case 'bool':
      return false;
    case 'select':
      return field.values?.[0] ?? '';
    case 'json':
      // required json fields hold nutrient sets (nutrients, nutrients_per_100)
      return field.required ? { ...emptyNutrients(), kcal: 100 } : {};
    case 'relation':
      return '';
    case 'date':
      return '2026-12-06 08:00:00.000Z';
    default:
      return undefined;
  }
}

async function collectionInfo(name: string): Promise<CollectionInfo> {
  const res = await api<CollectionInfo>(`/api/collections/${name}`, {
    token: await superuserToken(),
  });
  if (res.status !== 200) throw new Error(`collection ${name}: ${res.status}`);
  return res.body;
}

/** A complete, valid record for a synced collection, owned by `owner`. */
async function sampleRecord(name: string, owner: string): Promise<Record<string, unknown>> {
  const info = await collectionInfo(name);
  const record: Record<string, unknown> = {
    id: newId(),
    owner,
    modified_at: Date.now(),
    deleted: false,
  };
  for (const field of info.fields) {
    if (field.system || SKIP_FIELDS.has(field.name)) continue;
    const value = sampleValue(field);
    if (value !== undefined) record[field.name] = value;
  }
  return record;
}

function idsOf(res: { body: unknown }): string[] {
  const items = (res.body as Partial<ListResult<{ id: string }>>).items ?? [];
  return items.map((i) => i.id);
}

/** A browser-like push subscription (valid P-256 key + 16-byte auth secret). */
function pushSubscription() {
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.generateKeys();
  return {
    endpoint: `http://127.0.0.1:9/push/${crypto.randomUUID()}`,
    keys: {
      p256dh: ecdh.getPublicKey().toString('base64url'),
      auth: crypto.randomBytes(16).toString('base64url'),
    },
    tz: 'Europe/Berlin',
  };
}

test.describe('security: synced collections', () => {
  let a: TestUser;
  let b: TestUser;
  test.beforeAll(async () => {
    [a, b] = await Promise.all([
      createUser({ name: 'Sicher Anna' }),
      createUser({ name: 'Neugierig Ben' }),
    ]);
  });

  for (const name of SYNCED_COLLECTIONS) {
    test(`${name}: other users and anonymous requests cannot read or write`, async () => {
      const base = `/api/collections/${name}/records`;
      const record = await sampleRecord(name, a.id);
      const created = await api<Record<string, unknown>>(base, { token: a.token, body: record });
      expect(created.status, JSON.stringify(created.body)).toBe(200);
      const id = record.id as string;

      // B: list, filtered list, view
      const list = await api(`${base}?perPage=500`, { token: b.token });
      expect(list.status).toBe(200);
      expect(idsOf(list)).not.toContain(id);
      const filtered = await api(
        `${base}?filter=${encodeURIComponent(`owner = "${a.id}" || id = "${id}"`)}`,
        { token: b.token },
      );
      expect(idsOf(filtered)).toEqual([]);
      expect((await api(`${base}/${id}`, { token: b.token })).status).toBe(404);

      // B: update, soft delete, take over, hard delete
      for (const body of [{ deleted: true }, { owner: b.id }, { modified_at: Date.now() + 1 }]) {
        const res = await api(`${base}/${id}`, { method: 'PATCH', token: b.token, body });
        expect(res.status, JSON.stringify(body)).toBe(404);
      }
      expect((await api(`${base}/${id}`, { method: 'DELETE', token: b.token })).status).toBe(404);

      // B: create a record in A's name, or reuse A's record id
      const forged = await api(base, {
        token: b.token,
        body: await sampleRecord(name, a.id),
      });
      expect([400, 403]).toContain(forged.status);
      const sameId = await api(base, {
        token: b.token,
        body: { ...(await sampleRecord(name, b.id)), id },
      });
      expect(sameId.status).toBe(400);

      // B cannot move an own record over to A
      const own = await sampleRecord(name, b.id);
      expect((await api(base, { token: b.token, body: own })).status).toBe(200);
      const moved = await api(`${base}/${own.id as string}`, {
        method: 'PATCH',
        token: b.token,
        body: { owner: a.id },
      });
      expect([400, 403, 404]).toContain(moved.status);

      // anonymous: list, view, create, update, delete
      expect(idsOf(await api(base))).not.toContain(id);
      expect((await api(`${base}/${id}`)).status).toBe(404);
      expect([400, 401, 403]).toContain(
        (await api(base, { body: await sampleRecord(name, a.id) })).status,
      );
      expect(
        (await api(`${base}/${id}`, { method: 'PATCH', body: { deleted: true } })).status,
      ).toBe(404);
      expect((await api(`${base}/${id}`, { method: 'DELETE' })).status).toBe(404);

      // A's record is untouched
      const after = await api<Record<string, unknown>>(`${base}/${id}`, { token: a.token });
      expect(after.status).toBe(200);
      expect(after.body).toMatchObject({ owner: a.id, deleted: false });
      expect(after.body.modified_at).toBe(record.modified_at);
    });
  }

  test('foods: the global catalog is readable for users only and not writable', async () => {
    const base = '/api/collections/foods/records';
    const catalog = { ...(await sampleRecord('foods', a.id)), owner: '' };
    expect([400, 403]).toContain((await api(base, { token: a.token, body: catalog })).status);
    const created = await api<{ id: string }>(base, {
      token: await superuserToken(),
      body: catalog,
    });
    expect(created.status).toBe(200);
    const id = created.body.id;
    expect((await api(`${base}/${id}`, { token: b.token })).status).toBe(200);
    expect((await api(`${base}/${id}`)).status).toBe(404);
    const patched = await api(`${base}/${id}`, {
      method: 'PATCH',
      token: b.token,
      body: { name_de: 'Manipuliert' },
    });
    expect([403, 404]).toContain(patched.status);
    expect([403, 404]).toContain(
      (await api(`${base}/${id}`, { method: 'DELETE', token: b.token })).status,
    );
    const owner = await api(`${base}/${id}`, {
      method: 'PATCH',
      token: b.token,
      body: { owner: b.id },
    });
    expect([403, 404]).toContain(owner.status);
  });
});

test.describe('security: other collections', () => {
  test('users and households: only the own record, role/household not self-assignable', async () => {
    const [a, b] = await Promise.all([createUser(), createUser()]);
    const [ha, hb] = [await assignHousehold(a, 'Haus A'), await assignHousehold(b, 'Haus B')];

    const users = await api('/api/collections/users/records?perPage=500', { token: b.token });
    expect(idsOf(users)).toEqual([b.id]);
    expect((await api(`/api/collections/users/records/${a.id}`, { token: b.token })).status).toBe(
      404,
    );
    expect(
      (
        await api(`/api/collections/users/records/${a.id}`, {
          method: 'PATCH',
          token: b.token,
          body: { name: 'Gehackt' },
        })
      ).status,
    ).toBe(404);
    expect([403, 404]).toContain(
      (await api(`/api/collections/users/records/${a.id}`, { method: 'DELETE', token: b.token }))
        .status,
    );
    for (const body of [{ role: 'admin' }, { household: ha }]) {
      const res = await api(`/api/collections/users/records/${b.id}`, {
        method: 'PATCH',
        token: b.token,
        body,
      });
      expect([400, 403, 404], JSON.stringify(body)).toContain(res.status);
    }
    const self = await api<{ role: string; household: string }>(
      `/api/collections/users/records/${b.id}`,
      { token: b.token },
    );
    expect(self.body).toMatchObject({ role: 'member', household: hb });
    expect(idsOf(await api('/api/collections/users/records'))).toEqual([]);

    const households = await api('/api/collections/households/records', { token: b.token });
    expect(idsOf(households)).toEqual([hb]);
    expect(
      (await api(`/api/collections/households/records/${ha}`, { token: b.token })).status,
    ).toBe(404);
    expect(
      (
        await api(`/api/collections/households/records/${hb}`, {
          method: 'PATCH',
          token: b.token,
          body: { name: 'Umbenannt' },
        })
      ).status,
    ).toBe(403);
    expect(
      (await api('/api/collections/households/records', { token: b.token, body: { name: 'X' } }))
        .status,
    ).toBe(403);
    expect(idsOf(await api('/api/collections/households/records'))).toEqual([]);
  });

  test('push_subscriptions: never visible or removable by others', async () => {
    const [a, b] = await Promise.all([createUser(), createUser()]);
    const sub = pushSubscription();
    const subscribed = await api('/api/sumlife/push/subscribe', { token: a.token, body: sub });
    if (subscribed.status === 503) {
      // server without VAPID keys (e.g. the CI container): store the subscription directly
      const direct = await api('/api/collections/push_subscriptions/records', {
        token: await superuserToken(),
        body: { owner: a.id, endpoint: sub.endpoint, keys: sub.keys, tz: sub.tz },
      });
      expect(direct.status, JSON.stringify(direct.body)).toBe(200);
    } else {
      expect(subscribed.status).toBe(204);
    }
    const own = await api('/api/collections/push_subscriptions/records', { token: a.token });
    const [id] = idsOf(own);
    expect(id).toBeTruthy();

    const base = '/api/collections/push_subscriptions/records';
    expect(idsOf(await api(`${base}?perPage=500`, { token: b.token }))).not.toContain(id);
    expect((await api(`${base}/${id}`, { token: b.token })).status).toBe(404);
    expect((await api(`${base}/${id}`, { method: 'DELETE', token: b.token })).status).toBe(404);
    expect(
      (await api(base, { token: b.token, body: { ...sub, owner: a.id } })).status,
    ).toBeGreaterThanOrEqual(400);
    // unsubscribing someone else's endpoint does nothing
    expect(
      (
        await api('/api/sumlife/push/unsubscribe', {
          token: b.token,
          body: { endpoint: sub.endpoint },
        })
      ).status,
    ).toBe(204);
    expect(idsOf(await api(base, { token: a.token }))).toEqual([id]);
    expect(idsOf(await api(base))).toEqual([]);
  });

  test('share_links: only the owner lists or revokes them; no direct creation', async () => {
    const [a, b] = await Promise.all([createUser(), createUser()]);
    const today = toLocalDate();
    const link = await api<{ id: string; token: string }>('/api/sumlife/share-links', {
      token: a.token,
      body: { from_date: today, to_date: today, days_valid: 7, tz: 'Europe/Berlin' },
    });
    expect(link.status).toBe(200);
    const base = '/api/collections/share_links/records';
    expect(idsOf(await api(`${base}?perPage=500`, { token: b.token }))).not.toContain(link.body.id);
    expect((await api(`${base}/${link.body.id}`, { token: b.token })).status).toBe(404);
    expect(
      (await api(`${base}/${link.body.id}`, { method: 'DELETE', token: b.token })).status,
    ).toBe(404);
    expect(
      (
        await api(base, {
          token: b.token,
          body: { owner: b.id, token: 'x'.repeat(32), from_date: today, to_date: today },
        })
      ).status,
    ).toBe(403);
    expect(idsOf(await api(base))).toEqual([]);
    // the public report still works for A's token
    expect((await api(`/api/sumlife/share/${link.body.token}`)).status).toBe(200);
  });

  test('invites: invisible to members and anonymous users, not directly creatable', async () => {
    const admin = await createUser({ role: 'admin' });
    await assignHousehold(admin);
    const member = await createUser();
    const invite = await api<{ code: string }>('/api/sumlife/invites', {
      method: 'POST',
      token: admin.token,
    });
    expect(invite.status).toBe(200);
    const base = '/api/collections/invites/records';
    const filter = `?filter=${encodeURIComponent(`code = "${invite.body.code}"`)}`;
    expect(idsOf(await api(base + filter, { token: admin.token }))).toHaveLength(1);
    expect(idsOf(await api(base + filter, { token: member.token }))).toEqual([]);
    expect(idsOf(await api(base + filter))).toEqual([]);
    // an admin of another household does not see this household's invites
    const otherAdmin = await createUser({ role: 'admin' });
    await assignHousehold(otherAdmin, 'Anderer Haushalt');
    expect(idsOf(await api(base + filter, { token: otherAdmin.token }))).toEqual([]);
    expect((await api(base, { token: member.token, body: { code: 'ABCDEFGHJK' } })).status).toBe(
      403,
    );
    expect((await api(base, { token: admin.token, body: { code: 'ABCDEFGHJK' } })).status).toBe(
      403,
    );
  });
});

/** Every custom route with a minimal request. Public ones are marked. */
const ROUTES: { method: string; path: string; body?: unknown; public?: boolean }[] = [
  { method: 'GET', path: '/api/sumlife/ping' },
  { method: 'GET', path: '/api/sumlife/foods/search?q=apfel' },
  { method: 'GET', path: '/api/sumlife/off/barcode/4000417025005' },
  { method: 'GET', path: '/api/sumlife/off/search?q=milch' },
  { method: 'POST', path: '/api/sumlife/ai/photo', body: {} },
  { method: 'POST', path: '/api/sumlife/ai/label', body: {} },
  { method: 'POST', path: '/api/sumlife/ai/text', body: { text: '2 Eier' } },
  { method: 'POST', path: '/api/sumlife/ai/chat', body: { messages: [] } },
  { method: 'POST', path: '/api/sumlife/invites', body: {} },
  { method: 'GET', path: '/api/sumlife/household' },
  { method: 'GET', path: '/api/sumlife/export?format=json' },
  { method: 'GET', path: '/api/sumlife/export?format=csv' },
  { method: 'POST', path: '/api/sumlife/account/delete', body: { password: 'x' } },
  { method: 'DELETE', path: '/api/sumlife/household/members/aaaaaaaaaaaaaaa' },
  { method: 'POST', path: '/api/sumlife/household/members/aaaaaaaaaaaaaaa/reset-password' },
  { method: 'GET', path: '/api/sumlife/push/config' },
  { method: 'POST', path: '/api/sumlife/push/subscribe', body: {} },
  { method: 'POST', path: '/api/sumlife/push/unsubscribe', body: { endpoint: 'https://x/y' } },
  { method: 'POST', path: '/api/sumlife/push/test', body: {} },
  { method: 'GET', path: '/api/sumlife/push/pushy' },
  { method: 'POST', path: '/api/sumlife/push/pushy', body: { enabled: false } },
  {
    method: 'POST',
    path: '/api/sumlife/share-links',
    body: { from_date: '2026-12-01', to_date: '2026-12-06', days_valid: 7 },
  },
  // answers for clients that still sync the removed recipes (ADR-0086)
  { method: 'GET', path: '/api/collections/recipes/records' },
  { method: 'POST', path: '/api/collections/recipes/records', body: { name: 'x' } },
  {
    method: 'PATCH',
    path: '/api/collections/recipes/records/aaaaaaaaaaaaaaa',
    body: { name: 'x' },
  },
  { method: 'POST', path: '/api/sumlife/admin/purge-deleted', body: {} },
  { method: 'POST', path: '/api/sumlife/admin/push/run', body: {} },
  // KI-Zugang (MCP, ADR-0087): the MCP endpoint takes access tokens only (anonymous → 401)
  { method: 'POST', path: '/api/sumlife/mcp', body: { jsonrpc: '2.0', id: 1, method: 'ping' } },
  { method: 'GET', path: '/api/sumlife/mcp-tokens' },
  { method: 'POST', path: '/api/sumlife/mcp-tokens', body: { name: 'x', scope: 'read' } },
  { method: 'DELETE', path: '/api/sumlife/mcp-tokens/aaaaaaaaaaaaaaa' },
  // GET/DELETE on the MCP endpoint only answer 405 (no stream, no sessions)
  { method: 'GET', path: '/api/sumlife/mcp', public: true },
  { method: 'DELETE', path: '/api/sumlife/mcp', public: true },
  // Mealie recipes (ADR-0088), read-only proxy
  { method: 'GET', path: '/api/sumlife/mealie/config' },
  { method: 'GET', path: '/api/sumlife/mealie/recipes?q=curry' },
  { method: 'GET', path: '/api/sumlife/mealie/recipes/unbekannt' },
  { method: 'GET', path: '/api/sumlife/mealie/images/aaaaaaaaaaaaaaa?size=min' },
  // public
  { method: 'POST', path: '/api/sumlife/register', body: {}, public: true },
  { method: 'GET', path: '/api/sumlife/share/unbekannt', public: true },
];

test.describe('security: custom routes', () => {
  test('every route except register and share rejects anonymous requests', async () => {
    // keep this list in sync with server/pb_hooks (checked below)
    for (const route of ROUTES) {
      const res = await api(route.path, { method: route.method, body: route.body });
      const label = `${route.method} ${route.path} → ${res.status}`;
      if (route.public) expect(res.status, label).not.toBe(401);
      else expect(res.status, label).toBe(401);
    }
    expect((await api('/api/health')).status).toBe(200);
  });

  test('the route list covers every route registered in pb_hooks', async () => {
    const { readFileSync, readdirSync } = await import('node:fs');
    const dir = new URL('../server/pb_hooks/', import.meta.url);
    const registered = new Set<string>();
    for (const file of readdirSync(dir).filter((f) => f.endsWith('.pb.js'))) {
      const source = readFileSync(new URL(file, dir), 'utf8');
      for (const m of source.matchAll(/routerAdd\(\s*'(\w+)',\s*'([^']+)'/g)) {
        registered.add(`${m[1]} ${m[2]!.replace(/\{[^}]+\}/g, '*')}`);
      }
    }
    const covered = new Set(
      ROUTES.map(
        (r) =>
          `${r.method} ${r.path
            .split('?')[0]!
            .replace(/\/(4000417025005|aaaaaaaaaaaaaaa|unbekannt)(?=\/|$)/, '/*')}`,
      ),
    );
    expect([...registered].filter((r) => !covered.has(r))).toEqual([]);
  });

  test('superuser routes reject normal users, even admins', async () => {
    const admin = await createUser({ role: 'admin' });
    for (const path of ['/api/sumlife/admin/purge-deleted', '/api/sumlife/admin/push/run']) {
      const res = await api(path, { token: admin.token, body: {} });
      expect([401, 403], path).toContain(res.status);
    }
  });

  test('routes never expose or change another user’s data', async () => {
    const a = await createOnboardedUser({ name: 'Routen Rosa' });
    const b = await createOnboardedUser({ name: 'Routen Rudi' });
    const marker = `Geheimsache${Date.now()}`;
    const food = await api<{ id: string }>('/api/collections/foods/records', {
      token: a.token,
      body: { ...(await sampleRecord('foods', a.id)), name_de: marker, search_text: marker },
    });
    expect(food.status).toBe(200);
    const entry = await api<{ id: string }>('/api/collections/log_entries/records', {
      token: a.token,
      body: { ...(await sampleRecord('log_entries', a.id)), name: marker },
    });
    expect(entry.status).toBe(200);

    // search: A finds the custom food, B does not
    const searchA = await api<{ id: string }[]>(
      `/api/sumlife/foods/search?q=${encodeURIComponent(marker)}`,
      { token: a.token },
    );
    expect(searchA.body.map((f) => f.id)).toContain(food.body.id);
    const searchB = await api<{ id: string }[]>(
      `/api/sumlife/foods/search?q=${encodeURIComponent(marker)}`,
      { token: b.token },
    );
    expect(searchB.status).toBe(200);
    expect(JSON.stringify(searchB.body)).not.toContain(marker);

    // export: B's JSON and CSV exports contain nothing of A
    const jsonB = await fetchRaw('/api/sumlife/export?format=json', b.token);
    expect(jsonB.status).toBe(200);
    expect(jsonB.text).not.toContain(marker);
    expect(jsonB.text).not.toContain(a.id);
    const csvB = await fetchRaw('/api/sumlife/export?format=csv', b.token);
    expect(csvB.status).toBe(200);
    expect(csvB.text).not.toContain(a.id);
    const jsonA = await fetchRaw('/api/sumlife/export?format=json', a.token);
    expect(jsonA.text).toContain(marker);

    // household: B sees only their own household, cannot manage A
    const household = await api('/api/sumlife/household', { token: b.token });
    expect(JSON.stringify(household.body)).not.toContain(a.id);
    const remove = await api(`/api/sumlife/household/members/${a.id}`, {
      method: 'DELETE',
      token: b.token,
    });
    expect([403, 404]).toContain(remove.status);
    const reset = await api(`/api/sumlife/household/members/${a.id}/reset-password`, {
      method: 'POST',
      token: b.token,
    });
    expect([403, 404]).toContain(reset.status);

    // account deletion only ever affects the caller, and needs the caller's password
    const del = await api('/api/sumlife/account/delete', {
      token: b.token,
      body: { password: a.password + 'x' },
    });
    expect(del.status).toBe(400);

    // A's data is still there
    expect(
      (await api(`/api/collections/log_entries/records/${entry.body.id}`, { token: a.token }))
        .status,
    ).toBe(200);
    const login = await api('/api/collections/users/auth-with-password', {
      body: { identity: a.email, password: a.password },
    });
    expect(login.status).toBe(200);
  });

  test('an admin of another household cannot manage members outside it', async () => {
    const adminA = await createUser({ role: 'admin' });
    await assignHousehold(adminA, 'Haus A');
    const adminB = await createUser({ role: 'admin' });
    await assignHousehold(adminB, 'Haus B');
    const memberA = await createUser();
    // put memberA into A's household
    const householdA = (
      await api<{ household: string }>(`/api/collections/users/records/${adminA.id}`, {
        token: adminA.token,
      })
    ).body.household;
    await api(`/api/collections/users/records/${memberA.id}`, {
      method: 'PATCH',
      token: await superuserToken(),
      body: { household: householdA },
    });

    const overview = await api('/api/sumlife/household', { token: adminB.token });
    expect(JSON.stringify(overview.body)).not.toContain(memberA.id);
    expect(
      (
        await api(`/api/sumlife/household/members/${memberA.id}`, {
          method: 'DELETE',
          token: adminB.token,
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await api(`/api/sumlife/household/members/${memberA.id}/reset-password`, {
          method: 'POST',
          token: adminB.token,
        })
      ).status,
    ).toBe(404);
    // memberA can still sign in with the original password
    const login = await api('/api/collections/users/auth-with-password', {
      body: { identity: memberA.email, password: memberA.password },
    });
    expect(login.status).toBe(200);
  });
});

async function fetchRaw(path: string, token: string): Promise<{ status: number; text: string }> {
  const res = await api<{ raw?: string }>(path, { token });
  return { status: res.status, text: res.body.raw ?? JSON.stringify(res.body) };
}
