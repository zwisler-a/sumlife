import { Navigate, useLocation } from 'react-router';
import RecipesPage from '../features/mealie/RecipesPage';

/** Own foods moved to Einstellungen (ADR-0089). */
const OWN_FOODS = '/einstellungen/lebensmittel';
const RECIPES = '/rezepte';

function tabOf(search: string) {
  return new URLSearchParams(search).get('tab');
}

/**
 * Old deep links below /rezepte (own recipe editor, import, a recipe id; ADR-0086) land on the
 * Rezepte page, which now shows the recipes from Mealie (ADR-0089).
 */
export function LegacyRecipesRedirect() {
  return <Navigate to={RECIPES} replace />;
}

/**
 * The former Vorlagen page (bookmarks, notification links, ADR-0089): its Lebensmittel tab moved
 * to Einstellungen → Eigene Lebensmittel, everything else (Vorlagen tab, Rezepte tab) lands on
 * Rezepte. Vorlagen themselves live in the add sheet now.
 */
export function LegacyTemplatesRedirect() {
  const { search } = useLocation();
  return <Navigate to={tabOf(search) === 'lebensmittel' ? OWN_FOODS : RECIPES} replace />;
}

/**
 * `/rezepte`: the Rezepte page. `?tab=…` links from before ADR-0086 (tabs of the old recipes page)
 * redirect: the Lebensmittel tab to the own foods in Einstellungen, any other tab to plain /rezepte.
 */
export function RecipesRoute() {
  const { search } = useLocation();
  const tab = tabOf(search);
  if (tab !== null) return <Navigate to={tab === 'lebensmittel' ? OWN_FOODS : RECIPES} replace />;
  return <RecipesPage />;
}
