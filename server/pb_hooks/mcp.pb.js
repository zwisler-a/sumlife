/// <reference path="../pb_data/types.d.ts" />
// KI-Zugang (MCP, ADR-0087): built-in MCP server for LLM agents (Streamable HTTP transport,
// every POST answered with one JSON response, no SSE stream).
//   POST /api/sumlife/mcp                  JSON-RPC; Authorization: Bearer <access token>
//   GET|DELETE /api/sumlife/mcp            405 (no server-initiated stream, stateless)
//   GET    /api/sumlife/mcp-tokens          own tokens (auth)
//   POST   /api/sumlife/mcp-tokens          { name, scope: read|write, tz? } → token shown once
//   DELETE /api/sumlife/mcp-tokens/{id}     revoke
// Logic in lib/mcp.js (protocol + tools) and lib/mcpServer.js (tokens + PocketBase data).
// The MCP route ignores PocketBase auth: only access tokens are accepted there.

routerAdd(
  'POST',
  '/api/sumlife/mcp',
  (e) => require(`${__hooks}/lib/mcpServer.js`).handleMcpPost(e),
  $apis.bodyLimit(256 * 1024),
);

routerAdd('GET', '/api/sumlife/mcp', (e) => {
  e.response.header().set('Allow', 'POST');
  return e.json(405, { message: 'Method Not Allowed: this MCP server only answers POST.' });
});

routerAdd('DELETE', '/api/sumlife/mcp', (e) => {
  e.response.header().set('Allow', 'POST');
  return e.json(405, { message: 'Method Not Allowed: the MCP server keeps no sessions.' });
});

routerAdd(
  'GET',
  '/api/sumlife/mcp-tokens',
  (e) => {
    const server = require(`${__hooks}/lib/mcpServer.js`);
    e.response.header().set('Cache-Control', 'no-store');
    return e.json(200, { tokens: server.listTokens($app, e.auth.id) });
  },
  $apis.requireAuth('users'),
);

routerAdd(
  'POST',
  '/api/sumlife/mcp-tokens',
  (e) => {
    const server = require(`${__hooks}/lib/mcpServer.js`);
    const mcp = require(`${__hooks}/lib/mcp.js`);
    const result = server.createToken($app, e.auth.id, e.requestInfo().body);
    if (!result.ok) {
      const message = mcp.TOKEN_ERRORS[result.code];
      throw new BadRequestError(message, {
        [result.field]: new ValidationError(result.code, message),
      });
    }
    e.response.header().set('Cache-Control', 'no-store');
    return e.json(200, result.value);
  },
  $apis.requireAuth('users'),
);

routerAdd(
  'DELETE',
  '/api/sumlife/mcp-tokens/{id}',
  (e) => {
    const server = require(`${__hooks}/lib/mcpServer.js`);
    const id = String(e.request.pathValue('id') || '');
    if (!server.revokeToken($app, e.auth.id, id)) {
      throw new NotFoundError('Dieses Token gibt es nicht.');
    }
    return e.noContent(204);
  },
  $apis.requireAuth('users'),
);
