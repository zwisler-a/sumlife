# ADR-0083: Switchable AI provider — Hermes Agent via Chat Completions, chat as JSON protocol

- Status: Accepted
- Date: 2026-12-19
- Task: hermes
- Deciders: owner (provider switch, Hermes settings, no function calling), agent (design)

## Context
The owner runs a dedicated Hermes Agent (`sumlife`, no tools) that speaks the OpenAI Chat
Completions API (`POST {HERMES_API_URL}/chat/completions`, non-streaming). Sumlife should be able
to use it instead of Gemini for every AI feature: photo, label, text logging and the Assistent.
Hermes enforces neither `response_format`/JSON schemas nor client-side function tools (tool calls
are not returned to the client). A call takes ~1–60 s. Errors: 401 (key), 429 (too many runs),
5xx, and `finish_reason` `error`, `cancelled` or `length`.

## Decision
- **Switch:** `AI_PROVIDER=gemini` (default, unchanged) or `hermes`. Hermes settings:
  `HERMES_API_URL`, `HERMES_API_KEY`, `HERMES_MODEL` (default `sumlife`), `HERMES_TIMEOUT_SECONDS`
  (default 120). Unknown values fall back to Gemini. `lib/config.js` `resolveAiSettings` reads
  them; `GET /api/sumlife/ping` shows `ai_provider`.
- **Mock:** `AI_MOCK=1` (provider-neutral) or `GEMINI_MOCK=1`, or the chosen provider is not
  configured (Hermes: URL or key empty). With Hermes the same fixtures are served in
  chat-completion format, so mock mode runs the Hermes parser too.
- **Provider layer = transport only.** `gemini.geminiSteps` and `sendGenerate` take a
  `transport` (`buildRequest`, `extractText`, `parseJson`, `prepareAttempt`, `retryTimeouts`);
  Gemini is the default. `lib/hermes.js` provides `HERMES_TRANSPORT`. Prompts, validation,
  normalisation, retries/backoff, error mapping, rate limits and catalog matching stay shared.
- **Photo/label/text with Hermes:** system = the Gemini system prompt plus "only one JSON object"
  and the response schema converted to plain JSON Schema; user = the same prompt (image as
  `data:` URL). The answer is parsed leniently (fences anywhere, the outermost `{…}` in prose)
  and validated by the existing validators.
- **Error mapping:** HTTP as with Gemini (401/403 → misconfigured, 400/404/413 → rejected,
  429/5xx/network → retry with backoff). `finish_reason` `error`/`cancelled` → unavailable (no
  retry), `content_filter` → blocked, `length` or invalid JSON → invalid output (one retry for
  photo/label/text, as with Gemini). **A timeout is not retried** (the retry would be as slow).
- **Sessions:** every attempt sends `X-Hermes-Session-Id: sumlife-<128-bit random hex>`, so no
  two requests (not even a retry) share Hermes history.
- **Chat with Hermes: one call, no tools, JSON reply.** The system prompt holds the data snapshot
  and this protocol: `{"reply": "<text>", "proposals": [...]}`, where each proposal is
  `{"type": "log" | "recipe" | "weight" | "recipe_portion" | "delete" | "update", ...}` with the
  arguments of the matching `propose_*` tool. The server runs every proposal through that tool,
  so the client receives exactly the shapes it already consumes (no client change). Invalid
  proposals are dropped and the reply gets a short note; no `reply` → the `proposalReply` text.
  Plain prose that is clearly not JSON is accepted as the reply; broken JSON → invalid output.
  The call runs inside the 70 s chat budget (ADR-0077), so the effective chat timeout is
  `min(HERMES_TIMEOUT_SECONDS, 70 s)` and stays below the app's 85 s timeout.
- **What the Hermes snapshot adds** (beyond ADR-0079's today/7 days/activity/weight/profile/
  recipes), standing in for the Gemini read tools, capped at 24 000 characters JSON:
  - `eintraege_vortage`: entries with ids and totals of the previous 2 days (corrections of
    yesterday's entries need the ids that `get_day` would return);
  - `naehrwerte_30_tage`: daily totals of the last 30 days (only logged days, as compact rows)
    plus averages (replaces `get_nutrition_summary` for "this month");
  - `aktivitaet_14_tage`: steps, active kcal and workouts of 14 days;
  - `gewicht.messungen_90_tage`: up to 60 measurements of 90 days;
  - `rezepte[].zutaten`: up to 10 ingredient names per recipe.
  If the JSON is too large, parts are dropped in this order: ingredients, weights down to 20,
  activity 14 days, 30 days of totals, previous days, recipes beyond 20.
  Not available with Hermes: food search (`search_foods`; the model estimates nutrients, the
  server still matches items to the catalog), days older than 30 and arbitrary ranges. The
  prompt tells the model to say so and point to Verlauf/Auswertung.

## Alternatives considered
- Separate Hermes copies of prompts/validators — would drift from Gemini; only the wire format
  differs.
- OpenAI `tools` / `response_format` — Hermes does not support client tools or enforce schemas.
- Multi-call chat with a text "tool request" protocol — every Hermes call is an agent run of up
  to a minute; two calls would blow the chat budget (see ADR-0079).
- A separate `HERMES_CHAT_MODEL` — not needed: the Hermes agent decides its model.

## Consequences
- Switching provider is an env change and a restart; Gemini behaviour and its tests are
  unchanged.
- The Hermes chat answers only from the snapshot: questions about older periods or the food
  database get "dazu habe ich keine Daten" instead of a tool call.
- The Hermes prompt is a few kB larger than with Gemini (bounded by the snapshot cap).
- HEIC/HEIF photos are passed through as `data:image/heic`; whether Hermes' model accepts them
  depends on the model (the web app sends JPEG after downscaling).
