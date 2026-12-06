// T16 (LOG-12): voice logging via the Web Speech API (de-DE) feeding the text flow (LOG-10).
// Headless browsers have no usable speech service, so the API is replaced by a scripted fake;
// without it the microphone is hidden and the plain text input is the fallback.
import { expect, test, type Page } from '@playwright/test';
import {
  createOnboardedUser,
  seedFoods,
  signIn,
  waitForSyncReady,
  type TestUser,
} from './fixtures';
import { serverEntries } from './fixtures/logging';

test.beforeAll(async () => {
  await seedFoods();
});

async function openTextTab(page: Page, user: TestUser) {
  await signIn(page, user);
  await page.goto('/');
  await waitForSyncReady(page, user.id);
  await page
    .getByTestId('day-entries')
    .getByRole('button', { name: 'Eintragen', exact: true })
    .click();
  const sheet = page.getByRole('dialog', { name: 'Hinzufügen' });
  await sheet.getByRole('tab', { name: 'Text' }).click();
  return sheet;
}

/**
 * Fake `webkitSpeechRecognition` (plain JS, injected before page scripts): emits an interim and a
 * final German transcript, then ends. Records the requested language in `window.__speechLang`.
 */
const FAKE_SPEECH = `
(() => {
  function FakeSpeechRecognition() {
    this.lang = '';
    this.continuous = false;
    this.interimResults = false;
    this.maxAlternatives = 1;
    this.onresult = null;
    this.onerror = null;
    this.onend = null;
  }
  function result(text, isFinal) {
    const r = Object.assign([{ transcript: text, confidence: 0.9 }], { isFinal: isFinal });
    return { resultIndex: 0, results: [r] };
  }
  FakeSpeechRecognition.prototype.start = function () {
    const self = this;
    window.__speechLang = this.lang;
    setTimeout(() => self.onresult && self.onresult(result('2 Eier', false)), 50);
    setTimeout(() => {
      if (self.onresult) self.onresult(result('2 Eier und eine Scheibe Roggenbrot', true));
      if (self.onend) self.onend();
    }, 300);
  };
  FakeSpeechRecognition.prototype.stop = function () {
    if (this.onend) this.onend();
  };
  FakeSpeechRecognition.prototype.abort = FakeSpeechRecognition.prototype.stop;
  // newer Chromium also exposes the unprefixed name
  for (const name of ['SpeechRecognition', 'webkitSpeechRecognition']) {
    Object.defineProperty(window, name, { value: FakeSpeechRecognition, configurable: true });
  }
})();
`;

test.describe('Spracheingabe (LOG-12)', () => {
  test('without speech recognition the microphone is hidden and text still works', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      // like Firefox: no Web Speech API at all
      for (const name of ['SpeechRecognition', 'webkitSpeechRecognition']) {
        Object.defineProperty(window, name, { value: undefined, configurable: true });
      }
    });
    const user = await createOnboardedUser();
    const sheet = await openTextTab(page, user);
    await expect(sheet.getByLabel('Was hast du gegessen?')).toBeVisible();
    await expect(sheet.getByRole('button', { name: 'Spracheingabe starten' })).toHaveCount(0);

    await sheet.getByLabel('Was hast du gegessen?').fill('2 Eier und eine Scheibe Roggenbrot');
    await sheet.getByRole('button', { name: 'Analysieren' }).click();
    await expect(sheet.getByTestId('ai-review')).toBeVisible({ timeout: 20_000 });
    await sheet.getByRole('button', { name: '2 Lebensmittel eintragen' }).click();
    await expect(sheet).toBeHidden();
    await expect
      .poll(async () => (await serverEntries(user)).map((e) => e.input_method))
      .toEqual(['text', 'text']);
  });

  test('dictated text is analysed and logged with input method "voice"', async ({ page }) => {
    await page.addInitScript({ content: FAKE_SPEECH }); // scripted Web Speech API
    const user = await createOnboardedUser();
    const sheet = await openTextTab(page, user);
    await sheet.getByRole('button', { name: 'Spracheingabe starten' }).click();
    await expect(sheet.getByLabel('Was hast du gegessen?')).toHaveValue(
      '2 Eier und eine Scheibe Roggenbrot',
    );
    expect(
      await page.evaluate(() => (window as unknown as { __speechLang: string }).__speechLang),
    ).toBe('de-DE');
    await expect(sheet.getByRole('button', { name: 'Spracheingabe starten' })).toBeVisible();

    await sheet.getByRole('button', { name: 'Analysieren' }).click();
    await expect(sheet.getByTestId('ai-review')).toBeVisible({ timeout: 20_000 });
    await expect(sheet.getByLabel('Name von Eintrag 1')).toHaveValue('Ei, gekocht');
    await sheet.getByRole('button', { name: '2 Lebensmittel eintragen' }).click();
    await expect(sheet).toBeHidden();
    await expect
      .poll(async () => (await serverEntries(user)).map((e) => [e.name, e.input_method]).sort())
      .toEqual([
        ['Ei, gekocht', 'voice'],
        ['Roggenbrot', 'voice'],
      ]);
  });
});
