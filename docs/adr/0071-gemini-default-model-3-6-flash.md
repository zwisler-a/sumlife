# ADR-0071: Default to `gemini-3.6-flash` and log Google's error message

- Status: Accepted
- Date: 2026-12-06
- Task: POST-BUILD
- Deciders: agent (owner-reported production error)
- Supersedes: the default-model part of ADR-0019

## Context
In production every AI request failed with `Gemini request failed … code: rejected, detail: http 404`.
ADR-0019 chose `gemini-2.5-flash`, which Google shut down on 2026-12-01
(https://ai.google.dev/gemini-api/docs/deprecations). The log only said "http 404", so the cause
wasn't visible without reproducing the call.

## Decision
- The default model is now `gemini-3.6-flash`. It is a stable Flash model, on the free Standard tier,
  with image input and structured JSON output documented
  (https://aistudio.google.com/docs/models/gemini-3.6-flash). `GEMINI_MODEL` still overrides it.
- For non-200 answers, the logged `detail` becomes `http <status>: <error.message>` from Google's
  JSON body, cut to 300 characters. The body never contains the API key.

## Alternatives considered
- `gemini-flash-latest` (alias): it never 404s, but its target changes on Google's schedule with
  two weeks' notice. That could break the structured-output prompts without any change on our side.
- `gemini-3.8-flash`: newer, but at decision time its docs didn't confirm image input and
  structured output.

## Consequences
- Pulling a new image fixes existing deployments. Setting `GEMINI_MODEL=gemini-3.6-flash` and
  restarting fixes them without a rebuild.
- The next model retirement explains itself in the logs (`http 404: models/… is not found`).
