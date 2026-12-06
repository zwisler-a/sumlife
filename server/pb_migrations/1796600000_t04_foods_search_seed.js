/// <reference path="../pb_data/types.d.ts" />
// T04: FTS5 trigram index for food search (foods_fts + triggers) and the generic-food seed from
// server/data/generic-foods.de.json (USDA FoodData Central, German names). The seed is an upsert
// keyed by source_id, so running it again (e.g. from a later data migration) is safe.

migrate(
  (app) => {
    const foods = require(`${__hooks}/lib/foods.js`);
    foods.createFts(app);
    const result = foods.seedGenericFoods(app);
    console.log(
      `[T04] generic foods seeded: ${result.created} created, ${result.updated} updated (${result.total} in file)`,
    );
  },
  (app) => {
    const foods = require(`${__hooks}/lib/foods.js`);
    foods.unseedGenericFoods(app);
    foods.dropFts(app);
  },
);
