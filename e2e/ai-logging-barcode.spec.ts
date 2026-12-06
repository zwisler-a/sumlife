import { expect, test, type Page } from '@playwright/test';
import { createOnboardedUser, seedFoods, signIn, waitForSyncReady } from './fixtures';
import { fakeCameraArgs } from './fixtures/barcode';

// T11: unknown barcode → "Etikett fotografieren" → label photo (Gemini mocked) → custom food
// form prefilled with the label values and the barcode → quantity screen.
test.use({ permissions: ['camera'], launchOptions: { args: fakeCameraArgs() } });

test.beforeAll(async () => {
  await seedFoods();
});

async function makePng(page: Page, width: number, height: number): Promise<Buffer> {
  const base64 = await page.evaluate(
    ({ width, height }) => {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(0, 0, width, height);
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(width / 4, height / 4, width / 2, height / 2);
      return canvas.toDataURL('image/png').split(',')[1]!;
    },
    { width, height },
  );
  return Buffer.from(base64, 'base64');
}

test.describe('AI logging: unknown barcode', () => {
  test('"Etikett fotografieren" reads the label into the form with the barcode', async ({
    page,
  }) => {
    const user = await createOnboardedUser();
    await signIn(page, user);
    await page.goto('/');
    await waitForSyncReady(page, user.id);
    await page.route('**/api/sumlife/ai/label', (r) =>
      r.continue({
        headers: {
          ...r.request().headers(),
          'x-sumlife-mock-fixture': 'label-vollmilchschokolade',
        },
      }),
    );
    await page
      .getByRole('navigation', { name: 'Hauptnavigation' })
      .getByRole('button', { name: 'Hinzufügen' })
      .click();
    const s = page.getByRole('dialog', { name: 'Hinzufügen' });
    await s.getByRole('tab', { name: 'Barcode' }).click();
    const manual = s.getByLabel('EAN / Barcode-Nummer');
    await manual.fill('036000291452');
    await manual.press('Enter');
    await expect(s.getByText('Produkt nicht gefunden')).toBeVisible();
    await s.getByRole('button', { name: 'Etikett fotografieren' }).click();
    await s.getByLabel('Nährwert-Etikett fotografieren oder auswählen').setInputFiles({
      name: 'etikett.png',
      mimeType: 'image/png',
      buffer: await makePng(page, 900, 600),
    });

    await expect(s.getByLabel('Barcode (optional)')).toHaveValue('0036000291452', {
      timeout: 20_000,
    });
    const name = await s.getByLabel('Name', { exact: true }).inputValue();
    expect(name).not.toBe('');
    await expect(s.getByLabel('Energie (kcal)')).not.toHaveValue('');
    await s.getByRole('button', { name: 'Lebensmittel speichern' }).click();
    // continues with the quantity screen for the new food
    await expect(s.getByRole('heading', { name })).toBeVisible();
  });
});
