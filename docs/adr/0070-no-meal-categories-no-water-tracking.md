# ADR-0070: No meal categories and no water tracking

- Status: Accepted
- Date: 2026-12-06
- Task: POST-BUILD (owner change request)
- Deciders: owner

## Context
After the build the owner decided that Sumlife should not split entries into Frühstück,
Mittagessen, Abendessen and Snacks, and should not track water at all. Both had reached every
layer: a required `meal` field on `log_entries`, `meal_templates` and `reminders`, meal sections on
Heute, meal pickers in the add sheet, quantity/quick-add forms, AI review, recipe and template
dialogs, per-meal copy and "save meal" actions, per-meal push reminders (skipped once the meal was
logged), `water_entries` with a Heute card and `profiles.water_goal_ml`. Existing installs hold
data in that shape, on the server and in every device's IndexedDB.

## Decision
- **One chronological day.** Heute shows a single list of the day's entries sorted by `logged_at`
  (ties by `modified_at`, `chronologicalEntries()` in `@sumlife/shared`), each with its time.
  Every place that asked for a meal asks for (or defaults) a time instead: the add sheet has a
  "Uhrzeit" field above the tabs (default now) that carries over to the quantity screen, quick-add,
  re-log and the AI requests; the AI review has its own time field (from the request, editable);
  the edit sheet changes quantity and time; recipe and Vorlage dialogs take date and time.
- **Selection mode on Heute** ("Auswählen"): checkboxes per entry, "Alle auswählen", "Kopieren"
  (selected entries to another date, same times) and "Als Vorlage speichern". "Tag kopieren"
  copies the whole day. Copy no longer has a target meal.
- **Vorlagen** (collection name `meal_templates` kept, so no data move) are a name plus items.
  They are created only from a Heute selection and logged from Rezepte → Vorlagen at a chosen date
  and time (default today, now), with undo. Rezepte → "Mahlzeiten" became "Vorlagen"
  (`?tab=vorlagen`).
- **Reminders** are `label` (optional, ≤ 60 chars) + `local_time` + `enabled`; any number, several
  at the same time allowed. The push title is the label, else "Zeit zum Erfassen"; the tag is
  `reminder-<id>`. A reminder is no longer skipped because something was logged: without meals
  there is nothing to match. Onboarding creates label-less reminders at 08:00, 12:30 and 18:30.
- **Water is gone**: no Heute card, no goal setting, no `water_entries` sync/export/deletion, no
  `water.ts` logic or strings.
- **Migration** `1797100000_no_meals_no_water.js` (old migrations untouched): drops `meal` from
  `log_entries` and `meal_templates`; adds `reminders.label`, drops `reminders.meal` and re-saves
  every reminder (label '', time and on/off kept) so clients pull the new shape; drops
  `profiles.water_goal_ml` and the `water_entries` collection. Entries keep `logged_at`, so the
  day order is unchanged. The down migration restores the fields and an empty collection.
- **Dexie schema v2** drops the meal indexes and the `water_entries` table and strips stale
  `meal`/`water_goal_ml` properties (reminders get `label: ''`) without marking rows dirty. The zod
  schemas drop unknown keys anyway, so a record that still carries `meal` parses cleanly.
- The share report lists each entry with its time ("08:00 · Linsensuppe") instead of a meal.

## Alternatives considered
- Keep `meal` as an optional, hidden field — dead data that every new feature would have to keep
  consistent; the owner asked for complete removal.
- Rename `meal_templates` to `templates` — a collection rename touches sync, export, access rules
  and every device's IndexedDB for no user-visible gain.
- Keep "skip the reminder if something was logged recently" — a heuristic window would surprise
  users with reminders that sometimes do not arrive; plain times are predictable.
- Keep water entries in the export after dropping the feature — the data is deleted by the
  migration, so there is nothing left to export.

## Consequences
- Supersedes the meal parts of ADR-0026 (add sheet meal default and time-of-day guess, meal copy),
  ADR-0024 (saved meals tied to a meal, saved from Rezepte → Mahlzeiten), ADR-0039 (save meal from
  its Heute section), ADR-0053 (one meal picker in the AI review — now one time field), the water
  goal of ADR-0028 and the per-meal reminders and "skip when the meal is logged" rule of ADR-0030.
- Water data and meal assignments of existing installs are dropped by the migration; there is no
  way back except restoring a backup taken before the upgrade (docs/operations.md).
- The spec retires LOG-11 and lists meal categories and water tracking as non-goals.
