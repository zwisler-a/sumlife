# ADR-NNNN: Count vegetables and fruit by amount

- Status: Accepted
- Date: 2026-12-21
- Task: post-build (quality tips)
- Deciders: owner (amount-based counting), agent (rules and thresholds)
- Supersedes: the vegetable/fruit and sugar rules of ADR-0028 („Quality feedback“)

## Context
The owner found the vegetable tip on Heute/Fortschritt off. ADR-0028 counted *entries* whose
name contained a keyword, after excluding names that contained words such as „eis“ or „saft“
anywhere. „eis“ matched „Reis“, „Fleisch“, „Eisbergsalat“ and „Preiselbeeren“, so most meals with
rice or meat never counted; „salat“ and „traube“ made „Nudelsalat“, „Wurstsalat“ and
„Traubenzucker“ a portion; „Mangold“ only matched through „mango“. One big salad counted as one
portion, while 10 g onion, Tomatenmark and Gemüsebrühe made a "good" day. The sugar rule compared
WHO's free-sugar limit (50 g) with total sugar, so fruit-rich days got „Viel Zucker“.

## Decision
- **Amount:** one portion = 100 g of vegetables or fruit (`grams` of the entry). Good from 4
  portions a day (WHO: 400 g), OK from 2. Entries without a weight (Schnell-Eintrag) count as one
  portion. Drinks (unit ml, e.g. smoothies) count at most one portion each, as in DGE's advice on
  juice/smoothies.
- **Name classification** (`vegKind`: `veg` | `mixed` | `none`), per word of the name:
  - Vegetable/fruit stems match anywhere in a word (compounds like „Blattsalat“). The list gained
    Mais, Zitrone, Limette/Limone, Süßkartoffel, Mangold, Wirsing, Rüben/Bete/Beete, Aprikose,
    Nektarine and others. Potatoes stay excluded (DGE does not count them as vegetables).
  - Product endings (the compound head: -saft, -mark, -brühe, -zucker, -essig, -öl, -joghurt,
    -eis, …) make a word a product, not a portion. „Eis“ means ice cream only at the end of a word
    and not as „-reis“ (except „-beereis“). A product word written apart is joined to the word
    before („Erdbeer Joghurt“).
  - Main components (rice, pasta, bread, potatoes, meat, fish, eggs, cheese, tofu) together with a
    vegetable make the entry `mixed`; a third of its weight counts. A salad of a main component
    („Nudelsalat“, „Wurstsalat“) is no vegetable.
  - A few dish names without a vegetable word are known (Ratatouille → veg, Chili con Carne,
    Bolognese → mixed).
- **Sugar:** the sugar of whole vegetables/fruit entries (`veg`, not ml) is left out of the sugar
  rule; juices, smoothies and mixed dishes still count.
- Thresholds stay in `QUALITY_RULES` (`veg.portionGrams`, `mixedShare`, `drinkMaxPortions`).

## Alternatives considered
- Food category from OFF/USDA/generic foods — more exact, but most entries (AI, photo, Mealie,
  chat) carry only a name, and log entries do not store a category. A later step could add it.
- Asking the AI for a vegetable share per entry — exact for dishes, but costs a call per entry
  and needs a data contract change; the rules stay explainable and offline.
- Keeping „3 entries“ as good — rewards many small entries and punishes one big salad.

## Consequences
- Big salads and vegetable sides now count fully; pinches of onion or stock barely count.
- Mixed dishes are estimated at a third; a pasta with little sauce counts too much, a vegetable
  curry with rice too little. Names are still German-only and keyword-based.
- Fewer days reach "good" than with 3 entries (400 g is a real amount); the texts are unchanged.
