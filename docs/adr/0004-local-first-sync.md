# ADR-0004: Local-first data with Dexie and last-write-wins sync

- Status: Accepted
- Date: 2026-12-06
- Task: PLAN
- Deciders: owner

## Context
Logging must be instant and work offline; data must appear on other devices within 5 s.

## Decision
All writes go to IndexedDB (Dexie) first with client-generated ids, then push to PocketBase. Pull by `updated` cursor plus realtime events. Conflicts resolve per record by last-write-wins on a client `modified_at`; deletes are soft. Protocol details in docs/architecture.md.

## Alternatives considered
- Online-only — fails the offline requirement.
- CRDT/sync frameworks (PowerSync, ElectricSQL) — extra services, overkill for single-user data.

## Consequences
Rare concurrent edits of the same record on two devices keep only the newer one. Clock skew between devices can affect ordering.
