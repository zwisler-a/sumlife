// Routes of the Vorlagen page (registered in app/routes.tsx). Vorlagen and own foods lived under
// /rezepte until recipes were removed (ADR-0086); /rezepte now redirects here.
export const TEMPLATES_PATH = '/vorlagen';

export type TemplatesTab = 'vorlagen' | 'lebensmittel' | 'rezepte';
export const templatesTabPath = (tab: TemplatesTab) =>
  tab === 'vorlagen' ? TEMPLATES_PATH : `${TEMPLATES_PATH}?tab=${tab}`;
