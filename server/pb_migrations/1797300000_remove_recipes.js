/// <reference path="../pb_data/types.d.ts" />
// Owner decision (ADR-0086): recipes live in Mealie, Sumlife no longer has recipes.
// - removes every relation field that points at `recipes` (T01: `log_entries.recipe`).
//   Entries logged from a recipe keep their name, amount and stored nutrients; only the link to
//   the recipe goes. `input_method = "recipe"` stays a valid value for those old entries.
// - drops the `recipes` collection with its records.
// Idempotent: a database without `recipes` (fresh install after this change) is left as is.

migrate(
  (app) => {
    let recipes = null;
    try {
      recipes = app.findCollectionByNameOrId('recipes');
    } catch {
      // already gone
    }
    if (!recipes) return;

    for (const collection of app.findAllCollections()) {
      if (collection.id === recipes.id) continue;
      const stale = collection.fields
        .filter((f) => f.type() === 'relation' && f.collectionId === recipes.id)
        .map((f) => f.name);
      if (stale.length === 0) continue;
      for (const name of stale) collection.fields.removeByName(name);
      app.save(collection);
    }

    app.delete(recipes);
  },
  () => {
    // No down migration: the recipes and the entries' links to them cannot come back, and the
    // app no longer reads them. Restore a backup taken before the upgrade if they are needed.
  },
);
