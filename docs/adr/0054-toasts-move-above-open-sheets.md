# ADR-0054: Move toasts to the top while a sheet is open; one plain confirmation at a time

- Status: Accepted
- Date: 2026-12-06
- Task: INT-TOAST-OVERLAP
- Deciders: agent

## Context
The toast stack sat at `bottom-24` with `z-[60]`, above the sheet overlay (`z-50`). In the fast
repeat-logging path (log an item, reopen the add sheet, log the next one), the "„Apfel“
eingetragen" toast covered the sheet's "Zuletzt" heading and first recent entry for 2.5 s. Two
quick logs stacked two toasts over the Heute list.

## Decision
- `Modal` (base of `Sheet` and `Dialog`) registers itself in a small open-modal counter
  (`components/ui/openModals.ts`, read with `useSyncExternalStore`). While at least one modal is
  open, `ToastProvider` places the stack at the top edge (below the safe area); otherwise it stays
  at `bottom-24`. Bottom sheets are at most 90dvh tall, so the top strip is overlay, not content.
- A new plain confirmation (no action, not an error) replaces older plain confirmations. Toasts
  with an action (e.g. "Rückgängig", LOG-8) and error toasts stay until they time out.
- A toast's countdown no longer restarts when the provider re-renders (moving the stack does not
  extend its time on screen).

## Alternatives considered
- Always place toasts at the top — moves undo toasts away from the thumb on Heute, where they are
  most used.
- Hide toasts while a sheet is open — the user would miss the log confirmation in exactly the
  repeat-logging flow.
- Cap the stack at one toast — would drop an open undo window when a confirmation follows.

## Consequences
Any new overlay built on `Modal` moves toasts automatically. Overlays not built on `Modal` must
call `registerOpenModal()` themselves if toasts should avoid them.
