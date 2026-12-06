# ADR-0059: Push pending changes before a server-built export; name what is still missing

- Status: Accepted
- Date: 2026-12-06
- Task: INT-EXPORT-SYNC (integrator fix pass, verify flakiness)
- Deciders: agent

## Context
The data export (ACC-5, ADR-0025) is built on the server (`GET /api/sumlife/export`), but the app
is local-first (ADR-0004): a change is saved to IndexedDB first and pushed shortly after. The
export button fetched the file right away, so a change made seconds earlier, or one whose push
was slow or had failed once, was left out without a word. `pnpm verify` showed this as a flaky
full-journey test: the exported `weight_entries` held `[72.5]` instead of `[72.1, 72.5]`. Konto &
Daten already showed "{count} Änderungen sind noch nicht synchronisiert und fehlen im Export",
but only while the sync status reported them, and it asked the user to wait.

## Decision
- `exportData()` first calls `SessionManager.pushAndCountDirty()`: when dirty records exist it
  runs a push through the sync engine (`engine.push()`, which queues behind a push already in
  flight), waits at most 10 s, and counts the dirty records again. Then it downloads the export.
- If records are still dirty (push failed, timed out, or the server is unreachable while the
  browser is online), the download still happens and Konto & Daten shows a lasting warning:
  "Export heruntergeladen, aber {count} Änderungen ließen sich nicht synchronisieren und fehlen
  darin." instead of the success toast. Fully offline, the export request itself fails with the
  existing "Für den Export brauchst du eine Internetverbindung."
- Unfinished AI queue items are not counted: they are not records yet and would not be in a
  local export either.
- The pending hint now says the export uploads the changes first.
- The full-journey test keeps its wait for the weight to reach the server; a new e2e test in
  `e2e/account.spec.ts` holds the weight upload until after the export click and checks the
  export contains it.

## Alternatives considered
- Build the export on the client from IndexedDB: offline export would work, but the server
  export (ADR-0025) is the one that covers every collection, cached catalog foods excluded, in
  the documented format; two generators would drift.
- Refuse the export while anything is unsynced: a user with a broken record could never export.
- Wait without a time limit: a hanging request would freeze the button.

## Consequences
An export right after an edit contains that edit. The export can take up to 10 s longer on a slow
connection (the button shows a spinner). A remaining gap is stated in the page instead of being
silent.
