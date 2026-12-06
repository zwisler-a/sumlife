/// <reference path="../pb_data/types.d.ts" />
// T16: training/rest-day targets (profiles.training_days, profiles.day_type_overrides) and the
// time zone of a share link (workout dates of the report are computed in it).

migrate(
  (app) => {
    const profiles = app.findCollectionByNameOrId('profiles');
    if (!profiles.fields.getByName('training_days')) {
      profiles.fields.add(new BoolField({ name: 'training_days' }));
    }
    if (!profiles.fields.getByName('day_type_overrides')) {
      profiles.fields.add(new JSONField({ name: 'day_type_overrides', maxSize: 50000 }));
    }
    app.save(profiles);

    const links = app.findCollectionByNameOrId('share_links');
    if (!links.fields.getByName('tz')) {
      links.fields.add(new TextField({ name: 'tz', max: 100 }));
    }
    app.save(links);
  },
  (app) => {
    const profiles = app.findCollectionByNameOrId('profiles');
    profiles.fields.removeByName('training_days');
    profiles.fields.removeByName('day_type_overrides');
    app.save(profiles);
    const links = app.findCollectionByNameOrId('share_links');
    links.fields.removeByName('tz');
    app.save(links);
  },
);
