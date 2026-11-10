# Contributing

Read [AGENTS.md](AGENTS.md) before changing architecture or product behavior. Use Node.js 24, npm 11 and the npm lockfile. Keep changes focused, preserve unrelated workspace edits, and explain the user-visible result and verification in the pull request.

## Reporting and review

Open an issue in the repository that distributes your copy. Include the version, platform, steps, expected result and actual result. Send suspected vulnerabilities through [SECURITY.md](SECURITY.md).

For a pull request, identify the affected component and link the issue when one exists. The repository maintainers triage incoming changes and request a reviewer for the affected area. Track requests and replies on the pull request. There is currently no guaranteed review turnaround.

## Checks

```sh
npm ci
npm run lint
npm run typecheck
npm run frontend:check
npm run test:client
npm run build
npm run format:check
```

`npm run frontend:check` checks selected API, authentication, streaming and development-proxy behavior. It does not replace browser, native-device or real-model acceptance. `npm run test -w @keeco/client -- <test-path>` runs a focused client suite.

Backend tests run with `npm test`. PostgreSQL suites require an isolated disposable database configured through the ignored `.local/test-database.yaml`; never point it at personal, shared development or production data. Some suites skip when that configuration is absent, so report skipped tests separately. Tests that support `KEECO_TEST_DATABASE_CONFIG` may select another isolated configuration explicitly; this variable is not supported by every historical suite. Prefer the shared private-schema helper for new PostgreSQL fixtures, and always clean up test schemas and attachments.

External package scanning currently supports Apple silicon macOS. After `npm ci`, run `npm run test:scanner:install` on that platform before the backend suite. The installer downloads the pinned Gitleaks release and Semgrep wheel, checks both archive digests and every installed engine/library, and reuses a verified installation in `.local/app-store-scanner/tools`. A missing or modified engine fails the supported-platform checks. CI runs these integration tests on an Apple silicon runner with its own PostgreSQL database. Other platforms exercise inventory rejection and unavailable-engine behavior.

Project workspace and Git integration tests run commands inside Docker. Start a Docker daemon and build the runtime image before running the backend suite:

```sh
docker build -t keeco-project-runtime:local - < deploy/project-runtime.Dockerfile
```

The daemon must be able to bind-mount the checkout's `.local/project-runtime` directory. When using a Docker VM with restricted file sharing, set `KEECO_TEST_DOCKER_MOUNT_ROOT` to a writable scratch directory shared at the same absolute path. Each test creates and removes its own subdirectory.

CI runs a separate `local-sqlite` job with temporary SQLite stores for host identity, application authorization, session admission, scheduling and artifact recovery. Its test list is in [the check workflow](.github/workflows/check.yml). The full verification job builds the sandbox image and provisions a disposable PostgreSQL service before `npm run check`. Report the commands actually run, failures, skipped suites and unverified acceptance scenarios. Deterministic adapters may test protocol, persistence and authorization logic; real-model behavior requires real calls through the authorized gateway.

## Debugging the account-backed Web server

Use the default SQLite desktop host when developing shared product behavior. The following setup exercises the account service and its PostgreSQL adapter from a browser on the development machine.

Run `npm run dev web` to open the local SQLite application in the default browser. Desktop and browser development use the same trusted host, local owner and data root. The host opens the browser on the port-specific browser origin. Vite and the backend use the same service configuration. To test a PostgreSQL deployment, explicitly pass `npm run dev web -- --config config/web.local.yaml`. A separately launched Vite instance reads `config/web.local.yaml` when present, falling back to `config/local.yaml` and then `config/example.yaml`.

Run the Web backend from the current workspace with `scripts/dev.ts --config <web-config>`, backed by an independent PostgreSQL database and attachment directory. When sharing an existing Vite instance, omit `dev.ui` from the additional Web backend configuration so it does not start a second frontend on the same port. Apply pending database migrations before restarting the backend; a rendered page does not prove the API is ready. Restart Vite after changing the selected YAML configuration.

Direct browser requests, login and WebSockets use the selected Web API. Desktop browser requests continue through the desktop host's gateway. Verify both identity modes independently, and perform login acceptance against isolated test storage and cookies.

## Change boundaries

- Preserve authoritative entity IDs, ownership, permissions and persisted history. Applied database migrations are immutable; add forward migrations with a recovery plan.
- Keep shared UI behavior in shared components. Test loading, failure, retry, keyboard use and narrow layouts for affected paths.
- Include regression tests for behavioral bugs. Removing a retired implementation also requires checking routes, exports, dynamic loading, styles and tests.
- Keep actual environment settings, credentials, internal deployment instructions and acceptance evidence outside Git tracking. Public documentation may contain generic instructions and sanitized templates. Run `npm run check:documentation` and `npm run check:public-source` before submitting. The latter rejects local data, private-key material, symbolic links and new or changed archives. Review archive members and embedded metadata before updating their SHA-256 entries in `scripts/public-archive-checksums.json`.
- Follow [SECURITY.md](SECURITY.md) for vulnerabilities. Do not post secrets or private data in issues or pull requests.

Repository licensing is still pending; see [README.md](README.md#licensing). No contributor licensing agreement or relicensing permission is implied by these instructions.
