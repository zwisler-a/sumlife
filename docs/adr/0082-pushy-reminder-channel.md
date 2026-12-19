# ADR-0082: Deliver reminders through Pushy as a per-user second channel

- Status: Accepted
- Date: 2026-12-19
- Task: pushy
- Deciders: owner (channel, switch, opt-in, default topic), agent (storage, message fields)

## Context
Reminders and "Deine Woche" only went out via Web Push (ADR-0030), which needs VAPID keys;
production has none, so reminders are off. The owner runs Pushy
(https://github.com/zwisler-a/pushy), a self-hosted push server whose Android app receives
messages for subscribed topics. Its `POST /api/admin/notify` takes `{ topic, title, body, url?,
tag?, ttl?, priority?, symbol?, color? }` and has no auth (it sits behind Authelia from outside;
Sumlife reaches it on an internal Docker network). Topics are free strings up to 255 characters;
`*` in a device's subscription is a wildcard.

## Decision
- Server-wide switch `PUSHY_URL` (e.g. `http://pushy:3000`). Unset → no Pushy anywhere. Plain
  http is accepted because the URL is set by the admin; users never supply URLs, so ADR-0043's
  host allowlist (which protects against user-chosen endpoints) does not apply. URLs with user
  info are refused.
- Per-user opt-in stored on `users` (migration `1797200000_pushy.js`): `pushy_enabled`,
  `pushy_topic`, `pushy_tz`, `pushy_last_sent`. All hidden; PocketBase drops hidden fields from
  non-superuser writes and the update rule refuses them too, so only
  `GET/POST /api/sumlife/push/pushy` (validation) and the cron write them.
- Topic: must match `^/[A-Za-z0-9_.-]+(/[A-Za-z0-9_.-]+)*$`, max 255 (Pushy's column size); no `*`
  so a topic is never a pattern. Default `/sumlife/<slug>` from the name (umlauts transliterated),
  else the e-mail local part, else `/sumlife/user`. An empty topic in a save means the default.
- Time zone: the device's zone is stored on save, and the Erinnerungen screen updates it when the
  device's zone changed. Dedup works like Web Push: `pushy_last_sent` per notification key and
  local date, claimed in a transaction before sending.
- The per-minute run sends what is due to every enabled channel (each Web Push subscription and
  the Pushy topic, independently). `POST /push/test` also tests Pushy and reports
  `pushy: sent | failed | off`; it now works with Pushy only. `GET /push/config` adds `pushy`.
- Message fields: texts from `pushMessages.js`; `tag` `sumlife-<payload tag>` (one per reminder,
  so repeats replace); `priority: default` for every kind (Pushy's Android app creates one channel
  per topic with the importance of its first message, so mixing priorities on one topic has no
  effect); `symbol` alarm / chart / check; `color` Sumlife green; `ttl` 2 h for reminders (the
  schedule window), 24 h weekly, 1 h test; `url` only when PocketBase's Application URL is https.
- Failure handling: 5 s timeout; failures are logged without URLs or message text; 5xx/429/network
  errors release the claim for a retry next minute, 4xx do not; one network failure skips Pushy
  for the rest of that run so an unreachable server cannot stall the cron; an exception for one
  user never stops the others or the Web Push part.

## Alternatives considered
- A separate `pushy_settings` collection — mirrors `push_subscriptions`, but means touching the
  export/deletion lists and the collection inventory for one row per user. Hidden user fields are
  deleted with the account automatically.
- Treat Pushy as another `push_subscriptions` row — would need a fake endpoint and bypass the
  ADR-0043 allowlist; the encryption/VAPID code path does not apply.
- Use a Web Push subscription's time zone for Pushy — a Pushy-only user has none.

## Consequences
- Reminders work in production as soon as `PUSHY_URL` is set, without VAPID keys.
- Pushy's admin API must stay unreachable from users' networks; Sumlife sends no credentials.
- A user who moves time zones and never opens Erinnerungen keeps the old zone for Pushy.
- The Pushy settings are not part of the account export (they are server-side delivery settings,
  like the Web Push keys).
