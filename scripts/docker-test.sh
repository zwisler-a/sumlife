#!/usr/bin/env sh
# `pnpm docker:test`: builds the image and smoke-tests it.
# Checks: /api/health, app shell at /, manifest + service worker, non-root user, healthcheck,
# login rate limiting.
# Port: SUMLIFE_PORT_BASE + 5 (default 8095). Env: IMAGE (default sumlife:test),
# SKIP_BUILD=1 to test an existing image, DOCKER_E2E=1 to also run the Playwright suite
# against the container.
set -eu

ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
BASE=${SUMLIFE_PORT_BASE:-8090}
PORT=$((BASE + 5))
IMAGE=${IMAGE:-sumlife:test}
NAME="sumlife-test-$PORT"
URL="http://127.0.0.1:$PORT"

if [ "${SKIP_BUILD:-0}" != "1" ]; then
  echo "==> Building $IMAGE"
  docker build -t "$IMAGE" "$ROOT"
fi

docker rm -f "$NAME" >/dev/null 2>&1 || true
cleanup() { docker rm -f "$NAME" >/dev/null 2>&1 || true; }
trap cleanup EXIT INT TERM

echo "==> Starting container on $URL"
docker run -d --name "$NAME" -e GEMINI_MOCK=1 -e OFF_MOCK=1 -p "127.0.0.1:$PORT:8090" "$IMAGE" >/dev/null

i=0
until curl -fsS "$URL/api/health" >/dev/null 2>&1; do
  i=$((i + 1))
  if [ "$i" -gt 60 ]; then
    echo "!! /api/health did not respond within 60 s" >&2
    docker logs "$NAME" >&2 || true
    exit 1
  fi
  sleep 1
done
echo "ok  /api/health"

fail() { echo "!! $1" >&2; exit 1; }

curl -fsS "$URL/" | grep -q '<title>Sumlife</title>' || fail "/ does not serve the app shell"
echo "ok  / serves the app shell"
curl -fsS "$URL/einstellungen" | grep -q '<title>Sumlife</title>' || fail "SPA fallback missing"
echo "ok  SPA fallback for deep links"
curl -fsS "$URL/manifest.webmanifest" | grep -q '"name":"Sumlife"' || fail "manifest missing"
echo "ok  /manifest.webmanifest"
curl -fsS -o /dev/null "$URL/sw.js" || fail "service worker missing"
echo "ok  /sw.js"

UID_IN=$(docker exec "$NAME" id -u)
[ "$UID_IN" != "0" ] || fail "container runs as root"
echo "ok  runs as non-root (uid $UID_IN)"
docker inspect --format '{{json .Config.Healthcheck}}' "$NAME" | grep -q api/health || fail "no healthcheck"
echo "ok  healthcheck configured"
docker inspect --format '{{json .Config.Volumes}}' "$NAME" | grep -q /pb/pb_data || fail "no data volume"
echo "ok  /pb/pb_data volume"

# Login brute force is throttled (rate limits from server/pb_migrations, ADR-0041).
LAST=""
for _ in 1 2 3 4 5 6 7 8 9 10 11; do
  LAST=$(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'Content-Type: application/json' \
    -d '{"identity":"nobody@sumlife.invalid","password":"falsch"}' \
    "$URL/api/collections/users/auth-with-password")
done
[ "$LAST" = "429" ] || fail "11th wrong login was not rate limited (HTTP $LAST)"
echo "ok  login attempts are rate limited"

if [ "${DOCKER_E2E:-0}" = "1" ]; then
  echo "==> Running e2e against the container"
  EMAIL=${E2E_SUPERUSER_EMAIL:-e2e-admin@sumlife.invalid}
  PASSWORD=${E2E_SUPERUSER_PASSWORD:-e2e-superuser-password}
  docker exec "$NAME" /pb/pocketbase superuser upsert "$EMAIL" "$PASSWORD" --dir /pb/pb_data >/dev/null
  # The suite logs in far more often from one IP than the production limits allow (ADR-0041).
  TOKEN=$(curl -fsS -X POST -H 'Content-Type: application/json' \
    -d "{\"identity\":\"$EMAIL\",\"password\":\"$PASSWORD\"}" \
    "$URL/api/collections/_superusers/auth-with-password" |
    sed -n 's/.*"token":"\([^"]*\)".*/\1/p')
  curl -fsS -o /dev/null -X PATCH -H "Authorization: $TOKEN" -H 'Content-Type: application/json' \
    -d '{"rateLimits":{"enabled":false}}' "$URL/api/settings"
  E2E_BASE_URL="$URL" E2E_SUPERUSER_EMAIL="$EMAIL" E2E_SUPERUSER_PASSWORD="$PASSWORD" \
    pnpm --dir "$ROOT" e2e
fi

echo "==> Docker smoke test passed"
