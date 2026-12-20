/// <reference path="../../../pb_data/types.d.ts" />
// Test fixture (server/tests/migration-remove-recipes.test.ts): writes what the upgraded database
// looks like to the JSON file named by MIGRATION_TEST_OUT.

migrate((app) => {
  let recipes = true;
  try {
    app.findCollectionByNameOrId('recipes');
  } catch {
    recipes = false;
  }
  const entries = app.findCollectionByNameOrId('log_entries');
  const rows = (name, sort) =>
    app.findRecordsByFilter(name, '1 = 1', sort, 100, 0).map((r) => JSON.parse(JSON.stringify(r)));
  const report = {
    recipes: recipes,
    log_entry_fields: entries.fields.map((f) => f.name),
    input_methods: entries.fields.getByName('input_method').values,
    log_entries: rows('log_entries', 'logged_at'),
    meal_templates: rows('meal_templates', ''),
  };
  $os.writeFile($os.getenv('MIGRATION_TEST_OUT'), JSON.stringify(report), 0o644);
});
