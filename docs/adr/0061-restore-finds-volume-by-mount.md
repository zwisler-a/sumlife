# ADR-0061: Find the data volume for a manual restore from the container's mount

- Status: Accepted
- Date: 2026-12-06
- Task: INT-RESTORE-VOLNAME (integrator fix pass, docs/operations.md restore volume name)
- Deciders: agent

## Context
The "By hand" restore in `docs/operations.md` ran
`docker volume inspect ... sumlife_sumlife-data`. Compose puts the project name in front of a
named volume, and the project name defaults to the directory that holds `docker-compose.yml`. The
hard-coded name was only right in a directory called `sumlife`. Anywhere else the lookup failed,
`VOL` was empty, and the restore went on against the wrong path.

## Decision
The restore asks the stopped container where `/pb/pb_data` is mounted:
`docker inspect -f '{{ range .Mounts }}{{ if eq .Destination "/pb/pb_data" }}{{ .Source }}{{ end }}{{ end }}' "$(docker compose ps -aq sumlife)"`.
This works for any project name, for a renamed volume and for a bind mount. The doc tells owners to
run the block in their compose directory, and to run `docker compose up -d` once on a new server.
`docker-compose.example.yml` stays as it is.

## Alternatives considered
- **Set `name: sumlife-data` on the volume in `docker-compose.example.yml`.** Rejected: an
  existing deployment that takes over the new example would get a new, empty volume. Its data
  would stay in `<project>_sumlife-data`, and the app would look like a fresh install.
- **`docker compose volumes`.** Rejected: it lists the volumes but does not print the mountpoint.
  It also needs a recent Compose v2.
- **`docker volume ls | grep sumlife-data`.** Rejected: it matches several volumes when a host has
  more than one deployment (or a test project), and it does not cover bind mounts.

## Consequences
- The restore works whatever the directory is called. The container must exist (it can be
  stopped), which is true for any running deployment and, on a new server, after one
  `docker compose up -d`.
- `server/tests/restore-procedure.test.ts` stubs the new lookup for the restore runs. It forbids a
  `<project>_sumlife-data` name in the block. With a local Docker daemon and `alpine:3.22` it also
  runs the documented `VOL=` line against the real example compose file in a directory called
  `mydeploy` (skipped otherwise, no image pulls).
