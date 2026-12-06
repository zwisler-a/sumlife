/// <reference path="../pb_data/types.d.ts" />
// T12: daily water goal (ml, 0 = default 2 l) and diet/allergen preferences on profiles.

migrate(
  (app) => {
    const profiles = app.findCollectionByNameOrId('profiles');
    if (!profiles.fields.getByName('water_goal_ml')) {
      profiles.fields.add(new NumberField({ name: 'water_goal_ml', min: 0, max: 10000 }));
    }
    if (!profiles.fields.getByName('diet_prefs')) {
      profiles.fields.add(new JSONField({ name: 'diet_prefs', maxSize: 2000 }));
    }
    app.save(profiles);
  },
  (app) => {
    const profiles = app.findCollectionByNameOrId('profiles');
    profiles.fields.removeByName('water_goal_ml');
    profiles.fields.removeByName('diet_prefs');
    app.save(profiles);
  },
);
