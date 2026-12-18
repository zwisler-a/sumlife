/// <reference path="../pb_data/types.d.ts" />
// Pushy reminder channel (ADR pending-pushy-channel): per-user opt-in stored on `users`.
// - pushy_enabled   send reminders / weekly summary / test message to Pushy as well
// - pushy_topic     Pushy topic, e.g. /sumlife/anna (validated: leading "/", [A-Za-z0-9_.-]
//                   segments, max 255 like Pushy's varchar(255))
// - pushy_tz        IANA time zone of the device the settings were saved on (reminder times are local)
// - pushy_last_sent local date each notification key was last sent via Pushy (like
//                   push_subscriptions.last_sent), so the per-minute cron sends at most once a day
// All four are hidden: never in API responses, and PocketBase drops them from non-superuser
// record writes, so only /api/sumlife/push/pushy (with its topic validation) and the cron set
// them. The users update rule refuses them as well (defense in depth), and the topic field
// carries the same pattern.

const PUSHY_FIELDS = ['pushy_enabled', 'pushy_topic', 'pushy_tz', 'pushy_last_sent'];
const TOPIC_PATTERN = '^/[A-Za-z0-9_.-]+(/[A-Za-z0-9_.-]+)*$';
const GUARD = PUSHY_FIELDS.map((f) => ' && @request.body.' + f + ':isset = false').join('');

migrate(
  (app) => {
    const users = app.findCollectionByNameOrId('users');
    if (!users.fields.getByName('pushy_enabled')) {
      users.fields.add(new BoolField({ name: 'pushy_enabled', hidden: true }));
    }
    if (!users.fields.getByName('pushy_topic')) {
      users.fields.add(
        new TextField({ name: 'pushy_topic', hidden: true, max: 255, pattern: TOPIC_PATTERN }),
      );
    }
    if (!users.fields.getByName('pushy_tz')) {
      users.fields.add(new TextField({ name: 'pushy_tz', hidden: true, max: 100 }));
    }
    if (!users.fields.getByName('pushy_last_sent')) {
      users.fields.add(new JSONField({ name: 'pushy_last_sent', hidden: true, maxSize: 20000 }));
    }
    const rule = users.updateRule || '';
    if (rule && rule.indexOf('pushy_enabled') < 0) users.updateRule = rule + GUARD;
    app.save(users);
  },
  (app) => {
    const users = app.findCollectionByNameOrId('users');
    for (const f of PUSHY_FIELDS) users.fields.removeByName(f);
    if (users.updateRule) users.updateRule = users.updateRule.replace(GUARD, '');
    app.save(users);
  },
);
