// KI-Zugang (MCP, ADR-0087): create an access token in Einstellungen, talk to the MCP endpoint
// like an agent does (plain JSON-RPC over HTTP from the test), and see the written entry on
// Heute through the normal sync (realtime + pull into the local database).
import { expect, test } from '@playwright/test';
import { logEntrySchema, toLocalDateInZone } from '@sumlife/shared';
import {
  api,
  appUrl,
  createOnboardedUser,
  externalBaseUrl,
  pocketbaseUrl,
  signIn,
  waitForSyncReady,
  type ListResult,
} from './fixtures';
import { dayList, expandGroups } from './fixtures/logging';

type Rpc = { status: number; body: Record<string, any> | null }; // eslint-disable-line @typescript-eslint/no-explicit-any

const MCP_URL = `${pocketbaseUrl}/api/sumlife/mcp`;
let nextId = 1;

async function mcp(
  token: string,
  method: string,
  params?: unknown,
  headers: Record<string, string> = {},
): Promise<Rpc> {
  const notification = method.startsWith('notifications/');
  const res = await fetch(MCP_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      Authorization: `Bearer ${token}`,
      ...headers,
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      ...(notification ? {} : { id: nextId++ }),
      method,
      ...(params === undefined ? {} : { params }),
    }),
  });
  const text = await res.text();
  return { status: res.status, body: text ? (JSON.parse(text) as Rpc['body']) : null };
}

