# ADR-0052: Address the user in du-form in all messages

- Status: Accepted
- Date: 2026-12-06
- Task: INT-DE-DUFORM
- Deciders: agent

## Context
The German UI mixed two styles. Auth, onboarding hints and most errors used du-form ("Bitte gib
deinen Namen ein.", "Bitte versuche es erneut."), while most form validation used the impersonal
infinitive ("Bitte einen Namen eingeben.", "Mindestens ein Lebensmittel hinzufügen."). Some server
error texts shown in the app and the Android shell did the same.

## Decision
Every message, hint and error that tells the user to do something uses du-form with an imperative
("Bitte gib …", "Bitte füge … hinzu", "Bitte versuche es erneut."). Short action labels on buttons,
titles and menu entries ("Zutat hinzufügen", "Erneut versuchen", "Nummer eingeben") stay in the
infinitive, as is usual in German UIs. `apps/web/src/i18n/i18n.test.ts` fails on any dictionary
string that pairs "bitte" with an infinitive or ends a sentence with an instruction infinitive.
User-facing server errors (`foods.pb.js`, `off.pb.js`, `lib/gemini.js`, `lib/share.js`) and the
Android shell follow the same rule.

## Alternatives considered
- Impersonal infinitive everywhere — reads like an official form and clashes with the du-form the
  app already uses for onboarding, coaching and auth.
- Sie-form — the app talks to the user as "du" everywhere else (spec, onboarding, push texts).

## Consequences
New strings must be written in du-form or the i18n test fails. The guard uses a verb list, so a
new infinitive instruction with a verb outside the list is not caught; extend the list when that
happens. `server/pb_hooks/lib/recipeImport.js` still has "Bitte eine gültige Webadresse … eingeben."
because the file carries uncommitted work from another pass; change it when that work lands.
