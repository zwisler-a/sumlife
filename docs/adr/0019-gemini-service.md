# ADR-0019: Gemini service design: transport-level mock, shared retry core, in-memory images

- Status: Accepted (default model superseded by ADR-0071)
- Date: 2026-12-06
- Task: T05
- Deciders: agent

## Context
T05 builds `/api/sumlife/ai/{photo,label,text}` without any Gemini API key (ADR-0005). Route tests
must cover malformed model output and 429 handling in mock mode. The same prompts and validation
are needed in the PocketBase JSVM (synchronous `$http.send`) and in Node (`pnpm eval:photos`, live
smoke test). Photos must never be stored, and the free-tier quota is shared by the household.

## Decision
- **One library, two drivers.** `server/pb_hooks/lib/gemini.js` is plain CommonJS with no JSVM
  globals at load time. The request → retry → validate flow is a generator (`geminiSteps`) that
  yields `send`/`sleep` actions; `runGemini` drives it synchronously in the hook,
  `scripts/eval-photos-lib.mjs` drives it with `fetch` in Node. Hook-only code
  (`handleAiRequest`) uses the JSVM globals lazily.
- **Mock replaces only the transport.** With `GEMINI_MOCK=1` or no key, a fake `send` returns
  Gemini-shaped responses built from `fixtures/ai/*.json` (raw model output), so parsing,
  validation, retries and catalog matching run exactly as in live mode. Fixture choice: text by
  token overlap with the fixture's `input`/`keywords`, images by a byte fingerprint (same photo → same
  meal). In mock mode only, the headers `X-Sumlife-Mock-Scenario`
  (`malformed`, `invalid`, `malformed_once`, `rate_limit`, `rate_limit_once`, `server_error`,
  `blocked`) and `X-Sumlife-Mock-Fixture` (fixture name) select failures/fixtures for tests and UI
  development. They are ignored when a key is configured.
- **Model & config.** Default model `gemini-2.5-flash` (stable Flash at build time), override with
  `GEMINI_MODEL`; `GEMINI_API_BASE` overrides the endpoint (used by the e2e fake server). The key is
  sent in the `x-goog-api-key` header, never in the URL. `responseMimeType: application/json` +
  `responseSchema`; the meal schema omits kJ (derived server-side), the label schema includes it.
- **Retries.** Up to 3 transport attempts on 429/5xx/network errors, delay = `Retry-After` or
  1 s · 2ⁿ, capped at 8 s; 30 s timeout per call. Output that fails validation is retried once.
  400/404/413 → 422 `rejected`, 401/403 → 500 `misconfigured`, no retry.
- **Errors** use PocketBase's error shape `{ status, message, data: { code } }` with German
  messages: 400 `no_image`/`empty_text`/`text_too_long`, 413 `image_too_large` (data:
  `max_bytes`, `max_edge_px: 1600` as the downscale hint), 415 `unsupported_image`, 422 `blocked`,
  429 `rate_limited` (Gemini) / `local_rate_limit` (ours), 502 `invalid_output`, 503 `unavailable`.
  429 responses carry `Retry-After`.
- **Local rate limit:** 10 AI requests per user per minute (fixed window in `$app.store()`,
  in-memory, `AI_RATE_LIMIT_PER_MINUTE` overrides) to protect the shared free-tier quota.
- **Images stay in memory.** Upload limit 8 MB (checked from Content-Length and file size), route
  `bodyLimit` 16 MB — below Go's 32 MB multipart in-memory threshold, so file parts are never spooled
  to a temp file. Type is sniffed from magic bytes (JPEG, PNG, WebP, HEIC/HEIF); base64 is done in
  JS (the JSVM has no `btoa`). Nothing is logged except kind, error code and latency.
- **Validation is lenient per item:** numbers may be numeric strings (decimal comma), kJ↔kcal are
  completed, sugar ≤ carbs and saturates ≤ fat are clamped, impossible values (> 100 g/100 g,
  > 950 kcal/100 g, grams ≤ 0 or > 5 kg) drop that item; the answer is invalid only if its shape is
  wrong or every item was dropped. An empty `items` list is valid (nothing edible recognised).
- **Catalog matching** sets `matched_food_id` only (AI nutrients are kept; the UI decides). Candidates
  come from `foods` (global + own, not deleted) via `search_text ~` queries for the folded full name
  and token prefixes; a token-overlap F-score with German plural/compound handling picks the best
  match ≥ 0.6, own foods win ties. When T04's search library lands, matching may switch to it.
- **Tests for hook libraries** live in a new workspace package `server/` (`@sumlife/server`, no
  `"type": "module"` so the CommonJS hook files load in Node), tests in `server/tests/`.

## Alternatives considered
- Mock at the route level (return fixtures directly) — would leave retry/validation untested in
  mock mode and could not simulate malformed output or 429.
- Fake Gemini HTTP server for the shared e2e PocketBase — needs an extra process in every run and in
  the Docker e2e; kept only for one e2e block that starts its own PocketBase to test the live path.
- Separate Node implementation for the eval script — duplicated prompts/validation would drift.
- Strict validation (reject the whole answer for one bad item) — worse UX for a confirm-first flow.

## Consequences
Prompt and portion quality remain unverified until the owner adds a key and runs
`pnpm eval:photos` (docs/human-verification.md). Worst-case latency on a persistently failing
Gemini is ~3 × 30 s; T11 should show progress and allow cancel. The rate limit resets on restart and
is per process (fine for one container). T11 consumes the error `data.code` values.
