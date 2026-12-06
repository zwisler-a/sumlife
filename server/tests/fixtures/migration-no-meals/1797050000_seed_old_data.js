/// <reference path="../../../pb_data/types.d.ts" />
// Test fixture (server/tests/migration-no-meals.test.ts): data as it looked before ADR-0069 —
// log entries, a template and reminders with a meal, a water goal and water entries.

migrate((app) => {
  const user = new Record(app.findCollectionByNameOrId('users'));
  user.set('email', 'old-data@sumlife.invalid');
  user.setPassword('old-data-password');
  user.set('name', 'Alt');
  app.save(user);

  const add = (collection, fields) => {
    const r = new Record(app.findCollectionByNameOrId(collection));
    r.load(Object.assign({ owner: user.id, modified_at: 1, deleted: false }, fields));
    app.save(r);
    return r;
  };
  const nutrients = {
    kcal: 100,
    kj: 418,
    protein_g: 0,
    carbs_g: 0,
    sugar_g: 0,
    fat_g: 0,
    sat_fat_g: 0,
    fibre_g: 0,
    salt_g: 0,
  };
  const entry = (name, meal, loggedAt) =>
    add('log_entries', {
      date: '2026-12-06',
      meal: meal,
      logged_at: loggedAt,
      name: name,
      quantity: 100,
      unit: 'g',
      grams: 100,
      nutrients: nutrients,
      input_method: 'search',
    });
  entry('Suppe', 'dinner', 3000);
  entry('Brot', 'breakfast', 1000);
  entry('Apfel', 'snacks', 2000);
  add('meal_templates', { name: 'Brotzeit', meal: 'breakfast', items: [] });
  add('reminders', { meal: 'breakfast', local_time: '08:00', enabled: true });
  add('reminders', { meal: 'dinner', local_time: '18:30', enabled: false });
  add('profiles', { water_goal_ml: 2500, onboarded: true });
  add('water_entries', { date: '2026-12-06', ml: 250 });
});
