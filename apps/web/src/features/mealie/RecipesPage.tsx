import { useState } from 'react';
import { EmptyState, Spinner } from '../../components/ui';
import { t } from '../../i18n';
import { MealieRecipeDialog, type MealieRecipeRef } from './MealieRecipeDialog';
import { MealieRecipesPanel } from './MealieRecipesPanel';
import { useMealieStatus } from './useMealieConfig';

/**
 * Rezepte in the bottom nav (ADR-0089): only the recipes from Mealie (ADR-0088). Vorlagen live in
 * the add sheet, own foods in Einstellungen. Without Mealie on the server it says how to set it up.
 */
export default function RecipesPage() {
  const mealie = useMealieStatus();
  const [open, setOpen] = useState<MealieRecipeRef | null>(null);
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-bold">{t('mealie.pageTitle')}</h1>
      {mealie === undefined ? (
        <div className="flex justify-center py-10">
          <Spinner />
        </div>
      ) : mealie ? (
        <>
          <p className="text-sm text-muted">{t('mealie.pageIntro')}</p>
          <MealieRecipesPanel onOpen={(r) => setOpen({ slug: r.slug, name: r.name })} />
          <MealieRecipeDialog recipe={open} onClose={() => setOpen(null)} />
        </>
      ) : (
        <EmptyState
          title={t('mealie.notConfiguredTitle')}
          description={t('mealie.notConfiguredText')}
        />
      )}
    </div>
  );
}
