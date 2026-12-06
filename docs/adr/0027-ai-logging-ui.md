# ADR-0027: Route every AI request through the offline queue and log confirmed items as AI foods

- Status: Accepted
- Date: 2026-12-06
- Task: T11
- Deciders: agent

## Context
T11 builds the Foto, Text and Etikett flows on top of the T05 routes (`/ai/photo|label|text`) and
the T03 `ai_queue`. Requests can take up to ~90 s, can fail for a short time (429, 503, offline) or
for good (blocked photo, image too large), and must still work offline ("Analyse fertig" after
reconnect). The architecture does not say which food a confirmed AI item becomes, or how
the result gets back to the user once the add sheet is closed.

## Decision
- **One path for all requests.** Photo, label and text requests are always written to `ai_queue`
  (photo = downscaled JPEG Blob), also when online. `enqueueAiRequest()` starts the processor right
  away. The UI watches the item live: status card → review list. Handlers resolve to an `AiOutcome`
  (`{ ok: true, data } | { ok: false, code, message }`). Permanent server errors (400/413/422/500,
  invalid response) become a failed outcome straight away. Transient ones (offline, 408/429/5xx
  gateway) are thrown, so the T03 processor retries them with backoff.
- **App-wide runner + badge.** `AiDoneBadge` in the header registers the handlers for the session,
  re-runs the queue on the browser `online` event, and shows "Analyse fertig" when results are
  waiting. Tapping it opens the add sheet on the Foto/Text tab with the item. For this,
  `AddSheetRequest` gets an optional `aiItemId` (additive). Photos stay in IndexedDB only until the
  user confirms or discards them.
- **Confirming.** Each row becomes a log entry (`input_method` photo/text, unit g/ml, nutrients from
  the reviewed AI estimate). A row with `matched_food_id` (server match, or a food the user added
  via search) links to that food, and catalog foods are cached locally. Every other row gets an own
  food with `source: 'ai'`. It is reused by normalised name (with the newest estimate), so a repeated
  meal does not create duplicates. Renaming an AI row drops its match, because the matched food no
  longer fits.
- **Downscale.** `createImageBitmap` (EXIF orientation) + canvas → JPEG 0.8, longest edge ≤ 1600 px.
  If the browser cannot decode the file (HEIC outside Safari), the original is uploaded when the
  server accepts its type and size.
- **Etikett.** From the Foto tab, a label result opens `/lebensmittel/neu` through T08's
  `customFoodFormLocation({ label, barcode, returnTo })`. For unknown barcodes, the registered
  `label-photo` flow shows the same form inline (prefilled with label + barcode) and continues
  with the quantity screen. "Ohne Foto eingeben" keeps the plain form reachable, so the T07 e2e
  step got one extra click.

## Alternatives considered
- Call the routes directly when online and queue only offline: two code paths. A result that
  arrives after the sheet is closed would be lost.
- Use the matched catalog food's nutrients instead of the AI estimate: the user reviewed the AI
  numbers. Name matching is fuzzy, so switching values silently could surprise the user.
- Create a fresh AI food for every confirmed row: pollutes own foods and search with duplicates.
- Change the T03 processor to know about permanent errors: it belongs to T03; an outcome type
  keeps that change local.

## Consequences
- Every AI result survives reloads and offline periods. Users can close the sheet and come back
  through the badge.
- AI foods appear among own foods (search, Rezepte → Lebensmittel) and can be edited there.
- Transient failures retry up to 5 times (T03 backoff). The user sees the last error and can discard
  the request.
