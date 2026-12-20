// WCAG 2.4.2 Page Titled (ADR-0056): every route sets its own document title.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { render, waitFor } from '@testing-library/react';
import { act } from 'react';
import { createMemoryRouter, Outlet, RouterProvider, type RouteObject } from 'react-router';
import { AppProviders } from './providers';
import { routeTree } from './router';
import { DocumentTitle, type RouteHandle } from './DocumentTitle';
import { resetSession, signInForTest } from '../test/auth';

/** All leaf routes of the real route tree with their full path. */
function leafRoutes(routes: RouteObject[], prefix = ''): { path: string; route: RouteObject }[] {
  return routes.flatMap((route) => {
    const path = route.index ? prefix || '/' : joinPath(prefix, route.path);
    return route.children ? leafRoutes(route.children, path) : [{ path, route }];
  });
}

function joinPath(prefix: string, path: string | undefined): string {
  if (!path) return prefix;
  if (path.startsWith('/')) return path;
  return `${prefix.replace(/\/$/, '')}/${path}`;
}

/** The same tree with every page swapped for an empty element, so no page loads data. */
function stubTree(routes: RouteObject[]): RouteObject[] {
  return routes.map((route) => {
    const copy = { ...route };
    if (route.children) {
      copy.element = (
        <>
          <DocumentTitle />
          <Outlet />
        </>
      );
      copy.children = stubTree(route.children);
    } else {
      copy.element = <p>Seite</p>;
    }
    return copy as RouteObject;
  });
}

describe('document title per route', () => {
  const leaves = leafRoutes(routeTree);

  it('gives every route a title key, and no two pages the same title', () => {
    expect(leaves).toHaveLength(28);
    const titles = leaves.flatMap(({ path, route }) => {
      const handle = route.handle as RouteHandle | undefined;
      expect(handle?.title, path).toMatch(/^titles\./);
      // a redirect of old URLs carries its target's title
      return handle!.redirect ? [] : [handle!.title];
    });
    expect(titles).toHaveLength(26);
    expect(new Set(titles).size).toBe(titles.length);
  });

  it.each([
    ['/', 'Heute – Sumlife'],
    ['/rezepte', 'Rezepte – Sumlife'],
    ['/einstellungen/lebensmittel', 'Eigene Lebensmittel – Sumlife'],
    ['/lebensmittel/neu', 'Eigenes Lebensmittel – Sumlife'],
    ['/lebensmittel/abc123', 'Lebensmittel bearbeiten – Sumlife'],
    ['/fortschritt', 'Fortschritt – Sumlife'],
    ['/fortschritt/gewicht', 'Gewicht – Sumlife'],
    ['/fortschritt/gewicht/import', 'Gewicht importieren – Sumlife'],
    ['/einstellungen', 'Einstellungen – Sumlife'],
    ['/einstellungen/ziele', 'Ziele – Sumlife'],
    ['/einstellungen/haushalt', 'Haushalt – Sumlife'],
    ['/einstellungen/haushalt/mitglieder', 'Mitglieder verwalten – Sumlife'],
    ['/einstellungen/konto', 'Konto & Daten – Sumlife'],
    ['/einstellungen/ernaehrung', 'Ernährung – Sumlife'],
    ['/einstellungen/health-connect', 'Health Connect – Sumlife'],
    ['/einstellungen/erinnerungen', 'Erinnerungen – Sumlife'],
    ['/einstellungen/aktivitaet', 'Aktivität – Sumlife'],
    ['/einstellungen/trainingstage', 'Trainings- & Ruhetage – Sumlife'],
    ['/einstellungen/teilen', 'Bericht teilen – Sumlife'],
    ['/einstellungen/ki-zugang', 'KI-Zugang (MCP) – Sumlife'],
    ['/assistent', 'Assistent – Sumlife'],
    ['/login', 'Anmelden – Sumlife'],
    ['/registrieren', 'Registrieren – Sumlife'],
    ['/onboarding', 'Einrichtung – Sumlife'],
    ['/share/tok123', 'Ernährungsbericht – Sumlife'],
    ['/gibtsnicht', 'Seite nicht gefunden – Sumlife'],
  ])('%s has the title "%s"', async (path, title) => {
    document.title = 'Sumlife';
    const router = createMemoryRouter(stubTree(routeTree), { initialEntries: [path] });
    render(<RouterProvider router={router} />);
    await waitFor(() => expect(document.title).toBe(title));
  });

  it('updates the title on client-side navigation', async () => {
    const router = createMemoryRouter(stubTree(routeTree), { initialEntries: ['/'] });
    render(<RouterProvider router={router} />);
    await waitFor(() => expect(document.title).toBe('Heute – Sumlife'));
    await act(() => router.navigate('/fortschritt/gewicht'));
    expect(document.title).toBe('Gewicht – Sumlife');
    await act(() => router.navigate('/login'));
    expect(document.title).toBe('Anmelden – Sumlife');
  });
});

describe('document title in the real app shell', () => {
  beforeEach(() => signInForTest());
  afterEach(() => resetSession());

  function renderAt(path: string) {
    const router = createMemoryRouter(routeTree, { initialEntries: [path] });
    render(
      <AppProviders>
        <RouterProvider router={router} />
      </AppProviders>,
    );
  }

  it('sets the title from the main layout', async () => {
    renderAt('/fortschritt');
    await waitFor(() => expect(document.title).toBe('Fortschritt – Sumlife'));
  });

  it('sets the title from the bare layout', async () => {
    resetSession();
    renderAt('/login');
    await waitFor(() => expect(document.title).toBe('Anmelden – Sumlife'));
  });

  it('sets the 404 title for unknown paths', async () => {
    renderAt('/gibtsnicht');
    await waitFor(() => expect(document.title).toBe('Seite nicht gefunden – Sumlife'));
  });
});
