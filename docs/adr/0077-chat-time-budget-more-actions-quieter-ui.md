# ADR-0077: Chat time budget and more confirmed actions; quieter header and calmer layout

- Status: Accepted
- Date: 2026-12-07
- Task: POST-BUILD
- Deciders: owner (requested), agent (design)

## Context
The owner reported three problems:
- The assistant (ADR-0076) sometimes timed out.
- The assistant could not do some things the owner asked for.
- The "Synchronisiert" indicator was too prominent, and the layout should look more harmonious,
  with data shown more clearly.

The timeouts followed from the design:
- Each Gemini call could take 60 s, plus up to 2 retries.
- A chat could make up to 6 calls.
- So a single answer could take many minutes, while proxies and users give up after 60–100 s.

## Decision
**Time budget (server):**
- One chat answer gets 70 s in total.
- `sendGenerate` takes an optional deadline. Each attempt's HTTP timeout is cut to what is left,
  at most 40 s per call. No attempt or retry starts with less than 8 s left.
- Below 25 s left, or in the last round, the request is sent with `functionCallingConfig.mode`
  `NONE`. The model must then answer with what it already has, instead of failing with "too
  many tool rounds".
- If a later call fails, proposals already made are still returned with a short fallback text.
- The prompt asks the model to call all needed tools in one step.

**Time budget (client):**
- The chat aborts after 85 s and shows "Das hat zu lange gedauert" with "Erneut senden".

**More actions, still confirmed by the user:**
- New proposal tools: `propose_weight`, `propose_recipe_portion` (id from `list_recipes`),
  `propose_delete_entries` and `propose_update_entries` (ids from `get_day`).
- `get_day` and `list_recipes` now return ids.
- The server checks that every id belongs to the user and is not deleted.
- The client applies a proposal through the local repository, like a manual change:
  - weight: a manual measurement
  - recipe portion: `logRecipePortion`
  - delete: soft delete
  - update: grams, quantity and nutrients scaled by the same factor
- Settings and workouts are not changed by the assistant. The prompt tells it to point to
  Einstellungen instead.
- Up to 5 proposals per answer.
- `chatResponseSchema` drops proposal types it does not know instead of failing, so an older
  cached app keeps working with a newer server.

**Quieter UI:**
- The sync indicator shows only a small dot while everything is synced. The label stays for
  screen readers and as a tooltip. Text still appears for offline, pending and error.
- Tagesbilanz:
  - The duplicate "Ziel" tile is gone.
  - The eaten kcal is prominent ("1.265 von 2.000 kcal gegessen").
  - The macro bars are stacked with their values on one line.
  - Active kcal is one line in the activity colour.
- Entry rows on Heute:
  - Names wrap to two lines instead of being cut.
  - kcal values line up, with the expand arrow at the far right.
  - The entry count is shown only on wider screens.
- Tips list what needs attention first.
- Activity tiles show the value large and the unit small below, in one row.
- Fortschritt:
  - An odd last summary tile spans the row.
  - The week table puts "kcal" in the column headers, drops the "Gesamt" column when no source
    reports totals, and fits a phone without scrolling sideways.

## Consequences
- A slow model gives a shorter answer instead of none. Very complex questions may get a less
  thorough answer.
- Tests that read the week table now expect plain numbers ("1.500") in the kcal cells.
