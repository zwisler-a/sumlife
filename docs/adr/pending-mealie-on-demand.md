# ADR-NNNN: Ask before estimating nutrients when browsing Mealie

- Status: Accepted
- Supersedes: automatic estimation on recipe open in ADR-0088

## Context

Browsing ingredients should not start a slow, metered AI request.

## Decision

Return Mealie values or an existing estimate for this recipe version immediately. Without either,
show the recipe and a button to request an estimate. Keep logging disabled until nutrients exist.
Only explicit `estimate=true` requests may start estimation. MCP reads default to preview as well;
an explicit `log_recipe` action requests missing nutrients to preserve its one-step logging contract.

## Consequences

No schema or cache migration. An edited recipe needs a new opt-in. Older clients need a refresh to
see the new button. Recipes without both ingredients and nutrition cannot be estimated.
