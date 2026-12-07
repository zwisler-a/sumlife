# ADR-0073: Text/Foto first in the add sheet, tips with numbers, a new Tagesbilanz, light theme by default

- Status: Accepted
- Date: 2026-12-07
- Task: POST-BUILD
- Deciders: owner (requested), agent (design)

## Context
After using the app, the owner asked for:
- The add sheet should not open on "Zuletzt". Text and Foto are the inputs they use most.
- Tips should show even when calories are shown. Until now, quality feedback (NUT-8) appeared only
  in "Keine Zahlen" mode.
- A nicer calorie view with a colour per nutrient, and active calories visible in it.
- A simpler colour theme, "maybe a light mode". The app followed the OS theme, so a phone in dark
  mode always got the dark green palette.

## Decision
- **Add sheet:** tab order is Text · Foto · Suche · Zuletzt · Barcode, and Text is the default.
  Re-logging a recent food now takes three taps (+, Zuletzt, the food). That is still within the
  spec's "≤ 3 taps".
- **Tips:** Heute always computes `dayQuality`. With numbers shown, a "Tipps für deinen Tag" card
  appears below the entries once something is logged. "Keine Zahlen" mode is unchanged.
- **Tagesbilanz:**
  - The ring's arc is split by the eaten kcal per macro (Eiweiß blue, Kohlenhydrate amber,
    Fett violet). kcal without macros show as a neutral segment only when they exceed 5 %.
  - The part of the target added by activity is tinted on the ring track in a new `activity`
    colour (rose).
  - Tiles show the target and "🔥 Aktiv verbrannt" (the day's active kcal, in every
    activity_adjust setting).
  - The macro bars use their macro colour and turn red only when over.
  - The bonus line uses the activity colour.
- **Theme:** a calmer neutral palette. Light is the default. Einstellungen → Darstellung offers
  Hell / Dunkel / Wie System, stored per device in localStorage (`sumlife.theme`, not synced).
  `app/theme.ts` sets `data-theme` on `<html>` and the `theme-color` meta. Dark tokens apply via
  `:root[data-theme='dark']`.

## Alternatives considered
- Keep following the OS theme: the owner explicitly wants light.
- Store the theme in the profile (synced): it is a device preference (phone vs laptop). Local
  storage also avoids a migration.
- Show tips inside the summary card: too crowded. A separate card is skippable.

## Consequences
- e2e tests that use the recent list or Quick-Add now click the "Zuletzt" tab first.
- A short flash of the light theme on start-up is possible for dark users. The theme is applied
  in main.tsx before React renders.
