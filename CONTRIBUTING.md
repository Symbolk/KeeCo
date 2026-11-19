# Contributing

Read [AGENTS.md](AGENTS.md) before changing architecture or product behavior. Use Node.js 24, npm 11 and the npm lockfile. Keep changes focused, preserve unrelated workspace edits, and explain the user-visible result and verification in the pull request.

## Branches and pull requests

In the upstream repository, `dev` is the integration branch, `release` is reserved for release preparation, and `master` holds published code. All changes to these branches, including version bumps and urgent fixes, must go through a pull request (PR). Direct pushes, force pushes and branch deletion are prohibited for all three.

When submitting a PR, name its source branch `<type>/<short-description>`. Choose the type that describes the main change. Write the description in lowercase letters and digits, with hyphens between words.

| Change                                     | Prefix      | Example                     |
| ------------------------------------------ | ----------- | --------------------------- |
| New feature or enhancement                 | `feature/`  | `feature/session-search`    |
| Bug fix, including urgent production fixes | `hotfix/`   | `hotfix/sidebar-focus-loss` |
| Documentation only                         | `docs/`     | `docs/contributor-branches` |
| Refactoring without a behavior change      | `refactor/` | `refactor/model-routing`    |
| Tests only                                 | `test/`     | `test/session-recovery`     |
| Tooling, dependencies or other maintenance | `chore/`    | `chore/update-test-runner`  |

Target `dev` for normal PRs. If you need a new source branch for the PR, create it from the latest `dev` in the repository that will receive it. Push the source branch to your fork if you have read-only access upstream. For a fix targeting `release` or `master`, branch from that target, open the fix PR against it, and bring the fix back to `dev` through a PR if it is still needed there.

## Repository mirrors

`gitee.com/tlaic-se/KeeCo` is a read-only mirror of this repository. Open pull requests and issues and review changes on GitHub. Maintainers refresh the mirror through Gitee's one-way sync from GitHub. Desktop release attachments are published to Gitee through `scripts/release/gitee-release.mjs`.

## Reporting and review

Open an issue in the repository that distributes your copy. Include the version, platform, steps, expected result and actual result. Send suspected vulnerabilities through [SECURITY.md](SECURITY.md).

For a pull request, identify the affected component and link the issue when one exists. The repository maintainers triage incoming changes and request a reviewer for the affected area. Track requests and replies on the pull request. There is currently no guaranteed review turnaround.

## Checks

Install dependencies with `npm ci` and run `npm run setup` in the test checkout. Set up the isolated database and Docker resources described below before running `npm run check`. This is the submission check and includes the backend and client suites, lint, type checks, builds and formatting.

`npm run setup` installs the pinned Chromium used by the session browser panel and browser integration tests. Use `npm run setup -- --config-only` when a job only needs the configuration or has already provisioned the browser. To install or repair it manually, run `npm exec --workspace @keeco/browser-use-playwright -- playwright install chromium`. Linux hosts additionally need the browser's system dependencies, which local setup does not install; the repository CI workflow shows the isolated database flags and the `--with-deps` install for that.

For a focused client check, `npm run frontend:check` exercises API, authentication, streaming and development-proxy behavior. `npm run test -w @keeco/client -- <test-path>` runs an individual suite.

Backend tests run with `npm test`. PostgreSQL suites require an isolated disposable database configured through the ignored `.local/test-database.yaml`; never point it at personal, shared development or production data. Some suites skip when that configuration is absent, so report skipped tests separately. Tests that support `KEECO_TEST_DATABASE_CONFIG` may select another isolated configuration explicitly; this variable is not supported by every historical suite. Prefer the shared private-schema helper for new PostgreSQL fixtures, and always clean up test schemas and attachments.

CI runs six serial shards and four unit shards. To reproduce serial shard 1 locally, run `TEST_PROJECT=serial npm test -- --project=serial --shard=1/6` with the test resources described here. Each serial shard uses the same discovered files and assigns the longest estimated files to the lightest shard first. New files use the median recorded duration.

If the serial shards become uneven, save the Vitest console logs from representative runs, one file per job, and run `python3 scripts/ci/update-serial-durations.py <log> ...`. The script writes median file times in seconds to `scripts/ci/serial-durations.json`. It reports failed observations and uses them only for files without a passing sample. Review and commit the updated table when refreshing the estimates.

External package scanning supports Apple silicon macOS and glibc Linux x64 with `uname` in `/usr/bin` or `/bin`. Run `npm run test:scanner:install` after `npm ci` to install the pinned Gitleaks and Semgrep engines. The installer verifies the archives and every engine and library before installing or reusing the tools in `.local/app-store-scanner/tools`. On Linux, set `KEECO_TEST_EXTERNAL_SCANNER=1` to run tests that use the real engines. CI runs those tests on Linux with a disposable PostgreSQL database. Set the repository variable `ENABLE_MACOS_SCANNER` to `true` to also run them on an Apple silicon runner.

