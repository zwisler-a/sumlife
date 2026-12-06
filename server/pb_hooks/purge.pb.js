/// <reference path="../pb_data/types.d.ts" />
// Purges soft-deleted records of synced collections after 30 days (daily at 03:30 server time).

cronAdd('sumlife_purge_deleted', '30 3 * * *', () => {
  const sync = require(`${__hooks}/lib/sync.js`);
  const result = sync.purgeDeleted($app, sync.PURGE_AFTER_DAYS);
  $app.logger().info('Purged soft-deleted records', 'result', JSON.stringify(result));
});

// Superuser-only manual trigger (operations + tests). Query: older_than_days (default 30).
routerAdd(
  'POST',
  '/api/sumlife/admin/purge-deleted',
  (e) => {
    const sync = require(`${__hooks}/lib/sync.js`);
    const raw = e.request.url.query().get('older_than_days');
    const days = raw === '' ? sync.PURGE_AFTER_DAYS : Number(raw);
    if (!isFinite(days) || days < 0) {
      throw new BadRequestError('Ungültiger Wert für older_than_days.');
    }
    return e.json(200, { removed: sync.purgeDeleted($app, days) });
  },
  $apis.requireSuperuserAuth(),
);
