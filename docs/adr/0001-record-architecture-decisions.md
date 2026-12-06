# ADR-0001: Record architecture decisions as ADRs

- Status: Accepted
- Date: 2026-12-06
- Task: PLAN
- Deciders: owner

## Context
Sumlife is built by multiple agents without human interaction. Decisions made along the way must stay traceable for the owner and for later agents.

## Decision
Every non-trivial decision is recorded as an ADR in `docs/adr/`. Agents working in parallel write `docs/adr/pending-<task>-<slug>.md`; the integrator assigns the next number at merge, renames the file to `NNNN-<slug>.md` and adds it to `docs/adr/README.md`. Superseding an ADR means a new ADR plus a status change on the old one; ADRs are never deleted.

## Alternatives considered
- Single decisions log file — hard to review, no context or alternatives.
- Agents numbering ADRs directly — number collisions between parallel worktrees.

## Consequences
Small overhead per decision; the README index is the single overview.
