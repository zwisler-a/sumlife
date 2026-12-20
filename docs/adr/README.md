# Architecture Decision Records

New ADRs: copy `template.md`. Agents in parallel worktrees name the file `pending-<task>-<slug>.md`; the integrator numbers it at merge and adds it here.

| ADR | Title | Status | Task |
| --- | --- | --- | --- |
| [0001](0001-record-architecture-decisions.md) | Record architecture decisions as ADRs | Accepted | PLAN |
| [0002](0002-pwa-instead-of-native-apps.md) | Ship a PWA instead of native app-store apps | Accepted | PLAN |
| [0003](0003-self-hosted-pocketbase-single-image.md) | Self-hosted PocketBase in a single Docker image | Accepted | PLAN |
| [0004](0004-local-first-sync.md) | Local-first data with Dexie and last-write-wins sync | Accepted | PLAN |
| [0005](0005-gemini-free-tier-for-ai-logging.md) | Gemini API free tier for photo and text logging | Accepted | PLAN |
| [0006](0006-health-connect-via-capacitor-shell.md) | Read Health Connect through a Capacitor Android shell | Accepted | PLAN |
| [0007](0007-email-password-auth-with-invites.md) | Email/password accounts with invite codes, fully isolated | Accepted | PLAN |
| [0008](0008-german-only-ui.md) | German-only user interface | Accepted | PLAN |
| [0009](0009-food-data-sources.md) | Open Food Facts + USDA with agent-translated names | Accepted | PLAN |
| [0010](0010-network-access-out-of-scope.md) | Network access, VPN and HTTPS out of scope | Accepted | PLAN |
| [0011](0011-stack-react-typescript.md) | React, TypeScript, Vite, Tailwind | Accepted | PLAN |
| [0012](0012-ci-github-actions-deployment-deferred.md) | GitHub Actions CI; deployment deferred | Accepted | PLAN |
| [0013](0013-access-rules-and-households.md) | Stricter access rules and a households collection | Accepted | T01 |
| [0014](0014-data-conventions.md) | Store calendar dates as text and synced instants as epoch milliseconds | Accepted | T01 |
| [0015](0015-foundation-toolchain.md) | Foundation toolchain versions and test harness | Accepted | T01 |
| [0016](0016-barcode-scanning.md) | Scan barcodes with BarcodeDetector, self-hosted zxing-wasm and GTIN-13 normalisation | Accepted | T06 |
| [0017](0017-sync-engine.md) | Sync engine details (scoped foods pull, local bookkeeping, debug handle) | Accepted | T03 |
| [0018](0018-registration-sessions-targets.md) | Registration via invite route, local-first sessions and target math conventions | Accepted | T02 |
| [0019](0019-gemini-service.md) | Gemini service design: transport-level mock, shared retry core, in-memory images | Accepted | T05 |
| [0020](0020-food-search.md) | FTS5 trigram index with trigger maintenance and tiered re-ranking for food search | Accepted | T04 |
| [0021](0021-generic-food-seed.md) | Curated USDA seed (SR Legacy + Foundation) with a committed translation table | Accepted | T04 |
| [0022](0022-open-food-facts.md) | Open Food Facts access, mapping and recorded fixtures | Accepted | T04 |
| [0023](0023-weight-trend-weekly-summary.md) | Weight trend by time-aware exponential smoothing; rule-based weekly summary | Accepted | T09 |
| [0024](0024-recipes-saved-meals-custom-foods.md) | Snapshot recipes and saved meals; integrate with Heute through exported components | Accepted; partly superseded by ADR-0070 and ADR-0086 | T08 |
| [0025](0025-account-export-deletion-members.md) | Export as JSON or CSV ZIP, hard account deletion, admin member management without email | Accepted | T10 |
| [0026](0026-logging-ui.md) | Logging UI conventions (Heute view and add sheet) | Accepted; partly superseded by ADR-0070 | T07 |
| [0027](0027-ai-logging-ui.md) | Route every AI request through the offline queue and log confirmed items as AI foods | Accepted | T11 |
| [0028](0028-nutrition-extras.md) | Nutrition extras — water goal, diet preferences, "Keine Zahlen" and quality rules | Accepted; partly superseded by ADR-0070 | T12 |
| [0029](0029-android-shell-health-connect.md) | Android shell loads the remote server; Health Connect import via own Kotlin plugin | Accepted | T14 |
| [0030](0030-web-push.md) | Send Web Push from the PocketBase JSVM with a plain-JS VAPID/RFC 8291 implementation | Accepted; partly superseded by ADR-0070 | T13 |
| [0031](0031-activity-adjusted-target.md) | Raise only the kcal target by active calories, per day, computed on the client | Accepted | T15 |
| [0032](0032-release-3-features.md) | Release 3 features — training days, recipe URL import, voice, CSV weights, share links | Accepted | T16 |
| [0033](0033-release-hardening.md) | Release hardening: test suites, invite scoping, label-in-name rows | Accepted | T17 |
| [0034](0034-isolated-perf-tests.md) | Run latency budgets in an isolated Playwright project; wait for loaded data in tests | Accepted | INT-4 |
| [0035](0035-show-total-kcal.md) | Show total kcal on Heute and Fortschritt; 0 means "not reported" | Accepted | INT-3 |
| [0036](0036-optional-google-sign-in.md) | Optional Google sign-in, configured by environment variables, with invite rules | Accepted | INT-ACC1 |
| [0037](0037-flags-on-own-foods-and-recipes.md) | Let users set allergen/diet flags on own foods; derive recipe flags from ingredients | Accepted; partly superseded by ADR-0086 | INT-NUT7 |
| [0038](0038-one-day-target-rule-for-weekly-views.md) | Use Heute's per-day target (versions, day types, activity bonus) in Fortschritt and the Monday push | Accepted | INT-INT4-NUT9 |
| [0039](0039-save-meal-from-heute.md) | Save a meal as a template from its Heute meal section | Accepted; partly superseded by ADR-0070 | INT-DB5 |
| [0040](0040-recipe-import-fetch-via-curl.md) | Fetch recipe pages through curl with per-hop checks, resolved-address checks and a pinned address | Superseded by ADR-0086 | INT-SSRF |
| [0041](0041-login-rate-limits.md) | Switch on PocketBase rate limits for logins, registration and share links | Accepted | INT-BRUTEFORCE |
| [0042](0042-registration-invite-before-email.md) | Check the invite before the email on registration (no account enumeration) | Accepted | INT-ENUM |
| [0043](0043-push-endpoint-allowlist.md) | Only send Web Push to an allowlist of browser push-service hosts | Accepted | INT-SSRF-PUSH |
| [0044](0044-keep-local-data-on-rejected-session.md) | Keep the local database when the server rejects the session token; delete only on confirmed sign-out or another user's sign-in | Accepted | INT-SIGNOUT |
| [0045](0045-push-before-sign-out.md) | Push pending changes before sign-out; confirm only what is still unsynced | Accepted | INT-SIGNOUT-2 |
| [0046](0046-keyset-pagination-for-pull.md) | Page sync pulls by keyset `(updated, id)` instead of offset pages | Accepted | INT-PULL-CURSOR |
| [0047](0047-full-resync-after-purge-window.md) | Full resync after the purge window; purged records are not re-created by old edits | Accepted | INT-PURGE-CURSOR |
| [0048](0048-targets-screen-local-first.md) | Read and write the targets screen through the local repositories (offline editing) | Accepted | INT-OFFLINE-TARGETS |
| [0049](0049-pull-overlap-window.md) | Incremental pulls re-read a 60 s overlap window before the cursor | Accepted | INT-PULL-OVERLAP |
| [0050](0050-prompted-service-worker-updates.md) | Prompt for service-worker updates ("Update verfügbar") instead of reloading open tabs | Accepted | INT-SW-UPDATE |
| [0051](0051-reflow-at-200-percent-text.md) | Reflow layouts at 200 % text size (Heute summary, bottom nav, wrap rules) | Accepted | INT-A11Y-FONT |
| [0052](0052-du-form-for-user-messages.md) | Address the user in du-form in all messages; button labels stay infinitive | Accepted | INT-DE-DUFORM |
| [0053](0053-one-meal-picker-in-ai-review.md) | Hide the add sheet's meal picker while an AI request is open; the review keeps its own | Accepted; partly superseded by ADR-0070 | INT-AI-REVIEW-MEAL |
| [0054](0054-toasts-move-above-open-sheets.md) | Move toasts to the top while a sheet or dialog is open; one plain confirmation at a time | Accepted | INT-TOAST-OVERLAP |
| [0055](0055-cache-logged-foods-after-sync.md) | Cache the logged catalog foods after each sync so the offline search finds them | Accepted | INT-OFFLINE-SEARCH |
| [0056](0056-document-title-per-route.md) | Set the document title per route ("Fortschritt – Sumlife") from a route handle | Accepted | INT-A11Y-TITLE |
| [0057](0057-add-sheet-tabs-wrap-manual-activation.md) | Wrap the add sheet tabs instead of scrolling; ARIA tabs keyboard pattern with manual activation | Accepted | INT-ADDSHEET-TABS |
| [0058](0058-search-budget-on-server-timing.md) | Check the search p95 budget once, on server-side time from a Server-Timing header | Accepted | INT-PERF-FLAKE |
| [0059](0059-push-before-export.md) | Push pending changes before the server-built export; say what is still missing | Accepted | INT-EXPORT-SYNC |
| [0060](0060-release-gated-on-ci.md) | Push the release image from ci.yml only after the checks and container e2e pass | Accepted | INT-RELEASE-GATE |
| [0061](0061-restore-finds-volume-by-mount.md) | Find the data volume for a manual restore from the container's `/pb/pb_data` mount | Accepted | INT-RESTORE-VOLNAME |
| [0062](0062-android-asset-names-signing.md) | Name the Android release asset `sumlife-<version>.apk`; mark debug-signed builds in the name and release body | Accepted | INT-APK-ASSET |
| [0063](0063-compose-example-loopback-port.md) | Publish PocketBase on `127.0.0.1:8090` in the example compose file; VPN address for VPN-only setups | Accepted | INT-COMPOSE-EXPOSURE |
| [0064](0064-e2e-wait-for-seeded-form.md) | E2e tests wait for the synced, seeded form value before typing | Accepted | INT-E2E-TARGETS-FLAKE |
| [0065](0065-docker-arch-independent-stages-on-build-platform.md) | Run the web build and the PocketBase download on `$BUILDPLATFORM`; only the runtime stage is built per target | Accepted | INT-DOCKER-BUILDPLATFORM |
| [0066](0066-ai-review-keine-zahlen.md) | Hide kcal and macros on the AI review (photo, text, voice) in "Keine Zahlen" mode | Accepted | INT-NUT8-AI-REVIEW |
| [0067](0067-release-push-subscription-on-sign-out.md) | Unsubscribe Web Push on sign-out (server + browser) and when a different account signs in | Accepted | INT-SIGNOUT-PUSH |
| [0068](0068-add-sheet-step-focus.md) | Move focus to the Menge field, the Quick-Add field or back to search/tab when the add sheet switches steps | Accepted | INT-A11Y-STEP-FOCUS |
| [0069](0069-wide-font-in-200-percent-text-tests.md) | Test 200 % text with a wide font; header row wraps, long words break, flex text children get min-w-0 | Accepted | INT-CI-FONT-REFLOW |
| [0070](0070-no-meal-categories-no-water-tracking.md) | No meal categories and no water tracking: one chronological day, Vorlagen from a selection, reminders at chosen times | Accepted | POST-BUILD |
| [0071](0071-gemini-default-model-3-6-flash.md) | Default to gemini-3.6-flash (2.5-flash retired) and log Google's error message | Accepted | POST-BUILD |
| [0072](0072-gemini-thinking-level-low.md) | Send thinkingLevel low, 60 s timeout, 8192 output tokens for Gemini 3.x | Accepted | POST-BUILD |
| [0073](0073-ui-refresh-text-first-tips-light-theme.md) | Text/Foto first in the add sheet, tips with numbers, colour-coded Tagesbilanz with active kcal, light theme by default | Accepted | POST-BUILD |
| [0074](0074-deploy-via-n8n-webhook.md) | Deploy by calling an n8n webhook (GET, basic auth, secrets) after the image is pushed | Superseded by ADR-0080 | POST-BUILD |
| [0075](0075-group-entries-per-logging-action.md) | Group entries on Heute per logging action (same time + photo/text/voice/template/copy), collapsible | Accepted | POST-BUILD |
| [0076](0076-chat-assistant.md) | Chat assistant: Gemini function calling over read-only tools, proposals saved by the client after confirmation, history only in sessionStorage | Accepted | POST-BUILD |
| [0077](0077-chat-time-budget-more-actions-quieter-ui.md) | Chat: 70 s time budget, forced final answer, weight/recipe-portion/delete/update proposals; quieter sync dot and calmer Heute/Fortschritt layout | Accepted | POST-BUILD |
| [0078](0078-chat-minimal-thinking-no-timeout-retry.md) | Chat thinks "minimal" (fallback "low"), no retry after a timeout, 55 s per call, GEMINI_CHAT_MODEL | Accepted | POST-BUILD |
| [0079](0079-chat-snapshot-one-call.md) | Chat: current data in the system prompt, no extra model round after accepted proposals, per-call timings in logs | Accepted | POST-BUILD |
| [0080](0080-deploy-via-homelab-webhook.md) | Deploy by POSTing the homelab webhook (hooks.home.zwisler.dev, X-Webhook-Token) after the image is pushed | Accepted | POST-BUILD |
| [0081](0081-oidc-sso-password-switch.md) | Single sign-on via a generic OIDC provider (env only), PASSWORD_LOGIN=false, OIDC_AUTO_JOIN into the oldest admin's household | Accepted | OIDC |
| [0082](0082-pushy-reminder-channel.md) | Reminders via Pushy as a per-user second channel (PUSHY_URL, opt-in topic, default /sumlife/&lt;name&gt;) | Accepted | pushy |
| [0083](0083-hermes-ai-provider.md) | Switchable AI provider AI_PROVIDER=gemini\|hermes: Hermes Agent via Chat Completions, chat as JSON reply protocol over a bounded snapshot | Accepted | hermes |
| [0084](0084-android-camera-manifest.md) | Android shell declares CAMERA and queries IMAGE_CAPTURE, so the scanner and "Foto aufnehmen" work in the app | Accepted | POST-BUILD |
| [0085](0085-android-voice-system-dialog.md) | Voice input in the Android shell via the system speech dialog (SumlifeSpeech plugin), Web Speech API stays in browsers | Accepted | POST-BUILD |
| [0086](0086-remove-recipes.md) | Remove recipes (Rezepte, recipe import, assistant recipe tools); Vorlagen and own foods move to /vorlagen, old clients answered | Accepted | POST-BUILD |
| [0087](0087-mcp-server.md) | Built-in MCP server (Streamable HTTP, JSON responses) at /api/sumlife/mcp with per-user access tokens (hashed, read/write scope), tools reuse the chat's data access and the app's record builders | Accepted | mcp |
| [0088](0088-mealie-recipes.md) | Recipes from the owner's Mealie, read-only via a server proxy (list, detail, images); servings from the yield text, nutrients from Mealie or an AI estimate of the ingredients cached per recipe version; logged locally with portionEntry; MCP search_recipes/get_recipe/log_recipe | Accepted | mealie |
| [0089](0089-rezepte-page-mealie-only.md) | Nav page „Rezepte“ (/rezepte) shows only Mealie recipes (setup hint without Mealie); Vorlagen are logged, renamed and deleted in the add sheet's Zuletzt tab; own foods move to Einstellungen → Eigene Lebensmittel; /vorlagen and old /rezepte links redirect | Accepted | rezepte-mealie-only |
| [0090](0090-meal-photo-size.md) | Resize meal photos to 1024 px and keep labels at 1600 px | Accepted | meal-photo-size |