Project workspace and Git integration tests run commands inside Docker. Start a Docker daemon and build the runtime image before running the backend suite:

```sh
docker build -t keeco-project-runtime:local - < deploy/project-runtime.Dockerfile
```

The daemon must be able to bind-mount the checkout's `.local/project-runtime` directory. When using a Docker VM with restricted file sharing, set `KEECO_TEST_DOCKER_MOUNT_ROOT` to a writable scratch directory shared at the same absolute path. Each test creates and removes its own subdirectory.

CI runs a separate `local-sqlite` job with temporary SQLite stores for host identity, application authorization, session admission, scheduling and artifact recovery. Its test list is in [the check workflow](.github/workflows/check.yml). The full verification job builds the sandbox image and provisions a disposable PostgreSQL service before `npm run check`. Report the commands actually run, failures, skipped suites and unverified acceptance scenarios. Deterministic adapters may test protocol, persistence and authorization logic; real-model behavior requires real calls through the authorized gateway.

## Debugging the account-backed Web server

Use the default SQLite desktop host when developing shared product behavior. The following setup exercises the account service and its PostgreSQL adapter from a browser on the development machine.

Run `npm run dev web` to open the local SQLite application in the default browser. Desktop and browser development use the same trusted host, local owner and data root. The host opens the browser at its configured origin. Vite and the backend use the same service configuration. To test a PostgreSQL deployment, explicitly pass `npm run dev web -- --config config/web.local.yaml`. A separately launched Vite instance reads `config/web.local.yaml` when present, falling back to `config/local.yaml` and then `config/example.yaml`.

Use `npm run dev both` to open the desktop window and browser together. Local Web and desktop establish the same owner session without a cloud account or desktop approval. Opening the Vite port directly redirects to the application's configured origin, preserving the page path. Any local browser or development preview can use that address; sessions, attachments and WebSockets share the same origin. The desktop menu's Open in Browser action only opens this address.

For a fresh PostgreSQL development database, build the CLI with `npm run build:server` and apply migrations with `npm run db:migrate -- --config config/web.local.yaml`. Start the browser development stack with `npm run dev web -- --config config/web.local.yaml`. To run just the compiled backend, use `npm start -- --config config/web.local.yaml`. Restart Vite after changing the selected YAML configuration.

Direct browser requests, login and WebSockets use the selected Web API. Desktop browser requests continue through the desktop host's gateway. Verify both identity modes independently, and perform login acceptance against isolated test storage and cookies.

## Change boundaries

- Preserve authoritative entity IDs, ownership, permissions and persisted history. Applied database migrations are immutable; add forward migrations with a recovery plan.
- Keep shared UI behavior in shared components. Test loading, failure, retry, keyboard use and narrow layouts for affected paths.
- Include regression tests for behavioral bugs. Removing a retired implementation also requires checking routes, exports, dynamic loading, styles and tests.
- Keep actual environment settings, credentials, internal deployment instructions and acceptance evidence outside Git tracking. Public documentation may contain generic instructions and sanitized templates. Run `npm run check:documentation` and `npm run check:public-source` before submitting. The latter rejects local data, private-key material, symbolic links and new or changed archives. Review archive members and embedded metadata before updating their SHA-256 entries in `scripts/public-archive-checksums.json`.
- Follow [SECURITY.md](SECURITY.md) for vulnerabilities. Do not post secrets or private data in issues or pull requests.

Repository licensing is still pending; see [README.md](README.md#licensing). No contributor licensing agreement or relicensing permission is implied by these instructions.

## Application storage boundary

Select one business database for each application instance. `storage.engine` may explicitly name `sqlite` or `postgresql`; existing configurations infer the engine from `personal.dataRoot` or `database`. Configuring both stores, or selecting an engine without its matching location, is rejected before startup. Storage selection does not grant an identity or permission.

Management pages, HTTP contracts, validation and authorization must remain shared. Inject storage ports into services and routes; keep engine-specific queries and transactions in adapters that borrow the application's database handle. Do not add local-only management pages or copy business handlers into a second backend. The shared management composition covers credentials, tenant and member administration, teams, quota policies, usage and billing reports, audit, tags, branding, login hosts, enterprise authentication settings, and operations monitoring. Model protocol graphs also use a common storage port. The monthly budget engine, receipt validation, durable outbox and reconciliation rules are shared; each engine commits receipts and quota settlement atomically. SQLite uses exact decimal arithmetic rather than floating-point SQL sums. A trusted local owner remains a local identity, with optional cloud connections; enabling management never fabricates a cloud account. Host-specific integrations are injected capabilities. Unassembled executors and external services report their actual availability through the shared contract.
