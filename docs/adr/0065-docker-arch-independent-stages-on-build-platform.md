# ADR-0065: Run the architecture-independent Dockerfile stages on the build platform

- Status: Accepted
- Date: 2026-12-06
- Task: INT-DOCKER-BUILDPLATFORM
- Deciders: agent

## Context
The release job in `ci.yml` builds `linux/amd64,linux/arm64` on an amd64 runner, with QEMU for
arm64. The `web` stage (pnpm install, Vite build) and the `pocketbase` stage (download and
checksum of the pinned binary) had no `--platform`, so BuildKit ran them once per target, the
arm64 copy emulated and slow. Their output does not depend on the CPU they run on: static PWA
files, and a binary that is chosen by `TARGETARCH`, not by the stage's own architecture.

## Decision
Both stages use `FROM --platform=$BUILDPLATFORM`. They run natively once, and every target reuses
the `web` output; the `pocketbase` stage still downloads the binary for `$TARGETARCH`. Only the
runtime stage (`apk add`, user setup, copies) is built per target, so QEMU stays in the release
job for that stage.

## Alternatives considered
- Native arm64 runners and a manifest merge: faster for the runtime stage too, but more workflow
  wiring, and the runtime stage is a few seconds of `apk add`.
- Leave it emulated: correct but slow, for no benefit.

## Consequences
The release build no longer runs pnpm install and the Vite build under emulation. The web build
must stay architecture-independent (no native addons copied into the image from that stage).
`server/tests/dockerfile-platforms.test.ts` checks the stage platforms; with
`SUMLIFE_DOCKER_BUILD_TEST=1` it cross-builds the `pocketbase` stage and checks the ELF machine of
the shipped binary.
