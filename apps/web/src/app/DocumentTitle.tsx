import { useEffect } from 'react';
import { useMatches } from 'react-router';
import { t, type MessageKey } from '../i18n';

/** Route `handle` shape: each route names its document title (WCAG 2.4.2, ADR-0056). */
export interface RouteHandle {
  title: MessageKey;
  /** The route only redirects an old URL (e.g. /rezepte, ADR-0086); it is not a page of its own. */
  redirect?: boolean;
}

function isRouteHandle(handle: unknown): handle is RouteHandle {
  return (
    typeof handle === 'object' &&
    handle !== null &&
    typeof (handle as { title?: unknown }).title === 'string'
  );
}

/** Builds the document title for a page, e.g. "Fortschritt – Sumlife". */
export function documentTitle(page: MessageKey): string {
  return t('titles.format', { page: t(page) });
}

/**
 * Sets `document.title` from the deepest matched route that has a `handle.title`. Rendered by
 * both layouts; routes without a title fall back to the app name.
 */
export function DocumentTitle() {
  const matches = useMatches();
  const handle = [...matches].reverse().find((m) => isRouteHandle(m.handle))?.handle as
    RouteHandle | undefined;
  const title = handle ? documentTitle(handle.title) : t('common.appName');
  useEffect(() => {
    document.title = title;
  }, [title]);
  return null;
}