test.describe('KI-Zugang (MCP)', () => {
  test('token from the UI, agent writes an entry, it appears on Heute', async ({ page }) => {
    const user = await createOnboardedUser({ name: 'Agentin Alma' });
    const today = toLocalDateInZone(Date.now(), 'Europe/Berlin');
    await signIn(page, user);
    await page.goto('/einstellungen');
    await waitForSyncReady(page, user.id);
    await page.getByRole('link', { name: /KI-Zugang \(MCP\)/ }).click();
    await expect(page.getByRole('heading', { name: 'KI-Zugang (MCP)' })).toBeVisible();
    await expect(page.getByTestId('mcp-endpoint')).toHaveText(`${appUrl}/api/sumlife/mcp`);

    await page.getByLabel('Name').fill('Hermes Agent');
    await page.getByRole('radio', { name: /Lesen und schreiben/ }).check();
    await page.getByRole('button', { name: 'Token erstellen' }).click();
    const token = (await page.getByTestId('mcp-new-token').textContent())!.trim();
    expect(token).toMatch(/^sl_pat_[A-Za-z0-9]{48}$/);
    const list = page.getByTestId('mcp-tokens');
    await expect(list.getByRole('listitem')).toHaveCount(1);
    await expect(list).toContainText('Hermes Agent');
    await expect(list).toContainText('noch nie benutzt');

    // the agent's handshake
    const init = await mcp(token, 'initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'e2e', version: '1' },
    });
    expect(init.status).toBe(200);
    expect(init.body!.result).toMatchObject({
      protocolVersion: '2025-06-18',
      capabilities: { tools: {} },
      serverInfo: { name: 'sumlife' },
    });
    expect((await mcp(token, 'notifications/initialized')).status).toBe(202);
    const tools = await mcp(token, 'tools/list');
    const names = (tools.body!.result.tools as { name: string }[]).map((t) => t.name);
    expect(names).toEqual(expect.arrayContaining(['get_day', 'search_foods', 'log_entries']));
    // Sumlife's own recipe tools are gone (ADR-0086); recipes come from Mealie (ADR-0088)
    for (const old of ['list_recipes', 'propose_recipe', 'propose_recipe_portion']) {
      expect(names).not.toContain(old);
    }
    // listed because the e2e server has a mock Mealie (a container under test has none)
    if (!externalBaseUrl) {
      expect(names).toEqual(expect.arrayContaining(['search_recipes', 'get_recipe', 'log_recipe']));
    }

    // Heute is open while the agent writes: the entry arrives through sync
    await page.goto('/');
    await waitForSyncReady(page, user.id);
    const search = await mcp(token, 'tools/call', {
      name: 'search_foods',
      arguments: { query: 'Apfel', limit: 3 },
    });
    const apfel = (
      search.body!.result.structuredContent.foods as { id: string; name: string }[]
    )[0]!;
    const cursor = new Date(Date.now() - 1000).toISOString().replace('T', ' ');
    const logged = await mcp(token, 'tools/call', {
      name: 'log_entries',
      arguments: {
        time: '08:15',
        items: [
          { food_id: apfel.id, quantity: 150, unit: 'g' },
          {
            name: 'MCP-Haferbrei',
            grams: 300,
            nutrients_per_100: { kcal: 120, protein_g: 4, carbs_g: 20, fat_g: 2 },
          },
        ],
      },
    });
    expect(logged.body!.result.isError).toBeUndefined();
    const written = logged.body!.result.structuredContent as {
      date: string;
      entries: { id: string; name: string }[];
    };
    expect(written.date).toBe(today);
    expect(written.entries.map((e) => e.name)).toEqual([apfel.name, 'MCP-Haferbrei']);

    // the sync pull of the web client (PocketBaseRemote.list) returns the records
    const pull = await api<ListResult<Record<string, unknown>>>(
      `/api/collections/log_entries/records?filter=${encodeURIComponent(
        `updated >= "${cursor}"`,
      )}&sort=updated,id&perPage=200&skipTotal=1`,
      { token: user.token },
    );
    expect(pull.status).toBe(200);
    const pulled = pull.body.items.filter((r) => written.entries.some((e) => e.id === r.id));
    expect(pulled).toHaveLength(2);
    for (const record of pulled) {
      expect(logEntrySchema.parse(record)).toMatchObject({ owner: user.id, deleted: false });
    }

    // …and the app shows them without a reload (grouped like a text entry, ADR-0075)
    await expandGroups(page);
    await expect(dayList(page)).toContainText('MCP-Haferbrei');
    await expect(dayList(page)).toContainText(apfel.name);
    const local = await page.evaluate(
      (id) =>
        (window.__sumlife!.repo('log_entries') as { get(id: string): Promise<unknown> }).get(id),
      written.entries[1]!.id,
    );
    expect(local).toMatchObject({ name: 'MCP-Haferbrei', grams: 300 });

    // deleting through the agent removes it on the device as well
    const del = await mcp(token, 'tools/call', {
      name: 'delete_entries',
      arguments: { entry_ids: [written.entries[1]!.id] },
    });
    expect(del.body!.result.structuredContent.deleted).toHaveLength(1);
    await expect(dayList(page)).not.toContainText('MCP-Haferbrei');

    // revoking in the UI locks the agent out
    await page.goto('/einstellungen/ki-zugang');
    await expect(page.getByTestId('mcp-tokens')).toContainText('zuletzt benutzt');
    await page.getByRole('button', { name: 'Widerrufen' }).click();
    await page
      .getByRole('dialog', { name: 'Token widerrufen?' })
      .getByRole('button', { name: 'Widerrufen' })
      .click();
    await expect(page.getByText('Noch keine Tokens erstellt.')).toBeVisible();
    expect((await mcp(token, 'ping')).status).toBe(401);
  });

  test('only access tokens work, read-only tokens cannot write, foreign origins are refused', async () => {
    const user = await createOnboardedUser();
    const created = await api<{ token: string }>('/api/sumlife/mcp-tokens', {
      token: user.token,
      body: { name: 'Lesen', scope: 'read', tz: 'Europe/Berlin' },
    });
    expect(created.status).toBe(200);
    const token = created.body.token;

    // PocketBase session tokens are no MCP credentials
    expect((await mcp(user.token, 'ping')).status).toBe(401);
    expect((await mcp('sl_pat_nope', 'ping')).status).toBe(401);
    // the collection is not reachable through the records API
    expect((await api('/api/collections/api_tokens/records', { token: user.token })).status).toBe(
      403,
    );
    const listed = await api<{ tokens: Record<string, unknown>[] }>('/api/sumlife/mcp-tokens', {
      token: user.token,
    });
    expect(JSON.stringify(listed.body)).not.toContain(token);
    expect(listed.body.tokens[0]).not.toHaveProperty('token_hash');

    expect((await mcp(token, 'ping', undefined, { Origin: 'https://evil.example' })).status).toBe(
      403,
    );
    const tools = await mcp(token, 'tools/list');
    expect((tools.body!.result.tools as { name: string }[]).map((t) => t.name)).not.toContain(
      'log_weight',
    );
    const write = await mcp(token, 'tools/call', {
      name: 'log_weight',
      arguments: { weight_kg: 80 },
    });
    expect(write.body!.result).toMatchObject({ isError: true });
    const weights = await api<ListResult>('/api/collections/weight_entries/records', {
      token: user.token,
    });
    expect(weights.body.items).toHaveLength(0);

    const res = await fetch(MCP_URL);
    expect(res.status).toBe(405);
  });

  test('set_targets writes a new target version and the profile through PocketBase', async () => {
    const user = await createOnboardedUser();
    const created = await api<{ token: string }>('/api/sumlife/mcp-tokens', {
      token: user.token,
      body: { name: 'Agent', scope: 'write', tz: 'Europe/Berlin' },
    });
    const call = await mcp(created.body.token, 'tools/call', {
      name: 'set_targets',
      arguments: { goal: 'lose', kcal: 1800, protein_g: 140 },
    });
    expect(call.body!.result.isError).toBeFalsy();
    expect(call.body!.result.structuredContent).toMatchObject({
      status: 'gespeichert',
      changed: { goal: 'lose', pace_kg_week: 0.5, kcal: 1800, protein_g: 140 },
    });
    const targets = await api<ListResult<{ valid_from: string; kcal: number; protein_g: number }>>(
      '/api/collections/targets/records?sort=modified_at',
      { token: user.token },
    );
    expect(targets.body.items).toHaveLength(2);
    expect(targets.body.items[1]).toMatchObject({
      valid_from: toLocalDateInZone(Date.now(), 'Europe/Berlin'),
      kcal: 1800,
      protein_g: 140,
      carbs_g: 230,
    });
    const profiles = await api<ListResult<{ goal: string; pace_kg_week: number }>>(
      '/api/collections/profiles/records',
      { token: user.token },
    );
    expect(profiles.body.items).toMatchObject([{ goal: 'lose', pace_kg_week: 0.5, sex: 'female' }]);
  });
});
