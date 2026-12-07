# ADR-0076: Chat assistant ("Assistent") with tools and confirmed proposals

- Status: Accepted
- Date: 2026-12-07
- Task: POST-BUILD
- Deciders: owner (requested), agent (design)

## Context
The owner wants to talk to the app in a chat. They want to ask for evaluations ("Wie habe ich
mich diese Woche ernährt?"), ask about training, log complex meals in free text and get recipes
when cooking. The answers must use the user's real data. Nothing may be written without the user
seeing it first, and the app stays local-first and private.

## Decision
- **Route and UI:** new page `/assistent`, linked from the header ("💬 Assistent"). It has example
  questions, a text field with voice input, and "Neuer Chat".
- **Server:** `POST /api/sumlife/ai/chat` (`server/pb_hooks/chat.pb.js`, logic in `lib/chat.js`)
  runs a Gemini **function-calling** loop, with at most 5 tool rounds. The model turn's parts are
  echoed back unchanged, so thought signatures survive.
- **Read tools:** `get_day`, `get_nutrition_summary`, `get_activity`, `get_weight`, `get_profile`,
  `list_recipes` and `search_foods`.
  - Every query is scoped to the signed-in user (`owner = {:o}`).
  - Ranges are clamped: 92 days for nutrition and activity, 366 days for weight.
  - Summaries reuse the share-report math (`buildReport`, targets, activity bonus).
- **Write tools only propose:** `propose_log_entries` and `propose_recipe` return a preview. The
  server never writes. The client shows the proposal as a card, and the user saves it:
  - Entries go through the regular AI review (editable amounts, input method `text`), so they
    form one group on Heute (ADR-0075).
  - Recipes are saved with `saveRecipe` after the foods are resolved like an AI review.
  - This keeps all writes in the local-first sync path and makes a wrong guess harmless.
- **No server-side history:**
  - The conversation lives in `sessionStorage` per user. It is gone when the tab or app closes.
  - Each request sends the last ≤30 messages (≤2000 characters each). The time zone also goes
    along, so dates like "gestern" are correct.
  - The server logs no message text, only counts, rounds and duration.
- **Keine Zahlen:** in no-numbers mode the system prompt forbids numbers, and recipe cards hide
  kcal.
- **Limits and errors:** the per-user AI rate limit is shared with photo and text. Gemini errors
  map to the same error codes and German messages as the other AI routes. A failed turn shows
  "Erneut senden".
- **Mock:** with `GEMINI_MOCK=1` (or no key), a scripted transport picks one tool by keyword and
  phrases the tool result. Unit and e2e tests run against it.

## Consequences
- Data the model needs (summaries, entries, recipes) is sent to Google Gemini. The page says so.
- Answers can only be as good as the model and the tools. New questions may need new tools.
- No chat history across devices. This is acceptable for a private assistant and avoids storing
  free text on the server.
