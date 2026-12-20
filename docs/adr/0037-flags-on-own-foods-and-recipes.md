# ADR-0037: Let users set allergen/diet flags on own foods; derive recipe flags from ingredients

- Status: Accepted; partly superseded by ADR-0086 (recipes removed; flags on own foods stay)
- Date: 2026-12-06
- Task: INT-NUT7
- Deciders: agent

## Context
ADR-0028 accepts that USDA generic foods carry no allergen or diet flags. It did not mention
that custom foods (source `user`) always got `allergens: null, diet_flags: null`: the custom food
form had no input for them and the Gemini label prefill did not read them. So the user's own
foods and their recipes could never be vegan/glutenfrei/laktosefrei or trigger a conflict
warning (NUT-7).

## Decision
- **Custom food form:** a card "Allergene und Merkmale" with checkboxes for the five diet flags
  and the 14 EU allergens (`CheckGroup`, moved to `features/flags` and shared with the settings
  page). `CustomFoodDraft` gains `allergens`/`diet_flags` (string arrays). `customFoodFields()`
  keeps only known keys in display order and stores `null` when nothing is ticked, so an empty
  form still means "unknown" and never a conflict. Editing loads the flags into the form; the form
  is now the source of truth for them (no longer "keep server extras").
- **Label prefill (contract change, additive):** `AiLabelResult` gets optional `allergens` and
  `diet_flags`. The Gemini label prompt asks for the allergens highlighted in a visible
  ingredient list (not "may contain traces") and for diet claims only when printed; the response
  schema restricts both to the known keys and `validateLabelResult()` drops unknown ones. The
  server keeps its own copy of the key lists; a unit test checks it equals the shared one. The
  mock fixtures carry flags (Vollmilchschokolade: Milch, Soja; Haferdrink: Gluten, vegan).
- **Recipes:** recipe items snapshot the ingredient's `allergens`/`diet_flags` (optional fields in
  the items JSON, left out when unknown; no migration, older recipes are "unknown"), like they
  snapshot nutrients. `combinedFoodFlags()` gives a recipe every allergen any ingredient lists,
  and a diet flag only when every ingredient has it (vegan counts as vegetarisch/laktosefrei).
  One ingredient with unknown flags blocks all diet flags. The log-recipe dialog shows the chips
  and the conflict warning.
- AI meal foods (photo/text) and USDA foods stay without flags (ADR-0028).

## Alternatives considered
- Look up ingredient foods at display time instead of snapshotting — catalog foods picked from
  the server search are not always cached locally, so the warning would silently disappear
  offline; snapshots match how nutrients are handled.
- Store `[]` for "nothing ticked" — would claim "no allergens" for foods the user simply did not
  describe.
- Diet flags on a recipe as the union of ingredients — would call a recipe vegan when one
  ingredient is.

## Consequences
- Own foods and recipes made of flagged foods get chips and conflict warnings.
- Recipes saved before this change show no flags until they are edited and the ingredients are
  re-added.
- New label fields need the real Gemini check (human verification of label reading already
  pending).
