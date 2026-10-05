# tlaic-dev test deployment

Public origin: `https://testplatform.tlaic.ac.cn`.

The test deployment runs one KeeCo API container and a Caddy edge container.
The API serves the built frontend, HTTP APIs, and WebSockets on port 4310.
It uses the existing `tongminglaic` Docker network and the existing PostgreSQL,
Redis, RustFS, and Caddy certificate volumes. Database state remains in the
`keeco` schema; legacy `public` schema data is not removed.

## Operator configuration

Keep a private Compose environment file outside Git with `KEECO_IMAGE` (an
immutable commit tag), `KEECO_SHARED` (an absolute private directory), and
optionally `KEECO_EDGE_IMAGE` (the pinned Caddy image ID). The shared directory
contains `config.yaml` and `artifacts/`; neither belongs in the image or Git.

The configuration must bind the API to `0.0.0.0:4310`, use
`runtime.deploymentMode: single-process-trial` and `maxConcurrentAttempts: 1`,
set `identity.cookieSecure: true`, and point artifacts at `/app/.local/artifacts`.
Remove the local Vite upstream (`dev.ui: null`). Use Docker-reachable database,
Redis, and object-storage addresses while retaining existing encryption keys.
The image runs as UID 1000, which must own the artifact directory and be able
to read the private configuration.

## Release and cutover

1. Build `deploy/Dockerfile` from the committed `test` revision. Check the
   frontend and server build and record any failing test cases.
   If the host has slow access to npm, supply a reachable registry with
   `--build-arg NPM_CONFIG_REGISTRY=https://registry.npmmirror.com`; `npm ci`
   still enforces the committed lockfile and package integrity hashes.
2. Record the old application containers and restart policies. Back up the
   old Caddy configuration and current deployment metadata.
3. Stop all KeeCo API/worker writers, including the local `com.keeco.api`
   LaunchAgent. Back up the `keeco` schema using a custom-format `pg_dump`,
   validate its archive list, and copy the artifact directory. Archive-list
   validation is not a full restore drill.
4. Run the image's CLI `db migrate --config /app/config/test.yaml` using the
   private configuration. An identity-rename cutover additionally requires
   its explicit migration flag after writers have stopped and backup exists.
5. Start only the new API and verify `/health/live`, `/health/ready`, the SPA,
   and unauthenticated API behavior. A published composition requires its
   exact publication ID; do not discard existing publication state.
6. Stop the old edge, start the new edge, and verify HTTPS through the public
   domain, including a built JS asset and the health endpoints.
7. Stop the recorded old platform application containers and set their restart
   policy to `no`. Keep PostgreSQL, Redis, RustFS, monitoring, and unrelated
   projects running. Preserve the stopped containers and backups for recovery.

## Recovery

Before switching back, stop the new API and edge to release the runtime lock
and public ports. Restore the recorded edge/application containers and their
restart policies. Do not start an old KeeCo binary against an incompatible
migrated schema: evaluate migration compatibility and use the schema/artifact
backup if rollback requires data restoration.
