import { expect, test } from '@playwright/test';
import { ALL_COLLECTIONS, SYNCED_COLLECTIONS, emptyNutrients } from '@sumlife/shared';
import {
  api,
  createUser,
  newId,
  seedFoods,
  superuserToken,
  type ListResult,
  type TestUser,
} from './fixtures';

type CollectionInfo = {
  name: string;
  listRule: string | null;
  viewRule: string | null;
  createRule: string | null;
  updateRule: string | null;
  deleteRule: string | null;
  fields: { name: string; type: string }[];
};

function logEntry(owner: string, overrides: Record<string, unknown> = {}) {
  return {
    id: newId(),
    owner,
    modified_at: Date.now(),
    deleted: false,
    date: '2026-12-06',
    meal: 'breakfast',
    logged_at: Date.now(),
    name: 'Apfel',
    quantity: 150,
    unit: 'g',
    grams: 150,
    nutrients: { ...emptyNutrients(), kcal: 78 },
    input_method: 'search',
    ...overrides,
  };
}

test.describe('collections and access rules', () => {
  let a: TestUser;
  let b: TestUser;

  test.beforeAll(async () => {
    [a, b] = await Promise.all([createUser({ name: 'Anna' }), createUser({ name: 'Ben' })]);
  });

  test('every collection from the architecture exists with sync fields', async () => {
    const res = await api<ListResult<CollectionInfo>>('/api/collections?perPage=200', {
      token: await superuserToken(),
    });
    expect(res.status).toBe(200);
    const byName = new Map(res.body.items.map((c) => [c.name, c]));
    for (const name of ALL_COLLECTIONS) expect(byName.has(name), name).toBe(true);

    for (const name of SYNCED_COLLECTIONS) {
      const c = byName.get(name)!;
      const fields = c.fields.map((f) => f.name);
      expect(fields, name).toEqual(
        expect.arrayContaining(['id', 'owner', 'modified_at', 'deleted', 'created', 'updated']),
      );
      expect(c.listRule, name).toContain('owner = @request.auth.id');
      expect(c.updateRule, name).toContain('owner = @request.auth.id');
      expect(c.deleteRule, name).toContain('owner = @request.auth.id');
      expect(c.createRule, name).toContain('@request.body.owner = @request.auth.id');
    }
    const users = byName.get('users')!;
    expect(users.createRule).toBeNull(); // self-registration disabled
    expect(users.fields.map((f) => f.name)).toEqual(
      expect.arrayContaining(['name', 'role', 'household']),
    );
    expect(byName.get('invites')!.createRule).toBeNull();
  });

  test("user B cannot list, view, update or delete user A's log_entries", async () => {
    const entry = logEntry(a.id);
    const created = await api('/api/collections/log_entries/records', {
      token: a.token,
      body: entry,
    });
    expect(created.status).toBe(200);
    expect(created.body.id).toBe(entry.id); // client-generated ids are kept

    const listA = await api<ListResult>('/api/collections/log_entries/records', { token: a.token });
    expect(listA.body.items.map((i) => i.id)).toContain(entry.id);

    const listB = await api<ListResult>('/api/collections/log_entries/records', { token: b.token });
    expect(listB.status).toBe(200);
    expect(listB.body.items).toHaveLength(0);

    const filtered = await api<ListResult>(
      `/api/collections/log_entries/records?filter=${encodeURIComponent(`owner = "${a.id}"`)}`,
      { token: b.token },
    );
    expect(filtered.body.items).toHaveLength(0);

    const viewB = await api(`/api/collections/log_entries/records/${entry.id}`, { token: b.token });
    expect(viewB.status).toBe(404);
    const updateB = await api(`/api/collections/log_entries/records/${entry.id}`, {
      method: 'PATCH',
      token: b.token,
      body: { name: 'gehackt' },
    });
    expect(updateB.status).toBe(404);
    const deleteB = await api(`/api/collections/log_entries/records/${entry.id}`, {
      method: 'DELETE',
      token: b.token,
    });
    expect(deleteB.status).toBe(404);

    const anon = await api<ListResult>('/api/collections/log_entries/records');
    expect(anon.body.items ?? []).toHaveLength(0);
  });

  test('records cannot be created for or moved to another owner', async () => {
    const forA = await api('/api/collections/log_entries/records', {
      token: b.token,
      body: logEntry(a.id),
    });
    expect(forA.status).toBe(400);

    const own = logEntry(b.id);
    expect(
      (await api('/api/collections/log_entries/records', { token: b.token, body: own })).status,
    ).toBe(200);
    const move = await api(`/api/collections/log_entries/records/${own.id}`, {
      method: 'PATCH',
      token: b.token,
      body: { owner: a.id, modified_at: Date.now() + 1 },
    });
    expect(move.status).toBe(404);
  });

  test('isolation holds for every synced collection', async () => {
    for (const name of SYNCED_COLLECTIONS) {
      const res = await api<ListResult>(`/api/collections/${name}/records`, { token: b.token });
      expect(res.status, name).toBe(200);
      for (const item of res.body.items) expect(item.owner, name).not.toBe(a.id);
    }
    for (const name of ['push_subscriptions', 'share_links', 'invites']) {
      const res = await api<ListResult>(`/api/collections/${name}/records`, { token: a.token });
      expect(res.status, name).toBe(200);
      expect(res.body.items, name).toHaveLength(0);
    }
  });

  test('users see only themselves and cannot change their role', async () => {
    const users = await api<ListResult>('/api/collections/users/records', { token: a.token });
    expect(users.body.items.map((u) => u.id)).toEqual([a.id]);
    const promote = await api(`/api/collections/users/records/${a.id}`, {
      method: 'PATCH',
      token: a.token,
      body: { role: 'admin' },
    });
    expect(promote.status).toBe(404);
    const rename = await api(`/api/collections/users/records/${a.id}`, {
      method: 'PATCH',
      token: a.token,
      body: { name: 'Anna B.' },
    });
    expect(rename.status).toBe(200);
    const register = await api('/api/collections/users/records', {
      body: { email: 'self@sumlife.invalid', password: 'x12345678', passwordConfirm: 'x12345678' },
    });
    expect(register.status).toBe(403);
  });

  test('catalog foods are readable by all users, custom foods only by their owner', async () => {
    const foods = await seedFoods();
    expect(Object.keys(foods)).toHaveLength(20);
    const apfel = foods['e2e-apfel']!;
    expect(
      (await api(`/api/collections/foods/records/${apfel.id}`, { token: b.token })).status,
    ).toBe(200);
    expect((await api(`/api/collections/foods/records/${apfel.id}`)).status).toBe(404);

    const changeCatalog = await api(`/api/collections/foods/records/${apfel.id}`, {
      method: 'PATCH',
      token: a.token,
      body: { name_de: 'Birne' },
    });
    expect(changeCatalog.status).toBe(404);

    const custom = {
      id: newId(),
      owner: a.id,
      modified_at: Date.now(),
      deleted: false,
      source: 'user',
      name_de: 'Omas Kuchen',
      base_unit: 'g',
      nutrients_per_100: { ...emptyNutrients(), kcal: 350 },
    };
    expect(
      (await api('/api/collections/foods/records', { token: a.token, body: custom })).status,
    ).toBe(200);
    expect(
      (await api(`/api/collections/foods/records/${custom.id}`, { token: b.token })).status,
    ).toBe(404);
    const catalogForA = await api('/api/collections/foods/records', {
      token: a.token,
      body: { ...custom, id: newId(), owner: '' },
    });
    expect(catalogForA.status).toBe(400);
  });
});

