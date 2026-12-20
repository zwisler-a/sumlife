/// <reference path="../../../pb_data/types.d.ts" />
// Test fixture (server/tests/migration-remove-recipes.test.ts): data as it looked before
// ADR-0086 — a recipe, an entry logged from it, a plain entry and a Vorlage.

migrate((app) => {
  const user = new Record(app.findCollectionByNameOrId('users'));
  user.set('email', 'recipes@sumlife.invalid');
  user.setPassword('recipes-password');
  user.set('name', 'Koch');
  app.save(user);

  const add = (collection, fields) => {
    const r = new Record(app.findCollectionByNameOrId(collection));
    r.load(Object.assign({ owner: user.id, modified_at: 1, deleted: false }, fields));
    app.save(r);
    return r;
  };
  const nutrients = (kcal) => ({
    kcal: kcal,
    kj: Math.round(kcal * 4.184),
    protein_g: 10,
    carbs_g: 20,
    sugar_g: 2,
    fat_g: 5,
    sat_fat_g: 1,
    fibre_g: 3,
    salt_g: 0.5,
  });
  const recipe = add('recipes', {
    name: 'Linsen-Curry',
    yield_servings: 2,
    items: [{ food_id: '', name: 'Rote Linsen', grams: 150, nutrients_per_100: nutrients(343) }],
    nutrients_per_serving: nutrients(420),
    source_url: '',
  });
  add('log_entries', {
    date: '2026-12-18',
    logged_at: 1000,
    recipe: recipe.id,
    name: 'Linsen-Curry',
    quantity: 1.5,
    unit: 'serving',
    grams: 300,
    nutrients: nutrients(630),
    input_method: 'recipe',
  });
  add('log_entries', {
    date: '2026-12-18',
    logged_at: 2000,
    name: 'Apfel',
    quantity: 150,
    unit: 'g',
    grams: 150,
    nutrients: nutrients(78),
    input_method: 'search',
  });
  add('meal_templates', {
    name: 'Brotzeit',
    items: [
      {
        food_id: '',
        name: 'Brot',
        quantity: 50,
        unit: 'g',
        grams: 50,
        nutrients: nutrients(120),
      },
    ],
  });
});
