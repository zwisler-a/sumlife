# syntax=docker/dockerfile:1
# Sumlife: one image = PocketBase (API, auth, realtime, hooks) serving the built PWA.

# Stages 1 and 2 run on the build machine's own platform ($BUILDPLATFORM), also in the multi-arch
# release build: their output (static PWA files, a downloaded binary for $TARGETARCH) does not
# depend on the CPU they run on, so they skip QEMU emulation. Only stage 3 runs per target (ADR-0065).

# ---------------------------------------------------------------- 1. build the PWA
FROM --platform=$BUILDPLATFORM node:22-alpine AS web
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
COPY e2e/package.json e2e/
RUN pnpm install --frozen-lockfile --filter "@sumlife/web..."
COPY packages/shared packages/shared
COPY apps/web apps/web
RUN pnpm --filter @sumlife/web build

# ---------------------------------------------------------------- 2. fetch pinned PocketBase
FROM --platform=$BUILDPLATFORM alpine:3.22 AS pocketbase
# the architecture of the image being built, not of this stage
ARG TARGETARCH
RUN apk add --no-cache curl unzip
COPY server/POCKETBASE_VERSION /src/server/POCKETBASE_VERSION
COPY server/scripts/fetch-pocketbase.sh /src/server/scripts/fetch-pocketbase.sh
RUN PB_BIN_DIR=/out sh /src/server/scripts/fetch-pocketbase.sh linux "${TARGETARCH:-amd64}"

# ---------------------------------------------------------------- 3. runtime
FROM alpine:3.22
# curl: recipe import fetches pages with it (no redirects followed, pinned address; ADR-0040)
RUN apk add --no-cache ca-certificates tzdata curl \
  && addgroup -S -g 1000 sumlife \
  && adduser -S -D -H -u 1000 -G sumlife sumlife
WORKDIR /pb
COPY --from=pocketbase /out/pocketbase /pb/pocketbase
COPY server/pb_migrations /pb/pb_migrations
COPY server/pb_hooks /pb/pb_hooks
# seed data read by migrations (pb_hooks/../data)
COPY server/data /pb/data
COPY --from=web /app/apps/web/dist /pb/pb_public
RUN mkdir -p /pb/pb_data && chown -R sumlife:sumlife /pb/pb_data
USER sumlife
VOLUME /pb/pb_data
EXPOSE 8090
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:8090/api/health || exit 1
ENTRYPOINT ["/pb/pocketbase"]
CMD ["serve", "--http=0.0.0.0:8090", "--dir=/pb/pb_data", "--publicDir=/pb/pb_public", "--hooksDir=/pb/pb_hooks", "--migrationsDir=/pb/pb_migrations"]
