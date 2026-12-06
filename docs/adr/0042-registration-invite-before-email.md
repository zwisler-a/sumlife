# ADR-0042: Check the invite before the email on registration (no account enumeration)

- Status: Accepted
- Date: 2026-12-06
- Task: INT-ENUM
- Deciders: agent

## Context
`POST /api/sumlife/register` is unauthenticated. `registerUser` checked "email taken" before the
invite, so without any invite an outsider could tell whether an address has an account
(`email.code = taken` vs. `invite_code.code = required`). It also hashed the password (bcrypt)
before the invite was validated, so every anonymous request cost a bcrypt round.

## Decision
- When users already exist, `registerUser` (`server/pb_hooks/lib/auth.js`) validates the invite
  first (required → invalid → used → expired), then checks the email, and only then creates the
  record and hashes the password.
- Without a valid invite, a known and an unknown address get the identical response.
- With a valid invite, a taken address still gets the German "Diese E-Mail-Adresse ist bereits
  registriert." (the invite holder needs a usable message); the invite is not consumed and stays
  valid.
- The first user (empty server) has no invite to check; the email check is moot there.
- Google sign-in (`lib/oauth.js`) uses the same function and gets the same order.

## Consequences
- Enumeration needs a valid, unused invite, which only household admins hand out; the
  `/api/sumlife/register` rate limit (ADR-0041) limits guessing further.
- Anonymous requests no longer trigger bcrypt work.
- Test: `e2e/auth.spec.ts` (known vs. unknown email without invite give the same body; wrong
  invite with a known email → `invalid`; valid invite + taken email → `taken`, invite still
  usable afterwards).
