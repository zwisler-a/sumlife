# ADR-0068: Move focus explicitly when the add sheet switches steps

- Status: Accepted
- Date: 2026-12-06
- Task: INT-A11Y-STEP-FOCUS (integrator fix pass, a11y / focus management in the logging flow)
- Deciders: agent

## Context
The add sheet is one modal dialog whose content swaps between the tabs view, the quantity form
and Quick-Add. `Modal` sets the initial focus only when the dialog opens. When a food was chosen
(Enter or tap) or "Zurück" was pressed, the focused element was unmounted and focus fell to
`<body>`, outside the dialog. Keyboard and screen-reader users lost their place (WCAG 2.4.3,
spec: WCAG 2.2 AA), and the Menge field needed an extra tap in the <10 s logging flow.

## Decision
- `QuantityForm` gets an opt-in `autoFocusAmount` prop: on mount it focuses the Menge input and
  selects its prefilled value, so typing replaces it. The add sheet sets it; the edit sheet does
  not, because there the form mounts with the dialog and `Modal` owns the initial focus.
- Entering Quick-Add focuses its first field (Bezeichnung).
- "Zurück" returns to the tabs and focuses the search field on the Suche tab, otherwise the
  selected tab. Focus only moves on that explicit return, never on a plain re-render.
- `NumberField` accepts a `ref` to its input (React 19 ref-as-prop).

## Alternatives considered
- Focus the step heading (`tabIndex=-1`): announces the food name, but the user still has to tab
  or tap to the amount, which is the next action in almost every case.
- Have `Modal` refocus whenever focus leaves the panel: generic, but it cannot know which control
  fits the new step and would fight intentional focus moves (toasts, nested dialogs).
- Use the HTML `autoFocus` attribute: React applies it, but it cannot also select the value and
  is easy to set by accident in the edit sheet.

## Consequences
On phones the keyboard opens as soon as the quantity form appears (desired: the amount is the
next input). The search query is not kept on "Zurück" (the Suche panel remounts, as before); the
user lands in the empty search field.
