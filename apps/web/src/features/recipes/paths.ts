// Routes of the recipes feature (registered in app/routes.tsx).
export const RECIPES_PATH = '/rezepte';
export const RECIPE_NEW_PATH = '/rezepte/neu';
export const recipeEditPath = (id: string) => `/rezepte/${id}`;

export type RecipesTab = 'rezepte' | 'mahlzeiten' | 'lebensmittel';
export const recipesTabPath = (tab: RecipesTab) =>
  tab === 'rezepte' ? RECIPES_PATH : `${RECIPES_PATH}?tab=${tab}`;
