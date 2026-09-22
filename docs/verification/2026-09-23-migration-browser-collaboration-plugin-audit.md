# Migration, Browser, Collaboration and Plugin Audit — 2026-09-23

## Scope and acceptance rule

This audit checks the current Node.js migration against the unchanged browser client, durable
service behavior and real plugin resources. Route existence is not counted as business
compatibility. A capability is only called usable when authorization, durable state, resource
ownership, failure behavior and cleanup have been exercised.

The API coverage checker currently reports 537 entries: 96 `implemented-unverified`, 440
`partial` and 1 `explicitly-unsupported`, with 157 Node-only routes and 2 dynamically constructed
WebSocket call sites. These figures are discovery bookkeeping, not migration completion.

## Completed and exercised in this batch

### Collaboration foundation

- A first `run.start` over the legacy collaboration WebSocket now creates the durable
  collaboration before appending runtime commands. Refresh and reconnect no longer depend on an
  in-memory-only room.
- Runtime mode is selected semantically and persisted instead of being inferred from presentation
  labels.
- Model readiness is evaluated for the authenticated user. A tenant with no authorized model ends
  truthfully as `model_unavailable`; the API does not fabricate a run result.
- Tenant and workspace scope are carried through collaboration creation and execution.
- The browser was exercised against the real single-port application at `127.0.0.1:4310`. The
  collaboration UI and WebSocket path were reached with a real personal session.

These changes are contained in commit `fbbcef4` (`feat: advance native migration and collaboration
runtime`).

### Standard MCP package lifecycle and Agent catalog projection

The following path was exercised end to end with an official SDK Streamable HTTP MCP peer:

1. Create or authenticate an isolated personal tenant.
2. Import a standard Agent Plugins package containing `plugin.json` and `mcp.json`.
3. Create its standard installation.
4. Approve the exact MCP endpoint, package digest, component and tool set.
5. Enable the installation, perform the MCP `initialize` and `tools/list` handshake, and persist
   the ready binding.
6. Project the active component through `/api/self/v1/plugins`.
7. Show that plugin in the unchanged Agent editor's “choose installed plugin” dialog in a real
   browser.
8. Disable the installation, confirm resource release, revoke the approval and tombstone the
   installation.

The Agent catalog projection fails closed unless all of the following still match:

- enabled desired state and active observed state;
- idle lifecycle control and unreleased component acquisition;
- installation, package, revision, control version, component and acquisition identity;
- approved endpoint policy at the exact approval revision;
- authenticated-user ownership for the self-scoped catalog;
- discovered tools intersecting the approved tool set; and
- current-process ownership of the ready binding.

A durable `ready` row left by a dead process is therefore not advertised as executable. Imported,
installed-only, disabled, releasing, stale or unapproved packages are also excluded.

The projection now also serves as the candidate package-source resolver and binding-time verifier.
Its plugin definition digest is computed from the stable plugin key, interface schema digest and
normalized operations; the standard package content digest is not reused for that different
semantic purpose. Candidate materialization re-reads the active installation, approval, acquired
resource and process ownership, then refuses definition, projection, policy, endpoint or operation
drift before sealing the immutable provider revision.

The reusable live acceptance command is:

```sh
node scripts/acceptance/standard-mcp-live.mjs --url http://127.0.0.1:4310
```

It finished with a verified catalog projection, at least one real MCP tool listing, a tombstoned
installation and a revoked approval. The local application requires an artifact directory in its
ignored `config/local.yaml`; without artifact storage the standard package routes are intentionally
not composed.

## Validation evidence

- `npm run check`: passed.
- Backend Vitest: 298 files passed, 2 skipped; 3407 tests passed, 38 skipped.
- Frontend Vitest: 390 files passed; 2984 tests passed.
- Server and unchanged client production builds: passed.
- ESLint, architecture guards, TypeScript project build and Prettier check: passed.
- Focused standard-MCP catalog, Agent-plugin resolution, storage failure-boundary and API shutdown
  tests: 5 files, 45 tests passed.
- API coverage ledger validation: passed with the incompleteness counts recorded above.
- Real browser: the active package appeared as `probe · mcp:probe` in the installed-plugin chooser.
- Database socket failure boundary: checked-out PostgreSQL clients retain an error listener for
  their full physical lifetime. A socket timeout still rejects the transaction and retires the
  unqueryable client, but no longer exits the Node process through an unhandled `Client` event.
- WebSocket shutdown boundary: established browser sockets are terminated during Fastify
  `preClose`, before resource owners and the database pool are disposed. The focused production
  wiring test closes an application with a live collaboration socket within its two-second bound.

The frontend test run still emits its existing jsdom limitations for CSS parsing, pseudo-element
`getComputedStyle`, canvas and `window.open`; these messages did not fail the suite.

## Remaining migration gaps

### P0 — Abnormal MCP owner recovery and bounded process shutdown

