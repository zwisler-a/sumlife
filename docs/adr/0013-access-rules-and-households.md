# ADR-0013: Stricter access rules and a households collection

- Status: Accepted
- Date: 2026-12-06
- Task: T01
- Deciders: agent

## Context
The architecture gives update rules `owner = @request.auth.id` for synced collections and a
`users.household (relation)` field without saying what it points to. With the plain rule, an owner
could PATCH `owner` to another user's id and push a record into their account. Users could also
edit their own `role` (self-promotion to admin). The spec's data model mentions "households/invites".

## Decision
- Synced collections (and custom foods): update rule is
  `owner = @request.auth.id && (@request.body.owner:isset = false || @request.body.owner = @request.auth.id)`.
  List/view/create/delete rules are exactly as in the architecture.
- `users`: list/view/update only the own record; `role` and `household` cannot be changed via the
  API (`@request.body.role:isset = false && @request.body.household:isset = false`); create and
  delete are `null` (only hooks/superuser — T02 registration route, T10 account delete).
- New collection `households` (`name`) that `users.household` relates to; members can view their
  own household, everything else is hook-only.
- `push_subscriptions`, `share_links`: owner may list/view/delete; create/update only through the
  custom routes. `invites`: admins (`@request.auth.role = "admin"`) may list/view/delete; created
  only by the T02 route.
- Global catalog foods (`owner` empty) are readable by any signed-in user and writable only in
  superuser/hook context.

## Alternatives considered
- Exact contract rules — allows moving records between accounts and self-promotion.
- `household` as plain text — no referential integrity, unclear ownership.

## Consequences
Stricter than the contract but backward compatible (every request the contract allows for a correct
client still succeeds). T02 assigns `role`/`household` inside hooks; T10 deletes users inside hooks.
