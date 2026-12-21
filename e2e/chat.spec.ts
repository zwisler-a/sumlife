import { expect, test, type Page } from '@playwright/test';
import { toLocalDate } from '@sumlife/shared';
import {
  api,
  createOnboardedUser,
  signIn,
  waitForSyncReady,
  type ListResult,
  type TestUser,
} from './fixtures';
import { dayList, kcalNutrients, seedLogEntry, serverEntries } from './fixtures/logging';

// Chat assistant (ADR-0076) against the Gemini mock (GEMINI_MOCK=1): the mock picks a tool by
// keyword, the server runs it over the user's real data and the mock phrases the result.

async function openChat(page: Page, user: TestUser) {
  await signIn(page, user);
  await page.goto('/');
  await waitForSyncReady(page, user.id);
  await page.getByRole('link', { name: 'Assistent' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Assistent' })).toBeVisible();
}

async function ask(page: Page, text: string) {
  await page.getByLabel('Nachricht an den Assistenten').fill(text);
  await page.getByRole('button', { name: 'Senden' }).click();
}

function answers(page: Page) {
  return page.getByTestId('chat-assistant-message');
}

test('answers questions from the own data and keeps the chat across navigation', async ({
  page,
}) => {
  const user = await createOnboardedUser();
  await signIn(page, user);
  await page.goto('/');
  const today = await page.evaluate(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  });
  await seedLogEntry(user, {
    date: today,
    name: 'Haferflocken',
    nutrients: kcalNutrients(370, 13),
  });
  await openChat(page, user);

  await page.getByRole('button', { name: 'Wie habe ich mich diese Woche ernährt?' }).click();
  await expect(answers(page).last()).toContainText('an 1 von 7 Tagen');
  await expect(answers(page).last()).toContainText('370 kcal');

  await ask(page, 'Wie lief mein Training?');
  await expect(answers(page).last()).toContainText('0 Trainingseinheiten');

  // the conversation survives navigation within the session
  await page.getByRole('link', { name: 'Heute' }).first().click();
  await page.getByRole('link', { name: 'Assistent' }).click();
  await expect(page.getByTestId('chat-user-message')).toHaveCount(2);

  await page.getByRole('button', { name: 'Neuer Chat' }).click();
  await expect(page.getByTestId('chat-user-message')).toHaveCount(0);
});

test('logs proposed entries after confirmation', async ({ page }) => {
  const user = await createOnboardedUser();
  await openChat(page, user);

  await ask(page, 'Ich hatte um 8:15 zwei Eier und ein Brot');
  const card = page.getByTestId('chat-log-proposal');
  await expect(card).toContainText('08:15');
  await expect(card.getByLabel('Name von Eintrag 1')).toHaveValue('Ei, gekocht');
  expect(await serverEntries(user)).toHaveLength(0);

  await card.getByRole('button', { name: '2 Lebensmittel eintragen' }).click();
  await expect(card.getByRole('link', { name: 'Tag ansehen' })).toBeVisible();
  await card.getByRole('link', { name: 'Tag ansehen' }).click();
  await expect(dayList(page).getByTestId('day-group')).toHaveCount(1);
  await expect
    .poll(async () => (await serverEntries(user)).map((e) => e.input_method))
    .toEqual(['text', 'text']);
});

test('proposes no recipes any more (ADR-0086)', async ({ page }) => {
  const user = await createOnboardedUser();
  await openChat(page, user);
  await expect(page.getByRole('button', { name: /Rezept/ })).toHaveCount(0);

  await ask(page, 'Ich will heute Abend kochen, hast du ein Rezept?');
  await expect(answers(page).last()).not.toBeEmpty();
  await expect(page.getByTestId('chat-recipe-proposal')).toHaveCount(0);
  await expect(page.getByTestId('chat-portion-proposal')).toHaveCount(0);
});

test('shows a retry when the assistant is unavailable', async ({ page }) => {
  const user = await createOnboardedUser();
  await page.route('**/api/sumlife/ai/chat', (r) =>
    r.continue({ headers: { ...r.request().headers(), 'x-sumlife-mock-scenario': 'unavailable' } }),
  );
  await openChat(page, user);
  await ask(page, 'Hallo');
  await expect(page.getByRole('button', { name: 'Erneut senden' })).toBeVisible();
  await page.unroute('**/api/sumlife/ai/chat');
  await page.getByRole('button', { name: 'Erneut senden' }).click();
  await expect(answers(page).last()).toContainText('noch nichts eingetragen');
});

test('enters a weight and deletes an entry after confirmation', async ({ page }) => {
  const user = await createOnboardedUser();
  await signIn(page, user);
  await page.goto('/');
  const today = await page.evaluate(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  });
  await seedLogEntry(user, { date: today, name: 'Kuchen', nutrients: kcalNutrients(400) });
  await openChat(page, user);

  await ask(page, 'Ich wiege heute 81,4 kg');
  const weight = page.getByTestId('chat-weight-proposal');
  await expect(weight).toContainText('81,4 kg');
  await weight.getByRole('button', { name: 'Eintragen' }).click();
  await expect(weight).toContainText('Gewicht gespeichert.');

  await ask(page, 'Lösch bitte den Kuchen von heute');
  const del = page.getByTestId('chat-delete-proposal');
  await expect(del).toContainText('Kuchen');
  await del.getByRole('button', { name: 'Löschen' }).click();
  await expect(del).toContainText('1 Eintrag gelöscht.');
  await expect
    .poll(async () => (await serverEntries(user)).map((e) => [e.name, e.deleted]))
    .toEqual([['Kuchen', true]]);

  await weight.getByRole('link', { name: 'Gewicht ansehen' }).click();
  await expect(page.getByText('81,4 kg').first()).toBeVisible();
});

test('changes goal and daily targets after confirmation', async ({ page }) => {
  const user = await createOnboardedUser();
  const targets = async () =>
    (
      await api<ListResult<{ valid_from: string; kcal: number; protein_g: number }>>(
        '/api/collections/targets/records?sort=modified_at&perPage=50',
        { token: user.token },
      )
    ).body.items;
  const goal = async () =>
    (
      await api<ListResult<{ goal: string; pace_kg_week: number }>>(
        '/api/collections/profiles/records',
        { token: user.token },
      )
    ).body.items.map((p) => [p.goal, p.pace_kg_week]);
  await openChat(page, user);

  await ask(page, 'Stell mein Ziel auf abnehmen, 1800 kcal und 140 g Eiweiß');
  const card = page.getByTestId('chat-targets-proposal');
  await expect(card).toContainText('Ziel: Gewicht halten → Abnehmen');
  await expect(card).toContainText('Kalorien: 2.000 kcal → 1.800 kcal');
  await expect(card).toContainText('Eiweiß: 120 g → 140 g');
  expect(await targets()).toHaveLength(1);

  await card.getByRole('button', { name: 'Übernehmen' }).click();
  await expect(card).toContainText('Ziele gespeichert.');
  await expect.poll(async () => (await targets()).length).toBe(2);
  expect((await targets())[1]).toMatchObject({
    valid_from: toLocalDate(),
    kcal: 1800,
    protein_g: 140,
  });
  await expect.poll(goal).toEqual([['lose', 0.5]]);

  await card.getByRole('link', { name: 'Ziele ansehen' }).click();
  await expect(page.getByLabel('Kalorien pro Tag')).toHaveValue('1800');
});