test.describe('server hooks', () => {
  test('last-write-wins rejects stale updates with 409', async () => {
    const user = await createUser();
    const entry = logEntry(user.id, { modified_at: 2_000 });
    await api('/api/collections/log_entries/records', { token: user.token, body: entry });
    const url = `/api/collections/log_entries/records/${entry.id}`;

    const newer = await api(url, {
      method: 'PATCH',
      token: user.token,
      body: { name: 'Birne', modified_at: 3_000 },
    });
    expect(newer.status).toBe(200);
    expect(newer.body.name).toBe('Birne');

    const stale = await api(url, {
      method: 'PATCH',
      token: user.token,
      body: { name: 'Kiwi', modified_at: 2_500 },
    });
    expect(stale.status).toBe(409);
    const current = await api(url, { token: user.token });
    expect(current.body).toMatchObject({ name: 'Birne', modified_at: 3_000 });

    const same = await api(url, {
      method: 'PATCH',
      token: user.token,
      body: { name: 'Birne', modified_at: 3_000 },
    });
    expect(same.status).toBe(200);

    const softDelete = await api(url, {
      method: 'PATCH',
      token: user.token,
      body: { deleted: true, modified_at: 4_000 },
    });
    expect(softDelete.status).toBe(200);
    expect(softDelete.body.deleted).toBe(true);
  });

  test('purge removes only soft-deleted records past the cutoff', async () => {
    const user = await createUser();
    const kept = logEntry(user.id);
    const removed = logEntry(user.id, { deleted: true });
    for (const r of [kept, removed]) {
      await api('/api/collections/log_entries/records', { token: user.token, body: r });
    }
    const token = await superuserToken();
    // default cutoff (30 days): fresh soft-deletes stay
    const keepAll = await api<{ removed: Record<string, number> }>(
      '/api/sumlife/admin/purge-deleted',
      { method: 'POST', token },
    );
    expect(keepAll.status).toBe(200);
    expect(
      (await api(`/api/collections/log_entries/records/${removed.id}`, { token })).status,
    ).toBe(200);

    await new Promise((r) => setTimeout(r, 20));
    const purge = await api('/api/sumlife/admin/purge-deleted?older_than_days=0', {
      method: 'POST',
      token,
    });
    expect(purge.status).toBe(200);
    expect(
      (await api(`/api/collections/log_entries/records/${removed.id}`, { token })).status,
    ).toBe(404);
    expect((await api(`/api/collections/log_entries/records/${kept.id}`, { token })).status).toBe(
      200,
    );

    const asUser = await api('/api/sumlife/admin/purge-deleted', {
      method: 'POST',
      token: user.token,
    });
    expect(asUser.status).toBe(403);
  });

  test('ping route requires auth and reports Gemini mock mode', async () => {
    expect((await api('/api/sumlife/ping')).status).toBe(401);
    const user = await createUser();
    const res = await api('/api/sumlife/ping', { token: user.token });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ ok: true, user: user.id, gemini_mock: true });
  });

  test('health endpoint responds', async () => {
    const res = await api<{ code: number }>('/api/health');
    expect(res.status).toBe(200);
  });
});
