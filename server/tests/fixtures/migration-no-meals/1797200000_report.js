/// <reference path="../../../pb_data/types.d.ts" />
// Test fixture (server/tests/migration-no-meals.test.ts): writes what the upgraded database
// looks like to the JSON file named by MIGRATION_TEST_OUT.

migrate((app) => {
  const fieldNames = (name) => app.findCollectionByNameOrId(name).fields.map((f) => f.name);
  let water = true;
  try {
    app.findCollectionByNameOrId('water_entries');
  } catch {
    water = false;
  }
  const rows = (name, sort) =>
    app.findRecordsByFilter(name, '1 = 1', sort, 100, 0).map((r) => JSON.parse(JSON.stringify(r)));
  const report = {
    fields: {
      log_entries: fieldNames('log_entries'),
      meal_templates: fieldNames('meal_templates'),
      reminders: fieldNames('reminders'),
      profiles: fieldNames('profiles'),
    },
    water_entries: water,
    log_entries: rows('log_entries', 'logged_at'),
    meal_templates: rows('meal_templates', ''),
    reminders: rows('reminders', 'local_time'),
    profiles: rows('profiles', ''),
  };
  $os.writeFile($os.getenv('MIGRATION_TEST_OUT'), JSON.stringify(report), 0o644);
});
