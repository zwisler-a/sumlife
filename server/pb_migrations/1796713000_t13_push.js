/// <reference path="../pb_data/types.d.ts" />
// T13: push_subscriptions.last_sent — local date each notification key was last sent to this
// subscription ({ "reminder:<id>": "2026-12-07", "weekly": "2026-12-07" }), so the per-minute
// cron sends every reminder at most once per local day (also across the DST fall-back hour).

migrate(
  (app) => {
    const subs = app.findCollectionByNameOrId('push_subscriptions');
    if (!subs.fields.getByName('last_sent')) {
      subs.fields.add(new JSONField({ name: 'last_sent', maxSize: 20000 }));
    }
    app.save(subs);
  },
  (app) => {
    const subs = app.findCollectionByNameOrId('push_subscriptions');
    subs.fields.removeByName('last_sent');
    app.save(subs);
  },
);
