# ADR-0067: Release the Web Push subscription on sign-out and on an account switch

- Status: Accepted
- Date: 2026-12-06
- Task: INT-SIGNOUT-PUSH (integrator fix pass, sign-out data clearing / web push)
- Deciders: agent

## Context
ADR-0044 deletes the local databases on an explicit sign-out so a shared or sold device does not
keep the previous user's diary readable. The Web Push subscription was left in place: the
browser `PushSubscription` stayed subscribed and the server's `push_subscriptions` row stayed
owned by the signed-out user, so the device kept receiving that user's meal reminders and the
weekly summary, which contains personal data (average kcal, target, logged days). On the next
app start `PushRefresher` re-sent any existing subscription for whoever was signed in, so an
account switch silently moved the old user's subscription to a user who never turned push on.

## Decision
`logout()` calls `releasePushSubscription()` before the auth store is cleared: it posts
`/api/sumlife/push/unsubscribe` with the still valid token (only the owner may delete the row)
and unsubscribes the browser subscription, in parallel, best effort, each bounded by 3 s, and it
never throws. If the server call fails (offline), the unsubscribed endpoint answers 404/410 and
the server deletes the row on the next send (`sendToSubscription`). The browser also remembers
which account stored the subscription (`localStorage["sumlife.push.owner"]`, written by
`enablePush`/`refreshPushSubscription`, cleared by `disablePush`/sign-out). When a different
user is signed in (the previous session expired without an explicit sign-out, ADR-0044) the
refresher unsubscribes the subscription instead of re-sending it. A subscription without a
marker (stored before this ADR) is claimed by the signed-in user, as before.

## Alternatives considered
- Server only (delete rows on a sign-out route): sign-out is local-first and works offline; the
  browser subscription would stay valid and could be re-claimed. The browser unsubscribe is the
  part that works without a network.
- Detect the account switch from leftover `sumlife-<id>` databases in `SessionManager`: couples
  the data layer to push and misses devices where the old DB was already gone.
- Keep moving the subscription to the new user: the new user never consented to notifications.

## Consequences
After signing out, or after a different account signs in, push is off on that device until the
user turns it on again in Einstellungen → Erinnerungen. Sign-out can take up to about 3 s longer
when the server hangs. Legacy subscriptions without the owner marker are still claimed once by
the next signed-in user; after that the marker protects later switches.
