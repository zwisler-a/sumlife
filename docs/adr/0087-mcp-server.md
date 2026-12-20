# ADR-0087: Built-in MCP server for AI agents, per-user access tokens

- Status: Accepted
- Date: 2026-12-20
- Task: mcp
- Deciders: owner (an LLM agent such as Hermes Agent should read and write the diary), agent (design)

## Context
The owner wants an LLM agent (Hermes Agent) to work with the data in Sumlife: read the diary,
targets, weight and activity, and log food. Agents speak the Model Context Protocol (MCP) natively
(Hermes: `mcp_servers` with `url` + `headers`), so a plain REST API would need an adapter on the
agent side. PocketBase hooks run in goja (no Node, no MCP SDK) and the app is offline-first:
everything the server writes must sync to the devices like a write from the app.

## Decision
- **MCP, built in, Streamable HTTP.** `POST /api/sumlife/mcp` takes one JSON-RPC message and
  answers with one `application/json` response (no SSE stream, allowed by the 2025-06-18 and
  2025-11-25 transport spec). Notifications and client responses → `202` without body.
  `GET`/`DELETE` → `405`. Stateless: no `Mcp-Session-Id`. Batches are rejected (removed from the
  spec in 2025-06-18). Protocol versions `2025-11-25`, `2025-06-18`, `2025-03-26`; an unknown
  requested version gets the newest; an unsupported `MCP-Protocol-Version` header → `400`.
  Methods: `initialize` (capabilities `{tools: {listChanged: false}}`, `serverInfo`, German +
  English `instructions` describing data model and units), `ping`, `tools/list`, `tools/call`,
  empty `resources/list`/`prompts/list`. Unknown method `-32601`, unknown tool `-32602`, parse
  error `-32700` (HTTP 400). Tool results: `content: [{type: 'text', text: JSON}]` plus the same
  object as `structuredContent`; tool failures (bad arguments, not found, read-only token) are
  `isError: true` results with a German message the model can act on.
- **Origin check:** requests without `Origin` (agents, CLIs) pass; browser requests only from the
  PocketBase Application URL, the request's own host, or `MCP_ALLOWED_ORIGINS` → else `403`
  (DNS-rebinding protection from the transport spec).
- **Auth = personal access tokens, nothing else.** New server-only collection `api_tokens`
  (migration `1797400000_mcp_api_tokens.js`): `user` (cascade delete), `name`, `token_hash`
  (hex SHA-256, hidden, unique index), `prefix` (display), `scope` `read|write`, `tz`, `last_used`,
  autodates; every API rule `null`, not synced, not exported. Tokens are `sl_pat_` + 48 random
  alphanumerics (~285 bits); the plaintext is returned once by the create route. The endpoint reads
  only `Authorization: Bearer sl_pat_…`, looks the hash up through the unique index and compares
  once more with `$security.equal`; a PocketBase JWT never matches the format and gets `401` with
  `WWW-Authenticate: Bearer`. A token stops working when revoked (deleted) or its user is gone.
  `last_used` is written at most once a minute.
- **Token routes (PocketBase user auth):** `GET/POST /api/sumlife/mcp-tokens`,
  `DELETE /api/sumlife/mcp-tokens/{id}`; at most 20 tokens per user. UI: Einstellungen →
  "KI-Zugang (MCP)" shows the endpoint (`origin + /api/sumlife/mcp`), creates a token with name and
  scope (shown once, copy button), lists tokens with last use and revokes them. The browser's time
  zone is stored with the token; dates in the tools are local dates in that zone (fallback
  Europe/Berlin).
- **Rate limits:** per token `MCP_RATE_LIMIT_PER_MINUTE` (default 120, the AI routes' fixed-window
  limiter, `429` + `Retry-After`) and a per-IP PocketBase rule for `/api/sumlife/mcp`
  (300/min, added by the migration next to ADR-0041's rules). Body limit 256 KB.
- **Tools** (read: every token; write: `write` scope only — hidden from `tools/list` and refused
  in `tools/call` for read tokens): `get_profile`, `get_day`, `get_summary`, `list_entries`,
  `search_foods`, `list_templates`, `get_weights`, `get_activity`; write: `log_entries`,
  `log_template`, `update_entry`, `delete_entries`, `log_weight`. No recipe tools (recipes are
  being removed). Read tools reuse the chat assistant's tools and loaders (`lib/chat.js`
  `executeTool`, exported `pocketbaseLoaders`); `list_entries`/`search_foods`/`list_templates`
  are MCP-specific because they need ids and full nutrients.
- **Writes are app writes.** Records are built by 1:1 ports of the web app's builders
  (`buildFoodEntry`, `aiFoodFields`/`buildAiEntry`, `entriesFromTemplate`, the chat update
  scaling, `nextModifiedAt`), checked against `@sumlife/shared` and its zod schemas in
  `server/tests/mcp.test.ts`: client-format id, `owner`, `deleted: false`,
  `modified_at` = now (updates: strictly newer than the stored one), nutrient snapshot of the eaten
  amount. Food-id items link the food; free items (name + grams + nutrients per 100) get an own
  `ai` food reused by name, like the AI review. Entries use input method `text` (grouped on Heute
  like an assistant/text entry, ADR-0075). Deletes are soft deletes (tombstone). Multi-record
  writes run in one transaction after all items are validated. `$app.save` stamps `updated` and
  fires realtime events, so devices get the change through the normal pull/realtime sync.
- **Limits:** ranges ≤ 92 days (weights ≤ 366), `list_entries` ≤ 500 entries (`truncated`),
  search ≤ 25 results, ≤ 20 items per `log_entries`, ≤ 50 ids per `delete_entries`, write dates
  from 366 days back to 7 days ahead, ≤ 5000 g per item.

## Alternatives considered
- Plain REST API for the agent — would need a wrapper or custom tool code in every agent; MCP is
  what Hermes and other clients consume directly.
- Separate MCP sidecar (Node, official SDK) — another container, another auth path to the data,
  and writes would bypass the hooks' builders; the protocol subset needed is small enough for goja.
- Accepting PocketBase auth tokens — they expire, carry full account rights and would let a
  leaked browser session drive the agent endpoint; PATs are scoped, named and revocable.
- SSE responses / sessions — not needed for request/response tools; stateless JSON keeps the
  hook simple and works behind any proxy.
- Write tools as proposals the user confirms (like the chat, ADR-0076) — the agent acts outside
  the app; the read/write scope is the user's explicit consent instead.

## Consequences
- A write token is as powerful as the user for diary entries, weights and own AI foods; the UI
  warns and tokens can be revoked at any time. Profile, targets and recipes are not writable.
- MCP-written entries look like text-logged entries; there is no "logged by agent" marker.
- Tokens are not part of the data export; deleting the account deletes them (cascade).
- The record builders in `lib/mcp.js` duplicate shared TS logic; the parity tests must be kept
  when the shared builders change.
