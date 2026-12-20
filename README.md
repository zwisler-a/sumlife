# Sumlife

A private, local-first food diary for a household. Log what you eat in seconds (recent foods, search,
barcode, photo, free text or voice), compare it with your daily targets, follow your weight
trend and weekly summary — on the phone and the laptop, online or offline. German UI, no ads, no
app store, self-hosted at €0/month.

- **PWA** (React 19, Vite, Tailwind, Dexie): installable, works offline; every change is stored
  locally first and synced (last-write-wins per record).
- **One Docker image**: PocketBase (auth, REST, realtime, JS hooks) serving the built app.
- **AI logging** with Google Gemini (Flash, free tier): photo of your plate or a nutrition label, or
  a sentence like "2 Eier und eine Scheibe Roggenbrot". Mocked when no key is set.
- **Food data**: ~2,000 generic foods (USDA, German names) + Open Food Facts for barcodes.
- **Android shell** (Capacitor) only for Health Connect (scale weight, Garmin activity).

Product spec: [`docs/spec.md`](docs/spec.md) · technical contracts:
[`docs/architecture.md`](docs/architecture.md) · decisions: [`docs/adr/`](docs/adr/README.md) ·
running a server: [`docs/operations.md`](docs/operations.md) · Android:
[`docs/android.md`](docs/android.md) · owner checklist:
[`docs/human-verification.md`](docs/human-verification.md) · build status:
[`docs/STATUS.md`](docs/STATUS.md).

## Repository

```
apps/web/          the PWA (features/, components/ui, data/ sync engine, i18n/de)
packages/shared/   types, zod schemas, nutrition math, pure logic (used by web, server tests, e2e)
server/            PocketBase: pinned version, pb_migrations/, pb_hooks/ (custom routes, Gemini,
                   Open Food Facts, push), data/ (food seed), tests/ (Vitest for hook libs)
android/           Capacitor shell + Health Connect plugin (Kotlin)
e2e/               Playwright specs (one per feature, full-*.spec.ts = T17 hardening suites)
scripts/           dev server, docker smoke test, VAPID keys, photo evaluation
eval/              Gemini photo evaluation set (owner photos, not committed)
```

## Development setup

Requirements: Node 22, pnpm 10 (`corepack enable`), macOS (arm64) or Linux (amd64/arm64).
Docker only for `pnpm docker:test`; JDK 21 + Android SDK only for the Android app.

```sh
pnpm install          # all workspaces
pnpm dev              # PocketBase on :8090 + Vite on :8091 (proxies /api)
```

`pnpm dev` downloads the pinned PocketBase binary into `server/bin/` on first run, applies the
migrations (including the food catalog seed) and keeps data in `server/pb_data/` (gitignored).
Open http://localhost:8091 and register — the first account becomes the household admin. Create
a superuser for the dashboard at http://localhost:8090/_/ with
`server/bin/pocketbase superuser upsert you@example.com 'password' --dir server/pb_data`.

**Secrets** live in `.env` at the repo root (copy `.env.example`; never commit it). Another path:
`SUMLIFE_ENV_FILE=/path/to/.env`. Without `GEMINI_API_KEY` all AI features answer with recorded
fixtures (`server/pb_hooks/fixtures/ai/`), so everything works without a key.

**Ports** come from `SUMLIFE_PORT_BASE` (default 8090): PocketBase = base, Vite = base + 1,
Playwright preview = base + 2. Use a different base per checkout when running several at once.

## Scripts

| Command | What it does |
| --- | --- |
| `pnpm dev` | PocketBase + Vite dev server with hot reload. |
| `pnpm build` | Production build of the PWA into `apps/web/dist`. |
| `pnpm lint` | ESLint (zero warnings) + Prettier check. `pnpm format` fixes formatting. |
| `pnpm typecheck` | TypeScript (strict) in every workspace. |
| `pnpm test` | Unit tests (Vitest) in every workspace. |
| `pnpm e2e` | Playwright: builds the app, starts an isolated PocketBase (temp data dir, Gemini and Open Food Facts mocked) and a preview server, runs `e2e/*.spec.ts`. |
| `pnpm verify` | lint + typecheck + unit + e2e — must be green before every merge. |
| `pnpm docker:test` | Builds the Docker image and smoke-tests `/api/health` and the app shell. |
| `pnpm pb:fetch` | Downloads the pinned PocketBase binary. |
| `pnpm vapid` | Generates Web Push (VAPID) keys for `.env`. |
| `pnpm eval:photos` | Runs the Gemini photo evaluation (needs a key and photos in `eval/photos/`). |
| `pnpm android:build` / `pnpm android:test` | Builds the APK / runs the Kotlin unit tests. |

Single e2e spec: `pnpm --filter @sumlife/e2e exec playwright test logging`. Against a running
container instead of a local build: `E2E_BASE_URL=http://127.0.0.1:8090 pnpm e2e` (CI does this
with the freshly built image).

## Test suites

Besides the per-feature specs, `e2e/full-*.spec.ts` hold the release hardening suites:

- `full-journey` — register → onboarding → log via every input → Vorlage → weight → weekly
  summary → export, on a Pixel 7 profile and on desktop.
- `full-security` — for every collection and custom route: another user cannot read or change
  your data; requests without a session are rejected (except register and share links).
- `full-offline` — every page opens offline; data created offline syncs on reconnect.
- `full-pwa` — Chromium installability check, manifest, icons, service worker.
- `full-a11y` — axe (WCAG 2.2 A/AA) on every page and dialog, light and dark: no serious or
  critical violations.
- `full-performance` — JS bundle budget, search p95 < 300 ms, first/repeat load times.

## CI and deployment

`.github/workflows/ci.yml` runs install, lint, typecheck, unit tests, builds the image and runs
the e2e suite against the container. On `main`, its `release` job then pushes
`ghcr.io/<owner>/sumlife` — only when all of that passed (ADR-0060); the `deploy` job
then triggers the homelab webhook that pulls it on the NAS (ADR-0080).
`android.yml` builds the APK for `android-v*` tags. Deploying, backups and the Android install
are described in [`docs/operations.md`](docs/operations.md).

## License

Private project for personal and family use.
