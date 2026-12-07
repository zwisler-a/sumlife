# ADR-0075: Show entries grouped per logging action on Heute

- Status: Accepted
- Date: 2026-12-07
- Task: POST-BUILD
- Deciders: owner (requested), agent (design)

## Context
One photo or text description becomes several log entries, one per recognised food. The day list
showed each of them as its own row, so a single meal became a long list of ingredients. The owner
wants one row per time something was entered.

## Decision
- **How groups are formed:** Heute groups entries in the UI with `groupEntries` in
  `@sumlife/shared`. A group is the set of entries with the same `logged_at` and the same
  input method from `GROUPED_INPUT_METHODS`: photo, text, voice, template and copy. These are
  the methods that write several entries in one action, all with the same `logged_at`.
  Entries from single-item methods (search, barcode, quick add, recipe) always get their own
  row, even when logged in the same minute.
- **Group row:** shows the time, the item names (truncated), "<Methode> · n Zutaten" and the
  total kcal. It is collapsed by default. A disclosure button (`aria-expanded`) shows the single
  entries indented. Each of them can still be edited as before.
- **Selection mode:** the group's checkbox selects or deselects all of its entries, and shows an
  indeterminate state when only some are selected. Once expanded, single entries can be selected
  on their own.
- **Count:** the "n Einträge" count shows rows (groups), not single entries.

## Alternatives considered
- A stored `group_id` on log entries: exact, but it needs a migration, a sync-contract change
  and changes to every write path. It also wouldn't group existing entries.
- Grouping every entry with the same timestamp: separate searches logged in the same minute
  would merge.

## Consequences
- **Splitting a group:** changing an entry's time moves it out of its group. That is the
  expected behaviour.
- **Accidental merges:** two separate photos confirmed for the same minute merge into one group.
  This is rare and harmless.
- **e2e:** tests that check single AI entries expand the group first, using `expandGroups` in
  `e2e/fixtures/logging.ts`.
