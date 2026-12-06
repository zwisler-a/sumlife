# ADR-0039: Save a meal as a template from its Heute meal section

- Status: Accepted; partly superseded by ADR-0070 (save from the meal section)
- Date: 2026-12-06
- Task: INT-DB5
- Deciders: agent

## Context
DB-5 asks to save a logged meal as a reusable template "from the diary". T08 built the save
dialog and exported `SaveMealTemplateButton`, but T07 never mounted it, so saving only worked from
Rezepte → Mahlzeiten, where date and meal must be picked again. The Heute meal card header already
holds compact icon actions (copy meal, add to meal).

## Decision
Mount `SaveMealTemplateButton` as a ghost icon button (bookmark glyph) in each Heute meal card
header, before the copy action, only when the meal has entries. Its accessible name is
"{Mahlzeit} als Mahlzeit speichern". It opens the existing `SaveMealTemplateDialog` with the shown
date and meal preselected, so the user only confirms or edits the default name. The Rezepte →
Mahlzeiten entry point stays for saving meals of other days.

## Alternatives considered
- Text button "Als Mahlzeit speichern" in the card header — too wide next to the kcal total on
  phone width.
- Put the action in an overflow menu — there is no menu component yet; an extra tap for a frequent
  action.
- Show the button on empty meals too — the dialog would open with nothing to save.

## Consequences
Saving a meal from the diary is two taps from Heute. The meal card header now has up to three icon
buttons; a fourth action should move to an overflow menu.
