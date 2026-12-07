// T17: accessibility. axe-core (WCAG 2.0/2.1/2.2 A + AA rules) on every page, every add-sheet
// tab and the main dialogs, in light and dark mode: no serious or critical violations.
// The pages are checked in parallel groups, each with its own seeded user, so no single test
// dominates the run.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { toLocalDate } from '@sumlife/shared';
import {
  api,
  assignHousehold,
  createOnboardedUser,
  createUser,
  newId,
  seedFoods,
  signIn,
  waitForSyncReady,
  type TestUser,
} from './fixtures';
import { kcalNutrients, seedLogEntry } from './fixtures/logging';

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

/** Runs axe and fails with a readable list of serious/critical violations. */
async function expectAccessible(page: Page, label: string) {
  await animationsDone(page);
  const results = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  const blocking = results.violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map(
      (v) =>
        `${v.id} (${v.impact}): ${v.help} → ${v.nodes
          .slice(0, 3)
          .map((n) => `${n.target.join(' ')} ${n.any[0]?.message ?? ''}`.trim())
          .join(' | ')}`,
    );
  expect.soft(blocking, label).toEqual([]);
}

/** Waits for finite CSS animations/transitions (sheet slide-in, fades) so colours are final. */
async function animationsDone(page: Page) {
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
        .map((a) => a.finished.catch(() => undefined)),
    ),
  );
}

/** Seeds one record of everything so list pages render their full content. */
async function seedContent(user: TestUser) {
  const today = toLocalDate();
  const sync = () => ({ id: newId(), owner: user.id, modified_at: Date.now(), deleted: false });
  await seedLogEntry(user, { date: today, name: 'Haferbrei', nutrients: kcalNutrients(320, 12) });
  await seedLogEntry(user, {
    date: today,
    name: 'Linsensuppe',
    nutrients: kcalNutrients(450, 25, 50, 10),
  });
  const food = { ...sync(), source: 'user', name_de: 'Omas Apfelmus', base_unit: 'g' };
  const foodRes = await api('/api/collections/foods/records', {
    token: user.token,
    body: {
      ...food,
      brand: '',
      nutrients_per_100: kcalNutrients(80, 0.4, 18, 0.2),
      servings: [],
      allergens: [],
      diet_flags: [],
      search_text: 'omas apfelmus',
    },
  });
  expect(foodRes.status).toBe(200);
  const recipe = { ...sync(), name: 'Apfel-Quark', yield_servings: 2 };
  const recipeRes = await api('/api/collections/recipes/records', {
    token: user.token,
    body: {
      ...recipe,
      items: [
        {
          food_id: food.id,
          name: 'Omas Apfelmus',
          grams: 200,
          nutrients_per_100: kcalNutrients(80, 0.4, 18, 0.2),
        },
      ],
      nutrients_per_serving: kcalNutrients(80, 0.4, 18, 0.2),
      source_url: '',
    },
  });
  expect(recipeRes.status).toBe(200);
  for (const [days, kg] of [
    [0, 71.8],
    [3, 72.4],
    [8, 73.1],
  ] as const) {
    const res = await api('/api/collections/weight_entries/records', {
      token: user.token,
      body: {
        ...sync(),
        measured_at: Date.now() - days * 86_400_000,
        weight_kg: kg,
        body_fat_pct: 0,
        muscle_mass_kg: 0,
        source: 'manual',
        external_id: '',
      },
    });
    expect(res.status).toBe(200);
  }
  return { foodId: food.id, recipeId: recipe.id };
}

