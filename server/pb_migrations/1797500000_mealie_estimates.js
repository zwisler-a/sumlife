/// <reference path="../pb_data/types.d.ts" />
// Mealie recipes (ADR-0088): cache of AI nutrient estimates for Mealie recipes without
// nutrition data. One record per Mealie recipe id + version (Mealie's updatedAt), so a recipe is
// estimated once per version; `nutrients` is the total of the whole recipe (per serving =
// total / servings, so a different servings count needs no new estimate). Server-wide (the
// recipes belong to the Mealie instance, not to a user), server-only (every API rule null), not
// synced and not exported.

migrate(
  (app) => {
    const estimates = new Collection({
      type: 'base',
      name: 'mealie_estimates',
      listRule: null,
      viewRule: null,
      createRule: null,
      updateRule: null,
      deleteRule: null,
      fields: [
        { type: 'text', name: 'recipe_id', required: true, max: 64 },
        // Mealie's updatedAt of the recipe the estimate was made from
        { type: 'text', name: 'version', max: 64 },
        // servings of the recipe at the time (information only)
        { type: 'number', name: 'servings' },
        // NutrientSet: total of the whole recipe
        { type: 'json', name: 'nutrients', maxSize: 4096 },
        // [{ name, grams }] the AI assumed
        { type: 'json', name: 'items', maxSize: 65536 },
        { type: 'text', name: 'notes', max: 500 },
        // made by the AI mock (dev/e2e): never reused by a real provider
        { type: 'bool', name: 'mock' },
        { type: 'autodate', name: 'created', onCreate: true, onUpdate: false },
        { type: 'autodate', name: 'updated', onCreate: true, onUpdate: true },
      ],
      indexes: [
        'CREATE UNIQUE INDEX idx_mealie_estimates_version ON mealie_estimates (recipe_id, version)',
      ],
    });
    app.save(estimates);
  },
  (app) => {
    try {
      app.delete(app.findCollectionByNameOrId('mealie_estimates'));
    } catch {
      // already gone
    }
  },
);
