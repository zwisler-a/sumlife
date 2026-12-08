# ADR-0078: The chat thinks "minimal" and does not retry timed-out calls

- Status: Accepted
- Date: 2026-12-08
- Task: POST-BUILD
- Deciders: agent (owner-reported production error)

## Context
After ADR-0077, the production chat still failed:

`Gemini chat failed … attempts 2, code unavailable, detail network: … context deadline exceeded`

Both calls ran out of time:
- The first call hit its 40 s timeout.
- The retry got only the rest of the 70 s budget and timed out too.

A single chat call with 13 tool declarations at thinkingLevel "low" can take more than 40 s.
Splitting the budget across a timeout and a retry just made both calls too short.

## Decision
- **Thinking level:** the chat uses `minimal` by default (env `GEMINI_CHAT_THINKING_LEVEL`).
  - The chat mostly picks tools and phrases their results, so it needs little reasoning.
  - Photo and text analysis keep `low` (ADR-0072).
  - If the model answers 400 with a message about thinking (e.g. 3.8 Flash has no `minimal`),
    the same round is sent once more with `low`.
- **No retry after a timeout:** within a time budget, a call that timed out is not retried.
  429 and 5xx errors are still retried, because they fail fast.
- **Longer calls:** one call may use up to 55 s of the 70 s budget (was 40 s).
- **Model:** `GEMINI_CHAT_MODEL` can point the chat to a faster model without changing photo or
  text analysis.
- **Logging:** failure logs now include the round, the elapsed ms and the thinking level.

## Consequences
- Answers to complex questions may be a little less thorough. The data itself still comes from
  the tools.
- A very slow model fails once, after up to 55 s, instead of twice. The log shows where the time
  went.
