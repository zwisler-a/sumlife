/// <reference path="../pb_data/types.d.ts" />
// Web Push (T13, ACC-8): subscriptions, logging reminders at chosen times and the Monday summary "Deine Woche".
// Logic in lib/push.js (delivery), lib/pushSchedule.js (what is due), lib/pushCrypto.js (VAPID +
// RFC 8291 encryption in plain JS) and lib/pushMessages.js (German texts).

// Every minute: send the reminders / weekly summaries that are due in each subscriber's local time.
// Superusers can run it on demand with PocketBase's POST /api/crons/sumlife_push.
cronAdd('sumlife_push', '* * * * *', () => {
  const push = require(`${__hooks}/lib/push.js`);
  const report = push.runSchedule($app, Date.now());
  if (report.sent.length || report.failed.length || report.removed) {
    $app.logger().info('Push schedule run', 'report', JSON.stringify(report));
  }
});

// GET /api/sumlife/push/config → { enabled, public_key } (VAPID public key for subscribe()).
routerAdd(
  'GET',
  '/api/sumlife/push/config',
  (e) => {
    const push = require(`${__hooks}/lib/push.js`);
    const vapid = push.vapidConfig();
    return e.json(200, {
      enabled: vapid.enabled,
      public_key: vapid.enabled ? vapid.publicKeyB64 : '',
    });
  },
  $apis.requireAuth('users'),
);

// POST /api/sumlife/push/subscribe { endpoint, keys: { p256dh, auth }, tz } → 204.
// Also used to refresh the time zone of an existing subscription.
routerAdd(
  'POST',
  '/api/sumlife/push/subscribe',
  (e) => {
    const push = require(`${__hooks}/lib/push.js`);
    if (!push.vapidConfig().enabled) {
      throw new ApiError(503, push.ERRORS.not_configured, {
        code: new ValidationError('not_configured', push.ERRORS.not_configured),
      });
    }
    const checked = push.validateSubscription(e.requestInfo().body);
    if (checked.error) {
      throw new BadRequestError(push.ERRORS[checked.error], {
        code: new ValidationError(checked.error, push.ERRORS[checked.error]),
      });
    }
    push.upsertSubscription($app, e.auth.id, checked.value);
    return e.noContent(204);
  },
  $apis.requireAuth('users'),
);

// POST /api/sumlife/push/unsubscribe { endpoint } → 204 (also when nothing was stored).
routerAdd(
  'POST',
  '/api/sumlife/push/unsubscribe',
  (e) => {
    const push = require(`${__hooks}/lib/push.js`);
    const body = e.requestInfo().body || {};
    const endpoint = typeof body.endpoint === 'string' ? body.endpoint.trim() : '';
    if (!endpoint) {
      throw new BadRequestError(push.ERRORS.invalid_endpoint, {
        code: new ValidationError('invalid_endpoint', push.ERRORS.invalid_endpoint),
      });
    }
    push.removeSubscription($app, e.auth.id, endpoint);
    return e.noContent(204);
  },
  $apis.requireAuth('users'),
);

// POST /api/sumlife/push/test → { sent, failed }: test notification to all own devices.
routerAdd(
  'POST',
  '/api/sumlife/push/test',
  (e) => {
    const push = require(`${__hooks}/lib/push.js`);
    const result = push.sendTest($app, e.auth.id, Date.now());
    if (result.error) {
      throw new ApiError(503, push.ERRORS[result.error], {
        code: new ValidationError(result.error, push.ERRORS[result.error]),
      });
    }
    return e.json(200, result);
  },
  $apis.requireAuth('users'),
);

// Superuser-only: run the schedule for a given instant (operations + tests).
// Body: { now?: epoch ms, owner?: user id (only that user's subscriptions) } → the run report.
routerAdd(
  'POST',
  '/api/sumlife/admin/push/run',
  (e) => {
    const push = require(`${__hooks}/lib/push.js`);
    const body = e.requestInfo().body || {};
    const now = body.now === undefined || body.now === null ? Date.now() : Number(body.now);
    if (!isFinite(now) || now <= 0) throw new BadRequestError('Ungültiger Zeitpunkt.');
    const owner = typeof body.owner === 'string' ? body.owner : '';
    return e.json(200, push.runSchedule($app, now, owner));
  },
  $apis.requireSuperuserAuth(),
);
