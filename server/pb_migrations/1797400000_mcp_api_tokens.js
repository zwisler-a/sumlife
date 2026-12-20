/// <reference path="../pb_data/types.d.ts" />
// KI-Zugang (MCP, ADR-0087): personal access tokens for the built-in MCP server
// (POST /api/sumlife/mcp). Only a SHA-256 hash of each token is stored; the plaintext is shown
// once when the token is created. The collection is server-only: every API rule is null, so
// users cannot read or write it through the records API (only superusers and the hooks in
// mcp.pb.js can). It is not a synced collection.
//
// Also adds a per-IP rate limit rule for the MCP endpoint next to the existing ones
// (1797000000_t18_rate_limits.js); the hook adds a per-token limit on top.

const MCP_RULE = { label: '/api/sumlife/mcp', maxRequests: 300, duration: 60, audience: '' };

migrate(
  (app) => {
    const users = app.findCollectionByNameOrId('users');
    const tokens = new Collection({
      type: 'base',
      name: 'api_tokens',
      listRule: null,
      viewRule: null,
      createRule: null,
      updateRule: null,
      deleteRule: null,
      fields: [
        {
          type: 'relation',
          name: 'user',
          required: true,
          collectionId: users.id,
          maxSelect: 1,
          cascadeDelete: true,
        },
        { type: 'text', name: 'name', required: true, max: 60 },
        // hex SHA-256 of the token; hidden so it never appears in API responses
        { type: 'text', name: 'token_hash', required: true, hidden: true, min: 64, max: 64 },
        // first characters of the token, shown in the list so the user can tell tokens apart
        { type: 'text', name: 'prefix', max: 32 },
        { type: 'select', name: 'scope', required: true, values: ['read', 'write'], maxSelect: 1 },
        // IANA time zone of the device that created the token; dates of the tools use it
        { type: 'text', name: 'tz', max: 100 },
        { type: 'date', name: 'last_used' },
        { type: 'autodate', name: 'created', onCreate: true, onUpdate: false },
        { type: 'autodate', name: 'updated', onCreate: true, onUpdate: true },
      ],
      indexes: [
        'CREATE UNIQUE INDEX idx_api_tokens_hash ON api_tokens (token_hash)',
        'CREATE INDEX idx_api_tokens_user ON api_tokens (user)',
      ],
    });
    app.save(tokens);

    const settings = app.settings();
    const rules = (settings.rateLimits.rules || []).filter((r) => r.label !== MCP_RULE.label);
    rules.push(MCP_RULE);
    settings.rateLimits.rules = rules;
    app.save(settings);
  },
  (app) => {
    try {
      app.delete(app.findCollectionByNameOrId('api_tokens'));
    } catch {
      // already gone
    }
    const settings = app.settings();
    settings.rateLimits.rules = (settings.rateLimits.rules || []).filter(
      (r) => r.label !== MCP_RULE.label,
    );
    app.save(settings);
  },
);
