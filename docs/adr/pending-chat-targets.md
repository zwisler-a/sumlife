# ADR-NNNN: Chat and MCP change goal settings and daily targets

- Status: Accepted
- Supersedes: "Einstellungen änderst du nicht selbst" for goals and targets in ADR-0076

## Context

Users ask the assistant to change their goal or daily targets ("stell mein Ziel auf abnehmen,
2000 kcal, 140 g Eiweiß"). The chat could only point to Einstellungen → Ziele, and MCP had no way
to write targets or profile fields.

## Decision

Chat tool `propose_targets` (Hermes JSON type `targets`) takes any subset of goal, pace,
target weight, activity level and kcal/protein/carbs/fat/fibre. The server checks values with the
app's ranges (kcal 800–6000, pace 0.25–1 kg only for lose/gain, target weight 30–350 or 0) and
keeps only real changes. Like onboarding, switching to lose/gain without a pace sets 0.5 kg, other
goals set the pace to 0. The card shows old → new values and nutrient numbers are hidden with
"Keine Zahlen". Accepting writes a new general target version valid from today
(`createTargetVersion`, missing values from the target valid today) and patches the local profile,
the same path as the targets screen. Separate training/rest-day targets are left untouched.

MCP tool `set_targets` (write scope) uses the same check and writes immediately.

## Consequences

The server range copy in `lib/chat.js` must follow `TARGET_LIMITS` in `@sumlife/shared`. Older
clients drop unknown `targets` proposals. Training/rest-day targets still need the settings page.
