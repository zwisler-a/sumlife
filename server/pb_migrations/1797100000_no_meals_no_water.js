/// <reference path="../pb_data/types.d.ts" />
// Owner decision after the build (ADR-0069): no meal categories and no water tracking.
// - drops `meal` from log_entries and meal_templates (Vorlagen are plain named sets of foods);
//   entries keep `logged_at`, so the day stays in chronological order
// - reminders: per-meal reminders become label-less times — adds `label`, keeps `local_time`
//   and `enabled`, drops `meal`; every reminder is re-saved so clients pull the new shape
// - drops `profiles.water_goal_ml` and the `water_entries` collection

migrate(
  (app) => {
    for (const name of ['log_entries', 'meal_templates']) {
      const c = app.findCollectionByNameOrId(name);
      if (c.fields.getByName('meal')) {
        c.fields.removeByName('meal');
        app.save(c);
      }
    }

    const reminders = app.findCollectionByNameOrId('reminders');
    if (!reminders.fields.getByName('label')) {
      reminders.fields.add(new TextField({ name: 'label', max: 60 }));
    }
    if (reminders.fields.getByName('meal')) reminders.fields.removeByName('meal');
    app.save(reminders);
    for (const r of app.findAllRecords('reminders')) {
      r.set('label', '');
      app.save(r);
    }

    const profiles = app.findCollectionByNameOrId('profiles');
    if (profiles.fields.getByName('water_goal_ml')) {
      profiles.fields.removeByName('water_goal_ml');
      app.save(profiles);
    }

    let water = null;
    try {
      water = app.findCollectionByNameOrId('water_entries');
    } catch {
      // already gone
    }
    if (water) app.delete(water);
  },
  (app) => {
    // Restores the removed fields and collection (empty: the dropped data cannot come back).
    const CATEGORIES = ['breakfast', 'lunch', 'dinner', 'snacks'];
    for (const name of ['log_entries', 'meal_templates', 'reminders']) {
      const c = app.findCollectionByNameOrId(name);
      if (!c.fields.getByName('meal')) {
        c.fields.add(new SelectField({ name: 'meal', values: CATEGORIES, maxSelect: 1 }));
      }
      if (name === 'reminders') c.fields.removeByName('label');
      app.save(c);
    }

    const profiles = app.findCollectionByNameOrId('profiles');
    if (!profiles.fields.getByName('water_goal_ml')) {
      profiles.fields.add(new NumberField({ name: 'water_goal_ml', min: 0, max: 10000 }));
      app.save(profiles);
    }

    const users = app.findCollectionByNameOrId('users');
    const OWNER = 'owner = @request.auth.id';
    const water = new Collection({
      type: 'base',
      name: 'water_entries',
      listRule: OWNER,
      viewRule: OWNER,
      createRule: '@request.auth.id != "" && @request.body.owner = @request.auth.id',
      updateRule:
        OWNER + ' && (@request.body.owner:isset = false || @request.body.owner = @request.auth.id)',
      deleteRule: OWNER,
      fields: [
        {
          type: 'relation',
          name: 'owner',
          required: true,
          collectionId: users.id,
          maxSelect: 1,
          cascadeDelete: true,
        },
        { type: 'number', name: 'modified_at', onlyInt: true, min: 0 },
        { type: 'bool', name: 'deleted' },
        { type: 'text', name: 'date', pattern: '^\\d{4}-\\d{2}-\\d{2}$', min: 10, max: 10 },
        { type: 'number', name: 'ml', min: 0 },
        { type: 'autodate', name: 'created', onCreate: true, onUpdate: false },
        { type: 'autodate', name: 'updated', onCreate: true, onUpdate: true },
      ],
      indexes: [
        'CREATE INDEX idx_water_entries_owner_updated ON water_entries (owner, updated)',
        'CREATE INDEX idx_water_entries_owner_date ON water_entries (owner, date)',
      ],
    });
    app.save(water);
  },
);