// path → document title (WCAG 2.4.2 Page Titled, ADR-0056)
const APP_PAGE_TITLES: Record<string, string> = {
  '/': 'Heute',
  '/rezepte': 'Rezepte',
  '/rezepte?tab=mahlzeiten': 'Rezepte',
  '/rezepte?tab=lebensmittel': 'Rezepte',
  '/rezepte/neu': 'Neues Rezept',
  '/rezepte/import': 'Rezept importieren',
  '/lebensmittel/neu': 'Eigenes Lebensmittel',
  '/fortschritt': 'Fortschritt',
  '/fortschritt/gewicht': 'Gewicht',
  '/fortschritt/gewicht/import': 'Gewicht importieren',
  '/einstellungen': 'Einstellungen',
  '/einstellungen/ziele': 'Ziele',
  '/einstellungen/haushalt': 'Haushalt',
  '/einstellungen/haushalt/mitglieder': 'Mitglieder verwalten',
  '/einstellungen/konto': 'Konto & Daten',
  '/einstellungen/ernaehrung': 'Ernährung',
  '/einstellungen/erinnerungen': 'Erinnerungen',
  '/einstellungen/aktivitaet': 'Aktivität',
  '/einstellungen/trainingstage': 'Trainings- & Ruhetage',
  '/einstellungen/health-connect': 'Health Connect',
  '/einstellungen/teilen': 'Bericht teilen',
  '/assistent': 'Assistent',
  '/gibt-es-nicht': 'Seite nicht gefunden',
};
const APP_PAGES = Object.keys(APP_PAGE_TITLES);

test.beforeAll(async () => {
  await seedFoods();
});

/** Pages per parallel group: each group signs in its own seeded user. */
const PAGE_GROUPS = 4;

for (const scheme of ['light', 'dark'] as const) {
  test.describe(`accessibility (${scheme})`, () => {
    test.use({ colorScheme: scheme });
    // the app defaults to light and ignores the OS scheme unless set to "system" (ADR-0073)
    test.beforeEach(async ({ page }) => {
      await page.addInitScript((theme) => localStorage.setItem('sumlife.theme', theme), scheme);
    });

    for (let group = 0; group < PAGE_GROUPS; group++) {
      test(`app pages ${group + 1}/${PAGE_GROUPS}`, async ({ page }) => {
        test.setTimeout(90_000);
        const user = await createOnboardedUser({ name: 'Barrierefrei Bea', role: 'admin' });
        await assignHousehold(user);
        const { foodId, recipeId } = await seedContent(user);
        await signIn(page, user);
        await page.goto('/');
        await waitForSyncReady(page, user.id);
        await expect(page.locator('html')).toHaveAttribute('data-theme', scheme);
        const titles: Record<string, string> = {
          ...APP_PAGE_TITLES,
          [`/rezepte/${recipeId}`]: 'Rezept bearbeiten',
          [`/lebensmittel/${foodId}`]: 'Lebensmittel bearbeiten',
        };
        const pages = Object.entries(titles).filter((_, i) => i % PAGE_GROUPS === group);
        for (const [path, title] of pages) {
          await page.goto(path);
          await expect(page.getByRole('heading', { level: 1 }).first(), path).toBeVisible();
          await expect(page, path).toHaveTitle(`${title} – Sumlife`);
          await expectAccessible(page, path);
        }
      });
    }

    test('add sheet tabs and dialogs', async ({ page }) => {
      test.setTimeout(90_000);
      const user = await createOnboardedUser();
      await seedContent(user);
      await signIn(page, user);
      await page.goto('/');
      await waitForSyncReady(page, user.id);

      await page
        .getByRole('navigation', { name: 'Hauptnavigation' })
        .getByRole('button', { name: 'Hinzufügen' })
        .click();
      const sheet = page.getByRole('dialog', { name: 'Hinzufügen' });
      for (const tab of ['Zuletzt', 'Suche', 'Foto', 'Text']) {
        await sheet.getByRole('tab', { name: tab }).click();
        await expectAccessible(page, `add sheet: ${tab}`);
      }
      // search results and the quantity screen
      await sheet.getByRole('tab', { name: 'Suche' }).click();
      await sheet.getByLabel('Lebensmittel suchen').fill('Magerquark');
      await sheet
        .getByRole('button', { name: /^Magerquark/ })
        .first()
        .click();
      await expect(sheet.getByTestId('quantity-preview')).toBeVisible();
      await expectAccessible(page, 'add sheet: quantity');
      await page.keyboard.press('Escape');

      // edit entry dialog
      await page.getByRole('button', { name: 'Haferbrei bearbeiten' }).click();
      await expectAccessible(page, 'edit entry');
      await page.keyboard.press('Escape');

      // weight dialog
      await page.goto('/fortschritt/gewicht');
      await page.getByRole('button', { name: 'Gewicht eintragen' }).click();
      await expect(page.getByRole('dialog', { name: 'Gewicht eintragen' })).toBeVisible();
      await expectAccessible(page, 'weight dialog');
    });

    test('login and register (no session)', async ({ page }) => {
      test.setTimeout(60_000);
      await page.goto('/login');
      await expect(page).toHaveTitle('Anmelden – Sumlife');
      await page.getByRole('button', { name: 'Anmelden' }).click(); // with validation errors
      await expectAccessible(page, 'login');
      await page.goto('/registrieren?code=ABCDE23456');
      await expect(page).toHaveTitle('Registrieren – Sumlife');
      await expectAccessible(page, 'register');
    });

    test('public share report', async ({ page }) => {
      const owner = await createOnboardedUser({ name: 'Teilende Tina' });
      await seedContent(owner);
      const link = await api<{ token: string }>('/api/sumlife/share-links', {
        token: owner.token,
        body: {
          from_date: toLocalDate(),
          to_date: toLocalDate(),
          days_valid: 7,
          tz: 'Europe/Berlin',
        },
      });
      expect(link.status).toBe(200);
      await page.goto(`/share/${link.body.token}`);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await expect(page).toHaveTitle('Ernährungsbericht – Sumlife');
      await expectAccessible(page, 'share report');
    });

    test('every onboarding step', async ({ page }) => {
      const fresh = await createUser();
      await signIn(page, fresh, { onboarded: false });
      await page.goto('/');
      await expect(page).toHaveURL(/\/onboarding$/);
      await expect(page).toHaveTitle('Einrichtung – Sumlife');
      await expectAccessible(page, 'onboarding: goal');
      await page.getByRole('radio', { name: /Abnehmen/ }).check();
      await page.getByRole('button', { name: 'Weiter' }).click();
      await expectAccessible(page, 'onboarding: body');
      await page.getByLabel('Alter').fill('35');
      await page.getByRole('radio', { name: 'Weiblich' }).check();
      await page.getByLabel('Größe').fill('168');
      await page.getByLabel('Aktuelles Gewicht').fill('72,5');
      await page.getByRole('button', { name: 'Weiter' }).click();
      await expect(page.getByRole('heading', { name: 'Deine Tagesziele' })).toBeVisible();
      await expectAccessible(page, 'onboarding: targets');
      await page.getByRole('button', { name: 'Weiter' }).click();
      await expectAccessible(page, 'onboarding: preferences');
      await page.getByRole('button', { name: 'Weiter' }).click();
      await expect(page.getByRole('heading', { name: 'Sumlife installieren' })).toBeVisible();
      await expectAccessible(page, 'onboarding: install');
    });
  });
}

