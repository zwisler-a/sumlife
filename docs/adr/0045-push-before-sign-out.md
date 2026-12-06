# ADR-0045: Push pending changes before sign-out; confirm only what is still unsynced

- Status: Accepted
- Date: 2026-12-06
- Task: INT-SIGNOUT-2
- Deciders: agent

## Context
An explicit sign-out deletes all local Sumlife databases (ADR-0044), so unsynced log, weight and
water entries and queued AI photos are lost. Settings → Abmelden already asked "Trotzdem
abmelden?" when unsynced changes existed, but it counted them right away: a change made seconds
before (push debounce still running) or a push that had failed once but would succeed now also
triggered the warning, and the user had no way to get the data out except cancelling and waiting.

## Decision
Before signing out, Settings calls `SessionManager.pushAndCountUnsynced()`: when anything is
unsynced it runs a push through the sync engine, waits at most 5 s, and then counts dirty records
plus unfinished AI queue items again. If the count is 0 the user is signed out without a dialog;
otherwise the existing confirmation ("… Beim Abmelden werden sie gelöscht.", buttons "Abbrechen" /
"Abmelden und löschen") appears with the remaining count. Offline, the push is skipped and the
dialog appears at once. AI queue items are not processed here (they need the AI call), so they
always need confirmation.

## Alternatives considered
- Refuse sign-out entirely while changes are unsynced — a user who wants to hand the device over or
  whose server is gone could never sign out; a confirmed, explicit loss is the better trade-off.
- Wait for the push without a time limit — a hanging request would freeze the button.
- Keep the database after sign-out — the next person on the device would see the data (ADR-0044).

## Consequences
Signing out online with fresh changes uploads them first, so the warning only appears for data
that really cannot be saved. Sign-out can take up to 5 s longer when the server is slow; the
button shows a spinner meanwhile. `signOut()` itself still does not check; callers must use
`pushAndCountUnsynced()` first.
