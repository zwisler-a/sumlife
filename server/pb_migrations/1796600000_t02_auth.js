/// <reference path="../pb_data/types.d.ts" />
// T02: longer user sessions (30 days, refreshed on every app start) and an optional target
// weight on profiles (onboarding, 0 = not set).

migrate(
  (app) => {
    const users = app.findCollectionByNameOrId('users');
    users.authToken.duration = 30 * 24 * 60 * 60;
    users.oauth2.enabled = false;
    app.save(users);

    const profiles = app.findCollectionByNameOrId('profiles');
    if (!profiles.fields.getByName('target_weight_kg')) {
      profiles.fields.add(new NumberField({ name: 'target_weight_kg', min: 0, max: 500 }));
    }
    app.save(profiles);
  },
  (app) => {
    const users = app.findCollectionByNameOrId('users');
    users.authToken.duration = 7 * 24 * 60 * 60;
    app.save(users);

    const profiles = app.findCollectionByNameOrId('profiles');
    profiles.fields.removeByName('target_weight_kg');
    app.save(profiles);
  },
);
