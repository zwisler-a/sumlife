/// <reference path="../../../server/pb_data/types.d.ts" />
// e2e only (applied by e2e/scripts/start-pocketbase.mjs unless E2E_RATE_LIMITS=prod): the whole
// suite talks to one PocketBase from 127.0.0.1 and logs in far more often than the production
// limits allow (server/pb_migrations/1797000000_t18_rate_limits.js, ADR-0041). The limits
// themselves are tested in e2e/rate-limit.spec.ts against a separate PocketBase.
migrate(
  (app) => {
    const settings = app.settings();
    settings.rateLimits.enabled = false;
    app.save(settings);
  },
  (app) => {
    const settings = app.settings();
    settings.rateLimits.enabled = true;
    app.save(settings);
  },
);
