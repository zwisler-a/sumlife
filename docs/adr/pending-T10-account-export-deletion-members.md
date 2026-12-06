# ADR-NNNN: Export as JSON or CSV ZIP, hard account deletion, admin member management without email

- Status: Accepted
- Date: 2026-12-06
- Task: T10
- Deciders: agent

## Context
ACC-5 asks for an export of all data as CSV/JSON and for deleting the account with all data;
ACC-7 makes the first user the household admin. There is no mail server, so a forgotten password
cannot be reset by email. The PocketBase JSVM has no zip or TextEncoder API, but `e.blob()`
accepts a JS array of byte values. The architecture listed only `/export` and `/account/delete`.

## Decision
- **Export** `GET /api/sumlife/export?format=json|csv` returns everything the user owns (13 owner
  collections + invites they created + an account summary), without soft-deleted records,
  PocketBase metadata, push subscription keys or share-link tokens. `json` is one document
  `{ format: 'sumlife-export', version: 1, exported_at, user, collections }`. `csv` is **one ZIP
  with one CSV per collection** (`account.csv`, `log_entries.csv`, …), header row even when
  empty, RFC 4180 (comma, `"` quoting, CRLF, UTF-8 without BOM), JSON fields as JSON text. The ZIP
  is built by a small pure-JS writer (stored entries, CRC-32, UTF-8 names) in
  `pb_hooks/lib/account.js`, unit tested in Node. The client downloads via `fetch` + Blob.
- **Account deletion** `POST /api/sumlife/account/delete { password }` checks the password, then in
  one transaction deletes every owned record (log entries first, they reference foods/recipes),
  including soft-deleted ones, then the user. If the user was the admin and members remain, the
  longest-standing member becomes admin; an empty household is deleted. The client then signs
  out, which deletes the local Dexie database.
- **Member management** (admin only, same household, never oneself), added to the route table:
  `DELETE /api/sumlife/household/members/{id}` (same deletion as above) and
  `POST /api/sumlife/household/members/{id}/reset-password` → `{ password }`, a 12-character
  temporary password from an unambiguous alphabet with at least one digit, shown once in the UI
  and not stored. Setting it ends the member's sessions (PocketBase rotates the token key).
- Users can change their own password in Einstellungen → Konto & Daten (old password required;
  the device re-authenticates right after), so a temporary password can be replaced.

## Alternatives considered
- One CSV per request (`&collection=`) — 14 downloads for a full export, poor UX on phones.
- One combined CSV with a `collection` column — collections have different columns; hard to open
  in a spreadsheet.
- Deflate compression in the ZIP — needs a JS deflate implementation in the JSVM; exports are
  small (a year of logging is a few MB), so stored entries are fine.
- Semicolon-separated CSV for German Excel — comma + dot decimals is the portable, re-importable
  format; JSON stays the canonical export.
- Blocking an admin's deletion while members exist — would leave the admin stuck; promoting the
  oldest member keeps the household manageable.
- Password reset by email or reset link — needs SMTP; out of scope for a private server.

## Consequences
- The export reflects the server state: changes not yet synced are missing (the page warns when
  the sync queue is not empty). Large exports are built in memory (fine for household scale).
- Deletion is immediate and irreversible; there is no grace period. Backups (see
  `docs/operations.md`) still contain the data until they rotate.
- New collections with an `owner` field must be added to `OWNED_COLLECTIONS` in
  `server/pb_hooks/lib/account.js` (the e2e test lists them too) or they will be missed by export
  and deletion (cascade delete on `owner` is the safety net for deletion only).
