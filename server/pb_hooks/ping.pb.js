/// <reference path="../pb_data/types.d.ts" />
// Example custom route: GET /api/sumlife/ping (auth required). Pattern for later routes:
// - prefix /api/sumlife, $apis.requireAuth(), German error messages
// - shared code via require(`${__hooks}/lib/...`) inside the handler

routerAdd(
  'GET',
  '/api/sumlife/ping',
  (e) => {
    const config = require(`${__hooks}/lib/config.js`);
    return e.json(200, {
      ok: true,
      user: e.auth.id,
      time: new Date().toISOString(),
      gemini_mock: config.geminiMockEnabled(),
    });
  },
  $apis.requireAuth(),
);
