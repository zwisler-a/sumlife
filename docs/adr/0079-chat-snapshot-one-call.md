# ADR-0079: Send the current data with the first chat call; no extra round after proposals

- Status: Accepted
- Date: 2026-12-08
- Task: POST-BUILD
- Deciders: agent (owner-reported production error)

## Context
Even with thinking "minimal" (ADR-0078), a production chat failed with this log line:

`detail deadline, round 2, ms 62523, attempts 2`

Each Gemini call took about 30 s:
- Round 0 read data with a tool.
- Round 1 read more data, or wrote a proposal.
- Round 2 would have phrased the answer, but the 70 s budget was gone.

The bottleneck is the number of sequential model calls, not the per-call limit.

## Decision
- **Snapshot:** before the first call, the server reads what most questions need and puts it
  into the system prompt as compact JSON. Each part is optional; a failing loader leaves it out.
  - today's entries (with ids), totals and target
  - the last 7 days per day
  - activity and workouts of the last 7 days
  - weight (latest value, change over 30 days)
  - profile and targets
  - recipes (id, name, servings, kcal per serving)

  The prompt tells the model to answer from this data without tools. Tools remain for other
  days and ranges, food search and proposals.
- **No extra round after proposals:** when a model turn contains only `propose_*` calls and all
  of them are accepted, the loop ends.
  - The reply is the text the model wrote alongside the calls (the prompt asks for it).
  - Without such text, the server writes a short German summary per proposal (`proposalReply`).
  - A rejected proposal (tool error) still goes back to the model so it can correct it.
- **Logging:** every chat log line includes `timings`, the duration of each model call in ms.

## Consequences
- Typical questions and entries now need one model call; corrections on other days need two.
- The prompt grows by a few kilobytes. That is negligible next to the time saved per round.
- If single calls stay around 30 s, the model or the connection is slow. `GEMINI_CHAT_MODEL`
  can select a faster model for the chat (ADR-0078).
