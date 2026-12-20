import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { AppProviders } from './providers';
import { routeTree } from './router';
import { mockNoProfile, resetSession, signInForTest } from '../test/auth';

function renderAt(path: string) {
  const router = createMemoryRouter(routeTree, { initialEntries: [path] });
  render(
    <AppProviders>
      <RouterProvider router={router} />
    </AppProviders>,
  );
  return router;
}

describe('app shell', () => {
  // T02: the main app requires a session with finished onboarding
  beforeEach(() => {
    signInForTest();
  });
  afterEach(() => {
    resetSession();
  });

  it('renders the bottom nav with German labels and the + button', () => {
    renderAt('/');
    const nav = screen.getByRole('navigation', { name: 'Hauptnavigation' });
    for (const label of ['Heute', 'Vorlagen', 'Fortschritt', 'Einstellungen']) {
      expect(within(nav).getByRole('link', { name: label })).toBeInTheDocument();
    }
    // recipes were removed (ADR-0086)
    expect(within(nav).queryByRole('link', { name: 'Rezepte' })).not.toBeInTheDocument();
    expect(within(nav).getByRole('button', { name: 'Hinzufügen' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Heute' })).toBeInTheDocument();
    expect(screen.getByTestId('sync-status')).toHaveAccessibleName(/Synchronisierungsstatus/);
  });

  it('navigates between placeholder pages', async () => {
    const router = renderAt('/');
    await userEvent.click(screen.getByRole('link', { name: 'Vorlagen' }));
    expect(router.state.location.pathname).toBe('/vorlagen');
    expect(screen.getByRole('heading', { level: 1, name: 'Vorlagen' })).toBeInTheDocument();
  });

  it.each([
    ['/rezepte', '/vorlagen', ''],
    ['/rezepte?tab=vorlagen', '/vorlagen', ''],
    ['/rezepte?tab=lebensmittel', '/vorlagen', '?tab=lebensmittel'],
    ['/rezepte/neu', '/vorlagen', ''],
    ['/rezepte/import', '/vorlagen', ''],
    ['/rezepte/abc123', '/vorlagen', ''],
  ])('old recipe URL %s lands on Vorlagen (ADR-0086)', async (from, pathname, search) => {
    const router = renderAt(from);
    expect(await screen.findByRole('heading', { level: 1, name: 'Vorlagen' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe(pathname);
    expect(router.state.location.search).toBe(search);
    expect(screen.queryByText(/Rezept/)).not.toBeInTheDocument();
  });

  it.each([
    ['/fortschritt', 'Fortschritt', 'onboarded'],
    ['/einstellungen', 'Einstellungen', 'onboarded'],
    ['/login', 'Anmelden', 'signed-out'],
    ['/registrieren', 'Registrieren', 'signed-out'],
    ['/onboarding', 'Willkommen bei Sumlife', 'new-user'],
  ] as const)('renders %s', async (path, heading, session) => {
    if (session !== 'onboarded') resetSession();
    if (session === 'new-user') {
      mockNoProfile();
      signInForTest({ onboarded: false });
    }
    renderAt(path);
    expect(await screen.findByRole('heading', { level: 1, name: heading })).toBeInTheDocument();
  });

  it('hides the nav on bare pages and shows 404 for unknown paths', () => {
    resetSession();
    renderAt('/login');
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
  });

  it('shows a German 404 page', () => {
    renderAt('/gibt-es-nicht');
    expect(screen.getByText('Seite nicht gefunden')).toBeInTheDocument();
  });

  it('opens the add sheet with all input tabs', async () => {
    renderAt('/');
    await userEvent.click(screen.getByRole('button', { name: 'Hinzufügen' }));
    const dialog = screen.getByRole('dialog', { name: 'Hinzufügen' });
    const tabs = within(dialog)
      .getAllByRole('tab')
      .map((tab) => tab.textContent);
    // Text and Foto are used most: they come first, Text is selected (ADR-0073)
    expect(tabs).toEqual(['Text', 'Foto', 'Suche', 'Zuletzt', 'Barcode']);
    expect(within(dialog).getByRole('tab', { name: 'Text' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await userEvent.click(within(dialog).getByRole('tab', { name: 'Foto' }));
    expect(within(dialog).getByRole('tab', { name: 'Foto' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
  });

  it('moves between add sheet tabs with the arrow keys and selects with Enter (ADR-0057)', async () => {
    const user = userEvent.setup();
    renderAt('/');
    await user.click(screen.getByRole('button', { name: 'Hinzufügen' }));
    const dialog = screen.getByRole('dialog', { name: 'Hinzufügen' });
    const tab = (name: string) => within(dialog).getByRole('tab', { name });

    // roving tabindex: only the selected tab is in the Tab order
    expect(tab('Text')).toHaveAttribute('tabindex', '0');
    for (const name of ['Foto', 'Suche', 'Zuletzt', 'Barcode']) {
      expect(tab(name)).toHaveAttribute('tabindex', '-1');
    }

    tab('Text').focus();
    await user.keyboard('{ArrowRight}');
    expect(tab('Foto')).toHaveFocus();
    // manual activation: focus alone does not switch the panel (no camera on "Barcode")
    expect(tab('Text')).toHaveAttribute('aria-selected', 'true');
    await user.keyboard('{ArrowLeft}{ArrowLeft}');
    expect(tab('Barcode')).toHaveFocus();
    expect(tab('Text')).toHaveAttribute('aria-selected', 'true');
    await user.keyboard('{Home}');
    expect(tab('Text')).toHaveFocus();
    await user.keyboard('{End}{ArrowLeft}');
    expect(tab('Zuletzt')).toHaveFocus();

    await user.keyboard('{Enter}');
    expect(tab('Zuletzt')).toHaveAttribute('aria-selected', 'true');
    expect(tab('Zuletzt')).toHaveAttribute('tabindex', '0');
    expect(tab('Text')).toHaveAttribute('tabindex', '-1');
    expect(within(dialog).getByRole('tabpanel')).toHaveAttribute(
      'aria-labelledby',
      'add-tab-recent',
    );
  });
});
