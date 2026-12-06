# ADR-0072: Send `thinkingLevel: low` and allow 60 s per Gemini request

- Status: Accepted
- Date: 2026-12-06
- Task: POST-BUILD
- Deciders: agent (owner-reported production error)

## Context
After switching to `gemini-3.6-flash` (ADR-0071), a text request failed three times in a row with
`network: … context deadline exceeded`. Gemini 3.x models think before answering, and Google
documents the default level for 3.6 Flash as "medium". Our 30 s timeout came from the 2.5 era and
was too short. Thinking tokens also count against `maxOutputTokens`, so a long thought could cut off
the JSON answer (https://aistudio.google.com/docs/thinking.md?generate-content=true).

## Decision
- `generationConfig.thinkingConfig.thinkingLevel` defaults to `low`. `low` is supported by both 3.6
  and 3.8 Flash; `minimal` would return 400 on 3.8. `GEMINI_THINKING_LEVEL` overrides it.
- The per-request timeout is 60 s (was 30 s).
- `maxOutputTokens` is 8192 (was 4096), leaving room for thinking plus the answer.

## Alternatives considered
- `minimal`: fastest, but it breaks if the owner switches to `gemini-3.8-flash`, and it estimates
  mixed meals less carefully.
- Only raise the timeout: three retries at medium thinking could keep the user waiting minutes.

## Consequences
- The worst case is 3 × 60 s plus backoff for an unreachable API. The web client waits for the
  server (no client timeout), and the offline queue keeps photos.
- If answers get worse, the owner can try `GEMINI_THINKING_LEVEL=medium` without a rebuild.