A real PostgreSQL read timeout killed the pre-fix API process while a live MCP acceptance package
was active. The operating system closed that process's sockets, but the durable binding correctly
remained `ready` under the dead owner ID because the current schema has no owner lease, heartbeat or
remote-release receipt. A replacement process therefore hid the stale component from the catalog
and refused to claim or release it. The exact test binding was repaired only after independently
confirming the owner process had exited, then it was resumed and tombstoned through the formal API.

Production needs an explicit ownership protocol: a renewable owner lease or a trusted remote owner
router, expiry fencing, takeover proof, and cleanup receipts. It must never infer cleanup merely
from process-local absence.

The CLI's ten-second shutdown watchdog also still fired intermittently with the full real database
configuration, even after WebSocket pre-close was bounded. Direct `buildApp → listen → close`
measurements completed in roughly two to four seconds, including a live test WebSocket, so the
remaining slow path is environmental/background-owner dependent. Add per-owner shutdown timing and
deadlines before changing the global watchdog or claiming graceful shutdown closure.

### P0 — Collaboration plugin selection and execution binding

`GET /api/runtime/v1/collaboration-plugins` still returns an empty collection. This is currently
truthful: `CollaborationService.confirmPlan` rejects every non-empty plugin or agent-override
selection with `plan-selection-unavailable:plugins`.

Do not expose the newly visible MCP package in this selector until the server owns all of the
following:

- an authorized collaboration-plugin projection;
- exact installation, revision, component, policy and operation pins in the accepted plan;
- executor resolution from those pins rather than from mutable catalog state;
- revalidation at execution and recovery boundaries;
- durable tool-call results, cancellation and idempotency semantics; and
- confirmed resource cleanup and revocation behavior.

The browser can now see a real installed MCP plugin in Agent authoring, but collaboration cannot
yet invoke it. Treating visibility as collaboration execution would be a false success.

### P0 — Usable model data for browser collaboration acceptance

The exercised browser tenant had no authorized model grant. The collaboration path therefore
settled as `model_unavailable`, as designed. A complete human-visible run still needs a database
model provider, credential, catalog entry, route and user grant. These records belong in the
database and must not be replaced with YAML inventory or a fake response.

### P1 — Plugin market and standard package lifecycle are not unified

The market catalog, release admission, install planning and preview surfaces exist, but
`plugin-market` package, install, activation and configuration management deliberately answer
bounded 503 errors because their execution plane is not composed. The standard package service
does have a real import/install/enable/disable/revoke lifecycle.

The next implementation should translate an admitted market release and immutable install plan
into the standard package service instead of creating a second lifecycle or retaining a permanent
503 branch.

### P1 — Published runtime consumption of candidate plugin bindings

Package-source resolution and immutable candidate binding now use the production standard MCP
projection. The remaining gap is consuming that sealed provider revision in the published Agent
runtime. Execution must resolve the exact provider/component identity from the candidate closure,
not fall back to the mutable catalog or an operator YAML package list, and must reject approval,
installation or resource drift immediately before every invocation.

### P1 — Dynamic MCP executor composition

General MCP executors are currently registered only for operator-declared
`config.mcp.servedPackages`. Dynamically activated standard packages need executor discovery and
registration tied to the owned binding lifecycle. Invocation must disappear as soon as release or
revocation is confirmed.

### P1 — Standard `agent-skill` resource ownership

The standard package service composes the `mcp-server` resource owner, but the `agent-skill` owner
remains unbound. Skill components can be admitted as metadata but cannot honestly become active
runtime resources through the standard lifecycle yet.

### P2 — Browser content-security policy and code rendering

The real browser reported that Shiki's WebAssembly instantiation was blocked by the current
`script-src 'self' 'unsafe-inline'` content-security policy. Core navigation and the plugin chooser
continued to work, but code highlighting/rendering that depends on that worker is not reliable.
The CSP should authorize the minimum required worker/WASM mechanism without broadly enabling
arbitrary script execution.

### P2 — Local marketplace source and representative data

The fresh tenant's plugin market is empty because no community source or releases are configured.
This is not an API fabrication bug, but it prevents browser verification of discovery-to-install.
A deterministic local fixture or controlled source is needed for repeatable acceptance.

## Recommended next implementation order

1. Add durable MCP owner liveness/takeover receipts and per-owner bounded shutdown diagnostics.
2. Compose dynamic executor discovery for active standard MCP bindings and consume exact candidate
   provider pins in the published Agent runtime.
3. Add collaboration selection pins and execute one real tool call with persisted result,
   reconnect and cancellation coverage.
4. Route plugin-market install plans into the same standard lifecycle, and add a controlled browser
   fixture for discovery, install, activation and retirement.
5. Add the standard `agent-skill` owner, then close the browser CSP issue independently.

The broader migration remains active. In particular, S4-style migration completion cannot be
claimed without old-data reconciliation, credential/byte verification, writer stop, cutover and
rollback evidence.
