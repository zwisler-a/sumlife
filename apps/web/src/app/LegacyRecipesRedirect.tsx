import { Navigate, useLocation } from 'react-router';

/**
 * Old /rezepte URLs (bookmarks, notification links) after recipes were removed (ADR-0086): Vorlagen
 * and own foods used to be tabs of that page, so they land on Vorlagen (keeping the
 * Lebensmittel tab); the recipe editor and import pages are gone and land there too.
 */
export function LegacyRecipesRedirect() {
  const { pathname, search } = useLocation();
  const foodsTab =
    pathname.replace(/\/+$/, '') === '/rezepte' &&
    new URLSearchParams(search).get('tab') === 'lebensmittel';
  return <Navigate to={foodsTab ? '/vorlagen?tab=lebensmittel' : '/vorlagen'} replace />;
}
