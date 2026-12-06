# ADR-0009: Open Food Facts for products, USDA with agent-translated names for generic foods

- Status: Accepted
- Date: 2026-12-06
- Task: PLAN
- Deciders: owner

## Context
Barcode products need good German coverage; generic foods need reliable values and German names. Germany's BLS table requires a licence.

## Decision
Packaged products from the Open Food Facts API, cached locally. Generic foods from USDA FoodData Central (public domain), ~2,000 most common items, names translated to German by the build agents and committed as seed data.

## Alternatives considered
- BLS — licence. Translating with Gemini — no key during build.

## Consequences
Generic values follow US data (close enough for common foods); translations need occasional review.
