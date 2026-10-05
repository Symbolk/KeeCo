# US14 drill — operator provisioning (setup, not business entries)

Date: 2026-09-30 · Drill server: http://127.0.0.1:4313 (`--config .local/us14-drill.yaml`)
· Database: LOCAL `keeco_us14_drill` (127.0.0.1:55432, never tlaic-dev, never the vitest DB)

Provisioning performed by `scripts/us14/us14-drill-setup.mjs` + `scripts/us14/us14-fixture-model.mjs`
(the same public HTTP surfaces and plugin semantics as `tests/cordis-business-acceptance.pg.test.ts`;
business entries — session submit / agent launch / workflow run — are driven through the real UI, not here).

## Account

- Real registration through `POST /api/v1/auth/register` `{email, password, displayName}` (strict
  schema rejects `name`): `us14.drill@example.test` / tenant `01a0f299-7146-734a-92ad-31ee029e6ee9`,
  role tenant_admin. The migrated frontend has NO registration UI (LoginPage is password/email-OTP
  only) — first-account creation is an operator/backend action per repo docs.
- UI login through the real login dialog (password mode) produced a LIVE durable session:
  `identity_account_sessions` id `01a0f2a0…`, `revoked_at` NULL, unexpired (screenshot
  `01-login-real-ui-session.jpg`; the failed first attempt with a mistyped password is
  `00-login-failed-typed-password.jpg` — kept to show the failure path is real too).

## Model fixture

- `us14-fixture-model.mjs` on 127.0.0.1:4590 (OpenAI-compatible; scripted tool-call / FINAL /
  echo answers; JSONL request log `/tmp/us14-fixture-model.jsonl`).
- Personal-scope provider `us14-fixture` + model `us14-fixture` + personal default preference
  (database-authoritative catalog; drill config needed `secrets.masterKey` for the catalog to
  assemble at all).

## Cordis plugins (tenant scope)

- `@us14drill/consult` 1.0.1 — upgraded from a broken 1.0.0 import (its content had a syntax
  error; content-addressed history keeps 1.0.0 as-is, the fix shipped as 1.0.1 through the native
  version endpoint). Tools: `measure` (pure, no model) and `consult` (model-consuming: streams the
  governed model inside the tool). Enabled, control version 10, catalog state
  `selectable: true, availability: ready` under pluginKey `native-01a0f2a3-a547-766c-bb70-032e27f0f5c9`.
- `@us14drill/observer` 1.0.0 — events-only (non-tool observer lane; `keeco/run-observed` →
  fixture `/observe`), `selectable: false, availability: ready`, control version 2.

## Processes

- Drill API: background task, `node apps/api/dist/index.js --config .local/us14-drill.yaml`
  (127.0.0.1:4313).
- Drill worker: `node apps/cli/dist/index.js worker --config .local/us14-drill.yaml` — required for
  plugin generation activation ("untrusted plugins/tools never run in the API process"; the worker
  remounted both installations, `harness.worker_recovery remounted=2`).
- Fixture model: background task on 127.0.0.1:4590.
