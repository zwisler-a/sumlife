import { expect, test } from '@playwright/test';
import { SYNCED_COLLECTIONS, emptyNutrients } from '@sumlife/shared';
import { api, createUser, newId, superuserToken, type ListResult, type TestUser } from './fixtures';

// ADR-0086: recipes were removed. The server has no `recipes` collection any more, but a PWA that
// has not updated yet still syncs it; its sync calls must not fail.

test.describe('removed recipes: old clients', () => {
  let user: TestUser;

  test.beforeAll(async () => {
    user = await createUser({ name: 'Alt' });
  });

  test('the recipes collection and the entries’ recipe link are gone', async () => {
    const token = await superuserToken();
    expect((await api('/api/collections/recipes', { token })).status).toBe(404);
    const entries = await api<{ fields: { name: string }[] }>('/api/collections/log_entries', {
      token,
    });
    expect(entries.status).toBe(200);
    expect(entries.body.fields.map((f) => f.name)).not.toContain('recipe');
    expect(SYNCED_COLLECTIONS as readonly string[]).not.toContain('recipes');
  });

  test('an old client pulls an empty recipes list', async () => {
    const res = await api<ListResult>(
      `/api/collections/recipes/records?page=1&perPage=200&skipTotal=1&sort=updated,id&filter=${encodeURIComponent('updated >= "2026-01-01"')}`,
      { token: user.token },
    );
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ page: 1, perPage: 200, items: [] });
    // still needs a signed-in user
    expect((await api('/api/collections/recipes/records')).status).toBe(401);
  });

  test('an old client’s recipe push is accepted and discarded', async () => {
    const id = newId();
    const created = await api<Record<string, unknown>>('/api/collections/recipes/records', {
      token: user.token,
      body: { id, owner: user.id, modified_at: 5, deleted: false, name: 'Curry' },
    });
    expect(created.status).toBe(200);
    expect(created.body).toMatchObject({ id, owner: user.id, modified_at: 5, name: 'Curry' });
    expect(typeof created.body.updated).toBe('string');

    const updated = await api<Record<string, unknown>>(`/api/collections/recipes/records/${id}`, {
      method: 'PATCH',
      token: user.token,
      body: { modified_at: 6, name: 'Curry 2' },
    });
    expect(updated.status).toBe(200);
    expect(updated.body).toMatchObject({ id, owner: user.id, modified_at: 6 });

    // nothing was stored
    const list = await api<ListResult>('/api/collections/recipes/records', { token: user.token });
    expect(list.body.items).toEqual([]);
  });

  test('an entry pushed by an old client with a recipe link is saved without it', async () => {
    const id = newId();
    const res = await api<Record<string, unknown>>('/api/collections/log_entries/records', {
      token: user.token,
      body: {
        id,
        owner: user.id,
        modified_at: Date.now(),
        deleted: false,
        date: '2026-12-06',
        logged_at: Date.now(),
        food: '',
        recipe: 'abcdefghijklmno',
        name: 'Linsen-Curry',
        quantity: 1,
        unit: 'serving',
        grams: 300,
        nutrients: { ...emptyNutrients(), kcal: 420 },
        input_method: 'recipe',
      },
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ id, name: 'Linsen-Curry', input_method: 'recipe' });
    expect(res.body).not.toHaveProperty('recipe');
  });
});