// WCAG 1.4.4 (resize text to 200 %) and 1.4.10 (reflow at 320 CSS px): with the root font size
// doubled on a phone viewport no page may scroll sideways, and no visible text may be clipped.
test.describe('font scaling 200 %', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  /**
   * Doubles the root font size like the browser/OS text-size setting does, and swaps in a wide
   * font (ADR-0069): line widths depend on the installed font, so a layout that only fits with
   * the narrow macOS system font passed locally and overflowed on Ubuntu CI (and would on Android
   * with Roboto). Verdana (macOS/Windows) and DejaVu Sans (Linux) are both wider than either.
   */
  async function scaleText(page: Page) {
    await page.addStyleTag({
      content: `html { font-size: 200% !important; }
        *, *::before, *::after { font-family: Verdana, 'DejaVu Sans', sans-serif !important; }`,
    });
    await page.waitForTimeout(100);
  }

  /** Fails when the document is wider than the viewport. */
  async function expectNoHorizontalScroll(page: Page, label: string) {
    const { scrollWidth, innerWidth } = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    expect.soft(scrollWidth, `${label}: document width`).toBeLessThanOrEqual(innerWidth);
  }

  /** Fails when an element sticks out of the viewport or clips its own text. */
  async function expectFullyShown(page: Page, locator: ReturnType<Page['locator']>, label: string) {
    await expect(locator, label).toBeVisible();
    const box = await locator.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return {
        left: r.left,
        right: r.right,
        clipped: el.scrollWidth > el.clientWidth + 1,
        viewport: window.innerWidth,
      };
    });
    expect.soft(box.left, `${label}: left edge`).toBeGreaterThanOrEqual(0);
    expect.soft(box.right, `${label}: right edge`).toBeLessThanOrEqual(box.viewport);
    expect.soft(box.clipped, `${label}: text clipped`).toBe(false);
  }

  test('Heute: summary card and bottom nav reflow without sideways scrolling', async ({ page }) => {
    const user = await createOnboardedUser();
    await seedContent(user);
    await signIn(page, user);
    await page.goto('/');
    await waitForSyncReady(page, user.id);
    await expect(page.getByTestId('kcal-remaining')).toBeVisible();

    // at the default size every nav label stays on one line (no needless wrapping)
    const nav = page.getByRole('navigation', { name: 'Hauptnavigation' });
    for (const name of ['Heute', 'Rezepte', 'Fortschritt', 'Einstellungen']) {
      const lines = await nav
        .getByRole('link', { name })
        .locator('span')
        .evaluate((el) =>
          Math.round(
            el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight),
          ),
        );
      expect.soft(lines, `nav label ${name} lines at 100 %`).toBe(1);
    }

    await scaleText(page);

    await expectNoHorizontalScroll(page, '/');
    // the sticky header row wraps instead of pushing the sync status off-screen (ADR-0069)
    const header = page.getByTestId('app-header-row');
    await expectFullyShown(page, header, 'header row');
    await expectFullyShown(page, header.getByText('Sumlife', { exact: true }), 'header app name');
    await expectFullyShown(page, page.getByTestId('sync-status'), 'header sync status');
    const summary = page.getByTestId('day-summary');
    await expectFullyShown(page, summary, 'summary card');
    await expectFullyShown(page, summary.getByTestId('kcal-eaten'), 'kcal eaten');
    for (const macro of ['Eiweiß', 'Kohlenhydrate', 'Fett']) {
      await expectFullyShown(page, summary.getByText(macro, { exact: true }), macro);
    }

    for (const name of ['Heute', 'Rezepte', 'Fortschritt', 'Einstellungen']) {
      const link = nav.getByRole('link', { name });
      await expectFullyShown(page, link, `nav ${name}`);
      await expectFullyShown(page, link.locator('span'), `nav label ${name}`);
    }
    await expectFullyShown(page, nav.getByRole('button', { name: 'Hinzufügen' }), 'nav add');
  });

  test('add sheet: every input tab is fully shown at phone width (ADR-0057)', async ({ page }) => {
    const user = await createOnboardedUser();
    await signIn(page, user);
    await page.goto('/');
    await waitForSyncReady(page, user.id);
    await page
      .getByRole('navigation', { name: 'Hauptnavigation' })
      .getByRole('button', { name: 'Hinzufügen' })
      .click();
    const sheet = page.getByRole('dialog', { name: 'Hinzufügen' });
    const tablist = sheet.getByRole('tablist', { name: 'Eingabeart' });
    const names = ['Text', 'Foto', 'Suche', 'Zuletzt', 'Barcode'];

    // at 100 % all five chips sit on one row, none cut off at the right edge
    for (const name of names) {
      await expectFullyShown(page, tablist.getByRole('tab', { name }), `tab ${name} at 100 %`);
    }
    const tops = await tablist
      .getByRole('tab')
      .evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().top)));
    expect.soft(new Set(tops).size, 'tabs on one row at 100 %').toBe(1);
    const sideways = await tablist.evaluate((el) => el.scrollWidth > el.clientWidth + 1);
    expect.soft(sideways, 'tab row scrolls sideways').toBe(false);

    // at 200 % the chips wrap onto more rows instead of hiding off-screen
    await scaleText(page);
    for (const name of names) {
      await expectFullyShown(page, tablist.getByRole('tab', { name }), `tab ${name} at 200 %`);
    }
    await expectNoHorizontalScroll(page, 'add sheet at 200 %');
  });

  test('every app page fits the phone width', async ({ page }) => {
    test.setTimeout(120_000);
    const user = await createOnboardedUser({ name: 'Große Schrift Gabi', role: 'admin' });
    await assignHousehold(user);
    const { foodId, recipeId } = await seedContent(user);
    await signIn(page, user);
    await page.goto('/');
    await waitForSyncReady(page, user.id);
    for (const path of [...APP_PAGES, `/rezepte/${recipeId}`, `/lebensmittel/${foodId}`]) {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1 }).first(), path).toBeVisible();
      await scaleText(page);
      await expectNoHorizontalScroll(page, path);
    }
  });
});
