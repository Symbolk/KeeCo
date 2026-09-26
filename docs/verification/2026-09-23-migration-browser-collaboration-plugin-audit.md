# Migration, Browser, Collaboration and Plugin Audit — 2026-09-23

## Scope and acceptance rule

This audit checks the current Node.js migration against the unchanged browser client, durable
service behavior and real plugin resources. Route existence is not counted as business
compatibility. A capability is only called usable when authorization, durable state, resource
ownership, failure behavior and cleanup have been exercised.

The API coverage checker currently reports 537 entries: 96 `implemented-unverified`, 440
`partial` and 1 `explicitly-unsupported`, with 160 Node-only routes and 2 dynamically constructed
WebSocket call sites. These figures are discovery bookkeeping, not migration completion.

## Shared legacy database provenance and visibility check

After the concern that existing users and models had vanished, the configured connection was
checked: `config/local.yaml` resolves to
`tlaic-dev.netbird.selfhosted:5432/tongminglaic`, with KeeCo's tables in the separate `keeco`
schema. The test suite uses `.local/test-database.yaml` at `127.0.0.1:55432/keeco`, not the
shared legacy database. This batch applied only forward migration `0109` to the shared `keeco`
schema, creating a market command-receipt table and index; it did not drop, truncate or update
`public` tables.

An initial terminal inspection inadvertently printed the local connection string into the task
log. The credential is not repeated here and should be rotated by the operator. Subsequent checks
used read-only PostgreSQL sessions and emitted only aggregate results. Separately, an isolated
test API had been bound to the browser's `4310` port, making the page display test-database data
instead of shared-database data. That test process was stopped after its plugin fixture revoked
and tombstoned its installation. Later browser acceptance used a distinct `4311` port, isolated
database and temporary artifacts; it was also shut down after verification. Neither test process
was a shared-database migration or proof that legacy records had disappeared.

Read-only counts on the shared database at the time of the check:

| Domain       | Legacy `public` |                                    KeeCo `keeco` |                                              Source-to-target reconciliation |
| ------------ | --------------: | -----------------------------------------------: | ---------------------------------------------------------------------------: |
| Users        |             109 | 132 total identity rows, including test accounts | 99 migrated mappings and matching target users; 10 duplicate-source mappings |
| Providers    |               4 |                                         23 total |                                                     all 4 legacy IDs present |
| Models       |              37 |                                         56 total |                                                    all 37 legacy IDs present |
| Model routes |              37 |                                         73 total |                                                    all 37 legacy IDs present |
| Model grants |              37 |                                         40 total |                                                    all 37 legacy IDs present |

The model import batch reports `completed` with all four source, selected, written and verified
counts equal (4/37/37/37). The historical model records are in tenant `local`; the browser
acceptance account was an isolated `tnt_*` test tenant, so its empty catalog does not indicate
data loss. Nor do these counts prove that every legacy domain, credential, document or tenant
membership has been migrated. Full field- and behavior-level reconciliation remains open.

One read-only semantic discrepancy needs a separate migration decision: all 37 imported
tenant-scope model grants retain the legacy tenant identifier in `subject_id` while their
`tenant_id` is `local`. The former tenant-scope policy checked grant scope rather than that field;
row-count equality alone did not expose this discrepancy.
Do not rewrite those grant subjects without a reviewed source-to-target tenant mapping.

The model access policy now requires a tenant-scope grant's `subject_id` to equal the authenticated
tenant, and new grant writes reject a different tenant subject. A stored mismatched row therefore
cannot authorize a private model. Read-only shared-data checks found 37 active mismatched grants,
but zero private models attached to them; all 41 currently enabled models in `local` are
tenant-public, so this change does not remove that account's present model access. The old rows
remain intact for a controlled tenant-ID remap and UUID-v7 cutover. In-memory and PostgreSQL
model-catalog contracts plus API wiring passed 52/52 tests. After the browser session expired,
the specified account signed in again without saving credentials; its model picker showed
DeepSeek, MiniMax and Z.AI suppliers and a connected collaboration socket. That browser check
does not exercise a private-model tenant-grant path; the policy change itself is verified by the
focused service and API suites, not yet by a shared-account browser action.

Read-only Agent/plugin inventory further separates historical records from executable capacity.
Legacy `public.agents` has 9 rows, all soft-deleted; its 8 non-deleted Agent grants are all
disabled, while 18 release rows remain historical. KeeCo `local` has 14 Agent rows and 5 release
rows but no Agent installations or Agent-center grants, matching the signed-in account's empty
usable-Agent market. Legacy plugin packages contain 10 active and 1 archived package with 11
package revisions; KeeCo's 14 package rows belong to isolated `tnt_*` test tenants, not `local`,
and `local` has no plugin definitions or installations. The sole legacy runtime plugin installation
is `installed_disabled`. The 10 active legacy packages are a separate migration workstream from
the 52 global system offers that the user explicitly deferred. None can be labelled executable
merely by copying catalog rows: package bytes, provider bindings, grants and approvals must be
reconciled before activation.

A further read-only check of the shared database found that all 11 legacy package heads resolve
to their own `ready` revision. Each revision has a 423–583-byte manifest, a syntactically valid
SHA-256 manifest digest and source digest, and the same structural shape: `schemaVersion`,
`providerKind`, and an `mcp` descriptor with endpoint, transport, server identity, authorization
policy reference, discovery digest and allowed-method fields. These are legacy descriptors, not
the standard package artifacts or live resource/approval proofs required by the new importer.
The `local` tenant has zero rows in KeeCo's `plugin_packages`, `plugin_standard_revisions`, and
`plugin_installations`; the sole legacy runtime installation remains `installed_disabled`.
Manifest presence and digest syntax do not establish source-byte integrity, endpoint reachability,
current authorization, or permission to activate. No shared plugin row was changed by this check.

The unchanged client sends `tenantId` on market GET requests. The new installed-package route
initially rejected that parameter and the real Chrome page displayed `plugin_market_invalid_request`.
The shared market parser now accepts the hint only when it equals the authenticated actor's
tenant; it never changes the data scope. In the same real Chrome test-account page, the error
disappeared and the list truthfully showed no installations. A private-schema PostgreSQL test
also covers matching and mismatching tenant hints.

The live MCP acceptance created only a synthetic personal test account/package in `keeco`, then
revoked its approval and tombstoned its installation. The account and history remain as test
records; they are not migrated legacy data and were not silently deleted.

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

### Published Agent plugin binding and live MCP execution

Published Agent execution now consumes the candidate configuration's exact provider closure
instead of reducing it to a mutable plugin key and operation list. The immutable execution binding
seals the provider revision, source installation, source component, projection, interface and
policy digests alongside the actual package installation generation.

For standard MCP components, the trusted plugin target now resolves the stable component
capability from the current process owner's live ready bindings. It does not activate or acquire
resources during lookup. Admission and every dispatch re-check the target version and the live
operation set; provider, grant, installation or owner drift refuses before the model or MCP wire is
called. Release or revocation removes the capability immediately. Static operator-declared MCP
executors remain supported for their legacy package-key capability, but are no longer required for
published standard-package candidates.

A focused integration test drives the dynamic component capability through the production plugin
target, real `InstalledMcpOwner` and official SDK loopback peer, observes the actual `tools/call`
result, then revokes the installation and verifies that capability discovery disappears. A second
authority test proves that the real package installation is sealed under a synthetic component
capability and that policy/provider revision drift refuses dispatch.

A private-schema PostgreSQL integration now follows the complete production path in one test:
authenticated API registration, standard MCP import/install/approval/enable, Agent-facing plugin
projection, database model publication, native candidate build, exact package provider resolution,
validation, admission, release, installation and configuration closure. After the API closes, an
independent worker resumes the MCP owner and settles a published-Agent collaboration via a local
OpenAI-compatible HTTP fixture → real SDK `echo` tool call → second model response. The durable tool
call is `succeeded`, the peer observed `tools/call`, the second request contains the tool receipt,
and the outer collaboration reaches `succeeded`. This is an integration fixture, not evidence for
a real third-party model provider.

That private-schema PostgreSQL/official-SDK path now also rotates the worker after a successful
tool round trip, resumes the same published Agent and MCP installation under a fresh owner instance,
then checks three failure boundaries: cancelling during the native approval wait settles the outer
run as `cancelled` without another tool call; a model HTTP 503 settles it as `failed`; and an MCP
`isError` tool result settles it as `failed` with exactly one failing tool call. These assertions
do not yet simulate an abrupt owner crash or cancellation while a remote tool is already in flight.

A subsequent real Chrome run used the unchanged client and a private PostgreSQL schema on
`127.0.0.1:4311`: register a personal account, import/approve/enable an official-SDK MCP peer,
publish and install a native Agent with database model and plugin pins, select that Agent in the
composer, select the published catalog model, submit a new collaboration, grant the requested
one-time tool approval, and observe the MCP result in the final answer. Refresh preserved both
the completed plugin call and answer. The fixture is reproducible with
`node scripts/acceptance/published-agent-browser.mjs` and removes its private schema and temporary
artifacts on SIGINT/SIGTERM. It does not write the shared `public` or `keeco` schemas.

The specified shared account (`zhoupeng@tlaic.ac.cn`) was also used on the real `4310` browser
after this adapter change. Its fifth ordinary collaboration turn returned `五轮正常` and remained
visible after a page refresh. This confirms the existing account, model selection, WebSocket and
history path still work; because that tenant currently has no installed Agent, it is **not** a
browser proof for the new spaced-name mention recovery.

The browser exposed two additional migration seams. The legacy Agent-center projection said
`active` for every authored draft, while the unchanged composer lists only `enabled` Agents. It
now lists only live installed pins and projects `enabled`; uninstalled or revoked pins are absent.
The unchanged client submits a model catalog UUID, whereas an Agent release seals its logical
model ID; admission now accepts that exact catalog identity while retaining the immutable route,
provider and parameter checks. Backend regression tests cover both corrections.

The legacy composer token parser still splits `@Agent Name` at the first space; selecting an
Agent whose display name contains spaces can silently omit its structured Agent ID. The browser
acceptance used `BrowserMCPAgent` to exercise the underlying path. A subsequent backend compatibility
adapter now restores a uniquely matched, currently installed Agent for a new or existing
collaboration only when `input.userText` and `input.text` prove the exact legacy truncation. In an
existing collaboration, `waiting_input` retains priority: its answer does not start a new Agent
Run. Ambiguous names and mismatched submitted text are rejected; unrelated `@` text is not inferred.
Session-bound WebSocket tests cover new and existing `run.start` / `message.send`, waiting answers,
mismatch and ambiguity. The unchanged client's exact JSON reference-message wrapper is preserved
while the Agent-name fragment is removed; malformed wrappers fail closed. Extra composer tags remain
outside this strict recovery path, and the spaced-name path has not yet been exercised in Chrome
with an installed Agent. The default smart-entry model also cannot parse this deliberately minimal
fixture's response; acceptance used “新建协作”.

The browser also allowed a standard plugin to be selected in an otherwise free collaboration,
but that run used the plain model and never called the plugin. This preserves the backend's
published-Agent authority boundary; the UI should not imply that merely selecting a plugin grants
an executable capability. The exact free-run request/entry-plan presentation still needs a
separate compatibility check.

Follow-up verification traced that mismatch to the legacy `message.send`/`run.start` WebSocket
adapter: the unchanged client transmitted `plugins` and `capabilityMode`, but the adapter silently
discarded both. Explicit choices now fail closed for a free run or unsupported auto-mode selection.
Manual mode with a published Agent instead drafts and confirms an immutable entry plan, pins the
exact selected provider closure, and returns the usual legacy run snapshot. Request-key replay
returns the same run. A `message.send` answer to a waiting planned run keeps its admitted plugin
selection; attempts to change that selection are rejected before the answer is applied. This keeps
the existing Agent authority boundary; it does not make the 52
deferred global system offers executable.

The real Chrome follow-up used the isolated `4311` fixture and found that entry-plan confirmation
incorrectly compared the frontend's model catalog UUID only to the published model's logical ID.
Confirmation and waiting-input continuation now accept either identity only when the same pinned
model catalog ID is present. After the fix, Chrome selected the fixture's published Agent, database
model and MCP plugin in manual mode, submitted a collaboration, approved one exact tool call,
observed the real MCP `tools/call` and received “MCP browser round trip complete.” Refresh retained
the completed call and answer. The first refresh did not restore the manual plugin selection in the
composer; the run projection now reads only the immutable plan bound to that exact run and emits
its UI-safe requested plugin combination and manual mode. WebSocket tests cover this projection;
a second Chrome run after restarting the fixture confirmed that refresh now retains “插件，当前 1 项”
alongside the completed call and answer.

The automatic-mode gap was addressed in the later follow-up below: with a published Agent, its
available plugins are now sealed in the entry plan alongside explicit choices. This earlier Chrome
run verified the manual path only. The existing `@Agent Name` parser gap for names with spaces
remains in the unchanged frontend, and no shared-tenant Agent/plugin availability is implied.

The follow-up on the shared `4310` application used the migrated
`zhoupeng@tlaic.ac.cn` account, not the isolated fixture. Login succeeded and the personal center
showed the expected email and name. The personal “model access” page showed no _personal_
providers or models, while the shared model catalog displayed tenant-authorized, callable models
(including GLM, DeepSeek and Qwen), and the collaboration model picker listed Z.AI, DeepSeek and
MiniMax choices. The tenant user-management page reported 100 users. These observations establish
that this account and tenant model catalog are not absent from the configured shared database; they
do not prove that every legacy row or credential has been reconciled. The same account's
collaboration plugin picker returned “no available plugins”. That result is consistent with the
decision not to migrate the 52 legacy global system offers, and means real-account plugin execution
cannot yet be accepted against the shared application. The market's Agent tab also said “no usable
Agents”, so the real account has no published-Agent execution authority. The isolated
published-Agent/MCP test above tests the execution path without installing fixture capabilities
into the shared tenant.

A real-account minimum turn then exposed two independent compatibility breaks. The unchanged
composer sends `modelPreference: "auto"`, which the WebSocket adapter had treated as a literal
catalog identifier (`model_unavailable`). It also sends neutral `standard` thinking and `balanced`
speed hints for imported models whose protocol capabilities declare no parameter controls
(`model_parameters_invalid`). The collaboration service now first attempts the exact preferences,
then retries its read-only model preflight after dropping only unsupported neutral hints; explicit
canonical parameters and non-neutral choices still fail closed. The WebSocket adapter treats the
`auto` sentinel as default selection. The smart-entry route's prior `{resolved:false}` placeholder
was invalid under the unchanged client contract; the canonical `/api/v1/entry/resolve` handler and
its thin legacy alias now return a valid, explicitly independent no-target decision while related
Matter ranking remains unmigrated. This does not invent a related Matter or claim smart routing.

After reloading the local API on `4310`, the signed-in account submitted the minimal prompt through
the unchanged smart-entry UI with automatic model selection. The page displayed the actual model
answer “正常”; a browser refresh restored the user message and answer from the persisted
collaboration. The failed pre-fix diagnostic turn remains in this account's history; it was not
deleted. This verifies one basic real-provider collaboration turn, not all models or long-running
collaboration recovery paths.

A second real-account turn completed in the database, but the live browser hit the original
client's error boundary: `visibleOfficeAgentMessage` received an undefined message and called
`.trim()`. Refresh rendered both answers but mislabeled the second user message with the first
turn's title. The native-to-legacy Run projection now carries the persisted prompt as `message`
and a complete goal shape on every REST/WebSocket snapshot; the collaboration list summary also
carries the latest Run prompt instead of leaving the client to fall back to the collaboration
title. A two-turn API regression checks summary, history and detail separately. After rebuilding
and restarting the local API, Chrome showed the correct second-turn user prompt. A third turn
submitted through the same signed-in session, received a real model answer, remained on the page
without a new render error, and restored all three distinct prompts and answers after refresh.
This verifies ordinary multi-turn submission and history recovery, not every steering, approval,
agent, plugin or long-running recovery path.

The multi-turn batch passed its focused API/WebSocket and coverage-ledger tests, lint, typecheck,
all 390 unchanged-client test files (2984 assertions), server/client build, Prettier and the
read-only frontend contract baseline. A single-invocation `npm run check` did not pass: its first
backend run exposed the expected source-locator drift until the coverage ledger was regenerated;
the second backend run passed 3451 assertions but one A2A loopback `GetTask` test ended with
`ECONNRESET` under full-suite load. That A2A file passed all 38 assertions when run alone. These
results support this collaboration fix but do not erase the full-suite flake or establish a green
single-invocation check.

This browser-fix batch passed 51 focused backend tests, lint, typecheck, server/client builds,
Prettier and the read-only three-file frontend baseline. The full backend run passed 3450 tests
but had one timing-sensitive automation recovery failure; that unrelated file passed 7/7 when
re-run alone. The full unchanged-frontend suite passed all 2984 assertions but exited nonzero
because a Tiptap editor teardown timer threw after the jsdom environment closed; its originating
file passed 3/3 alone. Thus this batch does not claim a clean single-invocation `npm run check`.

The test exposed a genuine admission gap: the legacy MCP provider snapshot required HTTPS even
when a separately approved standard MCP installation used loopback HTTP. Provider snapshot
validation now permits only literal loopback `127.0.0.1` or `::1` over HTTP; public HTTP and URL
credentials remain rejected. The approval and endpoint policy are still checked independently.

### Collaboration plugin selection and published-Agent admission

The collaboration plugin catalog is no longer a placeholder. The canonical
`GET /api/v1/collaboration-plugins` route and the unchanged frontend's thin
`GET /api/runtime/v1/collaboration-plugins` alias project the same current-process-owned,
approved and ready standard MCP catalog. An unavailable catalog returns 503 instead of a fake
empty success, and the browser wire shape is the existing `{items:[...]}` contract.

Entry-plan plugin selection now remains inside the published Agent authority:

- free runs cannot gain plugin capabilities;
- every global selection and per-Agent override must be present in each affected Agent's durable
  candidate configuration;
- the immutable plan stores the UI-safe provider revision refs and an exact non-secret
  provider/source closure for each Agent;
- confirmation re-parses those facts, checks selection/ref agreement, re-resolves the same
  publication and refuses Agent or provider drift before creating a run;
- the branch submission carries only the selected `plugin.*` capabilities while retaining
  non-plugin tools from the published Agent; and
- execution admission treats an explicit tool list as a narrowing of the published release, never
  as authority to widen it. Dispatch retains the existing provider, installation, owner, policy
  and operation revalidation.

Focused tests cover canonical/legacy catalog projection, no-catalog fail-closed behavior, free-run
rejection, exact plan refs, successful branch binding, provider drift and execution-tool narrowing.
The unchanged browser was exercised with a new real personal account: the runtime WebSocket
connected, the plugin dialog loaded the new endpoint without an API error and truthfully displayed
no plugins because that account owns no active installation.

### Post-start plugin projection and truthful model defaults

The collaboration run plugin surface now reads the exact inner execution bindings rather than
returning a placeholder empty array. Canonical
`GET /api/v1/collaboration-runs/plugins` and its thin `/api/self/v1` alias verify tenant,
workspace and current human membership; verify that the requested outer run belongs to the
collaboration; then project each branch's sealed plugin package, installation, operations and
closure token without exposing the private inner Run id. A missing sealed child ledger row returns
503 instead of being misrepresented as an empty plugin selection.

The current execution closure has no mutable durable revision boundary. Both canonical and legacy
revision commands therefore return a typed 409 immutable-closure conflict, and every projected
group reports `canRevise: false`; the implementation does not pretend to support safe mid-run
attachment changes. New selections continue to belong to a new entry plan/run.

The original client no longer defaults a signed-in account to the hard-coded
`sophnet/qwen3.7-plus` identifier. It defaults to `auto`, so an empty tenant catalog is shown as
automatic selection and the runtime-mode catalog remains the authoritative execution gate. This
removes a misleading label without making an unavailable model executable.

### Independent worker MCP ownership and lease format

The independent execution worker now assembles the same standard MCP owner, identity-backed
resource permissions and dynamic component executor as the API. Each dispatch pass first resumes
recoverable bindings; shutdown waits for MCP transport release and its durable suspended receipt
before closing the shared database pool. The executor lives in `@keeco/protocol-mcp` so both
processes use one operation and outcome mapping.

A private-schema PostgreSQL test found that migration `0107` rejected valid owner lease timestamps:
its regular expression used doubled backslashes in a standard SQL string. Migration `0108`
replaces that check with an unambiguous numeric date pattern. The regression activates a real
loopback MCP package through the API, rejects a malformed lease, closes the API, recovers the
component in an independent worker, observes its dynamic capability and tool discovery, then
confirms worker shutdown suspends the binding and closes the transport.

The development database did not apply `0108` during API startup. The first live acceptance
therefore failed at activation on the old check constraint. Running the explicit
`npm run db:migrate -- --config config/local.yaml` command applied `0108`, after which the same
real SDK-backed acceptance passed. The failed attempt's exact test-owned installation and approval
were revoked and tombstoned through the API; successful attempts also cleaned themselves up.

### Browser plugin configuration contract

The real browser exposed a catalog-shape mismatch: standard MCP plugins had
`configurationRequired: false` but `configurationStatus: configured`. The unchanged client treats
every status other than `not_required` as configurable, opened a personal-configuration pane and
received `plugin_configuration_unavailable`. The current catalog, sealed collaboration-run and
native Agent-execution projections now say `not_required` for configuration-free standard MCP
components. With an active SDK-backed
package, the browser showed `probe`, its detail said “无需额外配置”, manual selection changed from zero
to one, and the console had no errors or warnings. After the acceptance command revoked the
approval and tombstoned the installation, a fresh browser load showed no available plugins.

## Validation evidence

- Catalog-pagination follow-up: the enterprise catalog now emits a structured `v2` cursor and
  reads previously issued `v1` cursors by splitting their composite key before the PostgreSQL
  comparison. A PostgreSQL regression pages through three package keys in one source with
  `pageSize=1` and rejects a malformed cursor. The focused market and API-ledger files passed
  35/35. The full `npm run check` passed: 309 backend files / 3518 tests, 390 client files / 2984
  tests, lint, architecture guards, typecheck, production builds and Prettier. The three original
  frontend contract files remained unchanged. A browser fixture with multiple catalog items
  remains to be checked.
- Unbound-catalog projection follow-up: the focused PostgreSQL market and API-ledger tests passed
  36/36; `npm run build`, the full client suite (390 files / 2984 tests), and repository-wide
  Prettier passed. `npm run check` passed lint, architecture guards and typecheck, but its backend
  phase ended at 3510 passed / 1 failed when the existing automation recovery test timed out
  under full-suite load. That exact file immediately passed 7/7 in isolation; this is not a green
  single-invocation full gate. Real Chrome confirmed the blocked plugin action and a sixth
  completed collaboration round after the supervised API restart.
- Automatic-plan MCP follow-up: private-schema published-Agent/installed-MCP test passed 1/1,
  including exact approval before the peer call and a final model answer. TypeScript, targeted
  ESLint and Prettier passed. The full `npm run check` reached 3472 passing backend tests and one
  failing new Office text-service test in files concurrently edited outside this follow-up;
  it stopped before client tests/build/format. This is not a green full gate and does not change
  the separate 2984-client-test evidence from the preceding follow-up.
- Automatic-mode follow-up: the collaboration entry-plan/WebSocket and automation-recovery focus
  passed 91/91 tests; TypeScript, lint/architecture, client tests (390 files / 2984 tests),
  production build, the unchanged three-file frontend baseline and Prettier on the changed files
  passed. Two full `npm run check` attempts did **not** pass: the first had one previously observed
  automation recovery race (3455 backend tests passed), which was stabilized by waiting for the
  durable terminal state; the second had one Office ZIP worker failure (3456 backend tests
  passed), and that Office file passed 6/6 immediately in isolation. Office/Document files were
  being edited concurrently outside this follow-up and are not included in its commit. This is
  not evidence of a green single-invocation full gate.
- After the supervised `4310` service loaded the new build, real Chrome remained signed in as
  `zhoupeng@tlaic.ac.cn`. A fourth collaboration turn returned the requested “四轮正常”; reloading
  the page retained all four distinct prompts and replies. The same account's automatic plugin
  chooser still displayed “暂无可用插件”, so this browser check is collaboration persistence evidence,
  not shared-tenant plugin execution evidence.

- This follow-up's final `npm run check` passed: 304 backend files / 3444 tests, 390 frontend files /
  2984 tests, lint, architecture guards, typecheck, server/client builds and Prettier. The
  unchanged frontend contract baseline verified all three tracked files. The API coverage ledger
  was regenerated without changing its 537-entry status counts, and its validator passed.
- Real Chrome published-Agent flow: one-time approval was requested, the SDK MCP peer received a
  tool call, the collaboration displayed a completed plugin invocation and the model's final
  response, and a reload preserved both. The synthetic account, model, package and Agent existed
  only in a random schema of `.local/test-database.yaml`.

- Published-Agent/MCP worker loop and endpoint-boundary focus: 3 files, 28 tests passed in an
  isolated PostgreSQL schema and local HTTP fixtures. The subsequent full `npm run check` passed:
  303 backend files / 3442 tests (3 files / 32 tests skipped), 390 frontend files / 2984 tests,
  lint, architecture guards, typecheck, server/client builds and Prettier. The three unchanged
  frontend contract files also passed the read-only baseline check.
- Standard-market bridge follow-up: private-schema PostgreSQL/API tests passed (3 focused files,
  16 tests), including failed-owner cleanup, idempotency replay, tenant-hint denial and unbound
  market-release refusal. The corrected installed-package page loaded in real Chrome without its
  previous query-parameter error; the synthetic tenant correctly showed an empty list.
- The latest complete `npm run check` passed: 302 backend files / 3438 tests, 390 frontend files /
  2984 tests, server and client builds, lint, architecture guards, typecheck and Prettier. An
  earlier full-suite run had one timing-sensitive failure in the unrelated automation worker
  recovery test (`requests` observed before its model call); its exact file passed 7/7 in
  isolation, and the later complete suite passed 3438/3438. The timing risk remains worth a
  dedicated test-stability follow-up.
- `npm run check`: passed.
- Backend Vitest: 298 files passed, 2 skipped; 3426 tests passed, 26 skipped.
- Frontend Vitest: 390 files passed; 2984 tests passed.
- Server and unchanged client production builds: passed.
- ESLint, architecture guards, TypeScript project build and Prettier check: passed.
- Final focused MCP ownership, storage, dispatch and API/browser shutdown tests: 5 files, 42 tests
  passed.
- Published-provider and dynamic MCP execution focus: 4 files, 120 tests passed; the full gate then
  exercised the same additions in the 3426-test backend suite.
- Collaboration-plan/plugin focus: 5 files, 131 tests passed; WebSocket and API-ledger follow-up:
  2 files, 72 tests passed.
- Previous full backend suite: 300 files passed, 2 skipped; 3435 tests passed, 26 skipped.
- Latest full `npm run check` after the browser configuration-status fix: 301 backend files
  passed, 2 skipped; 3436 backend tests passed, 26 skipped; 390 frontend files and 2984 tests
  passed. Lint, architecture guards, TypeScript, production builds and Prettier passed.
- The configuration-status fix passed its focused catalog and run-projection tests (2 files,
  6 tests) and a server production build before real-browser retesting.
- The first current frontend full-suite run had one unrelated timeout in
  `WorkflowCanvas.render.test.tsx` after 2983 passes. The exact 50-test file then passed, followed by
  a clean full rerun: 390 files and 2984 tests passed. Production build and Prettier check passed.
- API coverage ledger validation: passed with the incompleteness counts recorded above.
- Real browser: the active package appeared as `probe · mcp:probe` in the installed-plugin chooser.
- Current browser regression: the authenticated personal session showed `自动选择`, the collaboration
  WebSocket connected, and the plugin chooser truthfully showed no available plugins for its empty
  tenant catalog. The browser console had no warnings or errors.
- Independent worker MCP recovery: a real package was activated through authenticated API routes
  in a private database schema, then resumed after API shutdown. Its dynamic capability was
  available to worker admission and released on worker shutdown; an invalid lease was rejected.
- Database socket failure boundary: checked-out PostgreSQL clients retain an error listener for
  their full physical lifetime. A socket timeout still rejects the transaction and retires the
  unqueryable client, but no longer exits the Node process through an unhandled `Client` event.
- WebSocket shutdown boundary: established browser sockets are terminated during Fastify
  `preClose`, before resource owners and the database pool are disposed. The focused production
  wiring test closes an application with a live collaboration socket within its two-second bound.
- MCP owner recovery: migration `0107_mcp_owner_leases.sql` adds a durable takeover boundary.
  Lease-aware owners renew while live, stop admission one cleanup deadline before expiry, close
  their real transport, and only then permit a new owner token to resume after re-verification.
- Real-browser shutdown: with both the collaboration WebSocket and Vite HMR upgrade open, SIGINT
  completed in roughly 2.5 seconds. The trace showed agent dispatch at 0ms, collaboration
  reconciliation at 2.37s, both upgrade owners at 2ms, every business owner at 2–3ms, and the
  PostgreSQL pool at 80ms; the ten-second watchdog did not fire.

The frontend test run still emits its existing jsdom limitations for CSS parsing, pseudo-element
`getComputedStyle`, canvas and `window.open`; these messages did not fail the suite.

Existing live rows created before migration `0107` are backfilled with a null lease and remain
fail-closed: null is not treated as expiry proof. They still require a trusted remote-release
receipt or an operator procedure that independently proves the old process is dead. The exercised
database currently contains only released MCP tombstones and no live pre-lease row.

## Remaining migration gaps

### P0 — Full browser collaboration with a published Agent and tool remains open

The earlier empty-model observation applied to a fresh personal test tenant, not the migrated
`local` tenant. A later isolated browser smoke test composed a real database-backed OpenAI-style
model route and completed the unchanged client's first collaboration turn, response, refresh and
history reload; see [browser collaboration smoke](2026-09-23-browser-collaboration-smoke.md).
That closes the narrower "no executable single-turn collaboration" finding, not the complete
published-Agent path. The next acceptance must publish an Agent whose candidate configuration
pins an active standard MCP component, then exercise model → tool → model, persistence, reconnect
and cancellation from the original page. An empty tenant must still refuse execution truthfully.

The independent-worker PostgreSQL test now goes beyond a direct Agent submission: it drafts and
confirms an **automatic** plugin plan for the published Agent, proves the MCP peer receives no call
before an exact collaboration approval, then completes model → MCP tool → model after approval.
This exercises the new automatic plan against a real installed MCP resource in a private schema;
it still does not substitute for original-page cancellation and reconnect acceptance or make a
plugin available in the shared `local` tenant.
The inner execution authority already intersects an installed Agent's published tool closure with
the collaboration branch's explicit tool list before sealing its binding; the model reads that
sealed binding, not the untrusted request list. A suspected manual-exclusion bypass was therefore
not reproduced. The existing authority test covers an empty and a narrowed tool request, while
the new private-schema test covers the automatic all-available case through the worker.

### P1 — Plugin market and standard package lifecycle are not unified

The unchanged composer defaults to automatic capability mode and permits explicit plugin
preferences in that mode. Its previous WebSocket adapter rejected those preferences, while an
Agent run with no explicit preferences bypassed the immutable entry-plan closure. The adapter now
drafts and confirms a pin-proven plan for either mode when a published Agent is selected. Manual
mode seals exactly the requested plugins; automatic mode seals the plugin pins in that Agent's
published candidate configuration, validates explicit choices against that set, and honors
per-Agent exclusions. The execution authority separately requires each installation to remain
enabled and active at submission and tool dispatch. The confirmed run and reloaded history preserve the requested mode
and UI selection. Without a published Agent, explicit plugin choices still fail closed; free-run
automatic discovery is not implemented. This does not make the unmigrated legacy packages usable.

A later business-service review found one remaining bypass beneath that adapter: a direct
`submitRun` with a plugin-bearing published Agent, or a caller-supplied `agentPlugins` closure,
could still skip plan confirmation. Direct submissions now refuse with `rejected-plugin-plan`;
REST and WebSocket callers receive `PLUGIN_PLAN_REQUIRED` / `plugin_plan_required`. A confirmed
plan remains the runnable path, and no-plugin Agent submissions remain valid. The in-memory and
PostgreSQL entry-plan tests plus WebSocket tests passed 87/87 after this change.

The market catalog, release admission, install planning and preview surfaces exist, but
this follow-up now bridges standard MCP package revisions to market install, list, activation,
revocation and retirement using the durable standard service and exact owner receipts. The
activation idempotency key has a durable command receipt so replay after later disable cannot
reactivate a package. Activation failure projects `unavailable` and permits cleanup. Real
PostgreSQL tests cover this lifecycle, failure, replay and cross-tenant denial. A later in-app
browser run used an isolated API on `127.0.0.1:4311` and a standard MCP package backed by the
official SDK. The tenant console's "已安装插件" region displayed the package as "已启用" with a
revocation control. The collaboration chooser displayed its live `probe` operation and the detail
correctly said "无需额外配置". The acceptance then disabled the package, revoked its approval and
tombstoned the installation; after page reload the chooser count fell from one to zero. The
package was not a market-managed release, so this does **not** close marketplace
discovery-to-install. The enterprise catalog remained empty, correctly distinct from installed
standard packages. Directly opening `/tenant/plugins` without the route's `tid` query leaves the
unchanged client without a selected tenant; normal navigation adds `tid` and shows the installed
package. This deep-link limitation remains open under the unchanged-frontend constraint.

An admitted enterprise release can now explicitly carry `standardPackage: { packageId, digest }`.
Admission checks the exact same-tenant, same-key standard revision and permits only MCP-only
components; catalog reads verify the binding again rather than trusting stored display JSON.
The unchanged market detail page's preview and plan submission now install through the durable
standard service, checking current release, exact package digest, plan expiry, tenant scope and
idempotency. A private-schema PostgreSQL test exercises successful installation, replay,
cross-tenant and digest rejection, release-ID collision rollback, and stale-plan denial. This
does **not** make existing unbound entries installable: their previews still have
`standard_package_binding_unavailable`. No legacy `system` offer was migrated. A controlled
browser fixture for this new market-managed path and a user-facing package admission workflow
were still pending at the binding-only checkpoint. Timed activation leases, generic installation queues, plugin configuration
and standard `agent-skill` ownership remain unavailable, rather than being reported as successful.

A disposable browser acceptance fixture now starts the unchanged client and the assembled API
against a random schema in the dedicated test database, with copied standard package bytes and
an exact market release binding. The real browser showed the enterprise card, enabled Install,
the dependency-digest confirmation, and the successful installed-but-disabled operation.
This exposed a stale catalog projection: the detail still said `not-installed` and allowed another
click. Catalog list/detail and previews now read the durable standard installation and block
repeat install (or an implicit upgrade) without trusting saved display JSON. The private-schema
test covers the transition; the browser reload then showed `installed_disabled` and a disabled
Install action with `already_installed`. Immediately after submit, the unchanged client keeps its
cached catalog document until reload; no frontend contract or component was changed. The fixture
was stopped and its random schema/artifact directory removed. This proves market discovery and
installation in a real browser, not market-managed MCP activation or end-to-end tool execution.

### P1 — Published-Agent worker failure and cancellation parity

The independent worker now assembles an `InstalledMcpOwner`, resumes released or expired leases,
and projects the same dynamic standard MCP component capability as the API. The new private-schema
test proves a published Agent's complete model → MCP tool → model success path, including sealed
model/tool configuration and terminal collaboration settlement. The same private-schema test now
holds an SDK-backed MCP `tools/call` after the peer receives it, cancels the outer collaboration,
and checks that the inner call is `unknown`, the outer Run is `cancelled`, and a fresh worker does
not resend the call. Graceful worker rotation and model/tool failure settlement are also covered.
Abrupt owner-process loss during a call and a real-browser cancellation/reconnect trace remain
open; graceful rotation does not establish crash recovery under that race.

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

Follow-up: the Gateway CSP now permits `script-src 'wasm-unsafe-eval'` in both bundled and
development UI modes while leaving JavaScript `'unsafe-eval'` forbidden. Header regressions passed
in the foundation and dev-proxy suites (21/21), and targeted lint/typecheck passed. The shared
`4310` process was still serving its previous CSP at this check; it was not restarted while another
task was using that process. A live browser reload after deployment is still required before this
item can be called browser-verified.

### P2 — Local marketplace source and representative data

The fresh tenant's plugin market is empty because no community source or releases are configured.
This is not an API fabrication bug, but it prevents browser verification of discovery-to-install.
A deterministic local fixture or controlled source is needed for repeatable acceptance.

A later Chrome recheck of the specified shared account found one enterprise catalog item,
`Flow Package` (`flow-pkg-4a2b2b07`), while the Agent tab still said no usable Agents. The item
matches the repository's synthetic P19 batch-3 acceptance script, not a migrated legacy offer.
Its detail page said `not-installed` and displayed an Install action. A read-only database check
found that this stored display still had `catalogOnly=false` and `actions.install.executable=true`,
while the `local` tenant had no matching `plugin_packages` row or standard revision. The API source
already generated a blocked action for new
rows, but its catalog reads returned the old JSON unchanged. Catalog list and exact-entry reads
now force unbound releases to `catalogOnly=true` and the install action to disabled with
`standard_package_binding_unavailable`; a PostgreSQL regression test seeds the stale JSON and
checks both responses. This is an accuracy/fail-closed correction, **not** a working installation.
After `npm run build` passed, the supervised `4310` API process restarted onto the new build.
The shared-account Chrome page then showed a disabled Install button,
`standard_package_binding_unavailable`, and `尚无可安装发行` for this item. The same browser visibly listed callable model entries,
consistent with its already completed ordinary collaboration turns and inconsistent with a claim
that all models had disappeared.
After the restart, the same existing collaboration retained its five earlier replies and a sixth
browser-submitted round returned the requested `六轮正常`; the UI reported its WebSocket connected.

The catalog's previous unsigned `v1` pagination cursor packed `(sourceNamespace, packageKey)`
into one NUL-delimited value but compared it to only the SQL `source_namespace` column. That
skipped later package keys from the same source and could pass NUL into a PostgreSQL text
parameter. Catalog reads now split legacy cursors and compare both columns, while new cursors
encode the fields separately as `v2`. This fixes directory pagination without admitting or
installing any additional release.

### P1 — Historical plugin-market offers are still only in the legacy schema

Read-only reconciliation on the shared `tongminglaic` database found 53 legacy offers and 99
revisions in `public`, versus zero offers in `keeco`. Of the offers, 52 are global `system`
offers and one belongs to the old tenant. Their snapshots use the legacy PascalCase document
shape, while the new market reads camelCase documents and scopes reads to the authenticated
tenant. The owner chose to defer migration of the 52 global `system` offers in this phase; their
source records must be preserved, not treated as retired or deleted. The one tenant offer still
needs a reviewed tenant mapping, document conversion, digest and dependency reconciliation, and
fail-closed execution availability before any shared-data apply. Blind row copying would risk
advertising an unbound capability as usable: its legacy revisions reference a `pluginruntime`
grant in the old tenant, not a verified new standard-package installation. The absence in the new
catalog is not evidence that the source records were deleted.

## UUID v7 first-turn browser follow-up

The shared `keeco` schema was still at migration `0109` while the running API
already called `collaboration_initial_requests`; the unchanged browser showed
an optimistic first message stuck at “正在准备回复”, but no collaboration row was
committed. Read-only checks identified the missing table. Only schema-safe
`0110` (new-account UUID v7 function) and `0111` (first-turn request mapping
table) were applied in one transaction, with checksums recorded. They do not
rewrite existing user, model or collaboration rows. Migrations `0113` and
`0114` rewrite historical numeric IDs and remain deliberately unapplied on
the shared database pending backup, stopped writers and rehearsal.

After that correction, the specified shared account created a new collaboration
from the original page. Its URL used unprefixed UUID v7
`01a0ce46-0223-76fe-be4c-34abd4e86936`; the real model returned
“UUIDv7 回归已收到”, and refresh restored both the user message and answer with
the WebSocket connected. Older `colb_*` collaborations remained visible. This
proves new first-turn persistence and history replay in the real browser, not
an all-domain historical ID cutover or Office tool execution.

The readiness probe previously checked only `keeco_metadata`, so the shared
schema at `0109` was reported ready even though the first-turn write required
`collaboration_initial_requests` from `0111`. It now requires both the exact
`0111` migration receipt and that table. A private-schema PostgreSQL test
checks each missing state and the ready state; focused storage/foundation tests
passed 18/18. This changes readiness reporting only: the shared `4310` process
has not yet been restarted onto this build, and the deferred `0113`/`0114`
historical UUID rewrite remains outside the readiness requirement.

## Recommended next implementation order

1. Verify the spaced-name installed-Agent path in Chrome with an isolated live package/Agent,
   and evaluate the remaining extra-composer-tag combinations without changing the client source.
2. Extend the published-Agent worker integration from verified graceful rotation and settled
   failures to abrupt owner loss and in-flight cancellation, checking the exact external side-effect
   receipt and outer settlement under those races.
3. Extend the controlled browser fixture from verified market discovery/install to MCP
   approval, activation, collaboration tool use and retirement; then add a user-facing admission
   workflow without changing the pinned client.
4. Add the standard `agent-skill` owner, then close the browser CSP issue independently.

The broader migration remains active. In particular, S4-style migration completion cannot be
claimed without old-data reconciliation, credential/byte verification, writer stop, cutover and
rollback evidence.

## Shared-account browser recheck after the MCP cancellation batch

The existing Chrome session on `127.0.0.1:4310` remained authenticated as
`zhoupeng@tlaic.ac.cn`. Its UUID-v7 collaboration still displayed the persisted
“UUIDv7 回归已收到” reply and reported a connected WebSocket. The collaboration
plugin chooser now listed `KeeCo Office`, while the Agent market still said
“暂无可使用的智能体”. This is a catalog observation only: the current free-run
WebSocket admission rejects explicit plugin selections without a published
Agent (`plugin_selection_requires_agent`), so the chooser's automatic-capability
copy is not proof that this account can execute that plugin in a free run.
Office/Document implementation is being handled separately; no Office action
was selected or invoked in this recheck.

The standard Agent Plugins `agent-skill` component remains a distinct migration
gap. Package parsing preserves its `SKILL.md` and asset inventory, but production
`StandardPluginService` assemblies register only the `mcp-server` owner. The
standard enable path checks every component owner before activation, and the
existing installation test expects `owner_unavailable` for an unbound skill.
This is a correct fail-closed result, not usable skill runtime ownership. A real
owner must provide durable acquisition/fence/release receipts and connect the
verified instruction bytes to the Skill publication/execution authority before
such packages may be advertised as active. A metadata-only owner would turn a
blocked package into a misleading success.

The isolated published-Agent browser fixture uses a separate test account and
private schema. It was started and stopped without login or MCP calls during this
recheck because the owner had specifically requested debugging with the shared
account. Browser acceptance of the spaced-name installed-Agent path therefore
remains open pending a permitted isolated test account or a usable Agent for the
specified account.

## Shared-account eighth-turn browser check and current blockers

The existing Chrome session for `zhoupeng@tlaic.ac.cn` was used against the
running single-port application at `127.0.0.1:4310`. In the historical
`colb_fa465d0839684e318ca7482c` collaboration, the original page loaded the
previous seven user/reply pairs. The socket briefly displayed “连接正常，实时订阅恢复中”
during history recovery, then showed “已连接”. A browser-submitted eighth turn,
“迁移联调第八轮：请只回复‘八轮正常’。”, reached model execution and rendered “八轮正常”.
After a full page reload, both the request and answer were still present. The
new outer Run was `01a0cedd-d6bf-7605-b880-40b6d649c139` (unprefixed UUID v7);
the older collaboration and first six Run IDs remain historical prefixed IDs.
This verifies current deployed ordinary collaboration admission, execution,
a connected WebSocket status and durable browser replay; the page alone does
not isolate WebSocket delivery from query refresh. It does not verify the latest
source commits: the supervised API process had started before those commits.

The same account's collaboration plugin chooser listed `KeeCo Office`, but no
Office action was selected or invoked because that implementation is owned by
another task. The Agent market still displayed “暂无可使用的智能体”. The sole enterprise
market card, the synthetic `Flow Package`, showed a disabled Install button,
`standard_package_binding_unavailable`, and “尚无可安装发行”. This is an accurate
refusal for an unbound display offer, not usable plugin execution or evidence
that legacy packages were migrated. The 52 global `system` offers remain
explicitly deferred by the user.

The production Agent graph path remains the principal blocker to proving the
original Agent editor → debug → publish → installed Agent → plugin-bearing
collaboration journey. Current source still throws `agent_graph_unsupported`
from debug compilation and installed-release resolution; the production
agent-pin adapter also rejects graph specs. A static graph build and a
fixture-backed GraphRunDriver are insufficient. Any implementation must first
verify the exact native artifact and runtime requirements, then compose a
production `GraphExecutionPort` that uses the sealed model/plugin closure and
existing Run/Call/Checkpoint authority; only after that may the debug and
publication gates open. Keeping those gates closed is preferable to silently
running the generic Agent loop and discarding the editor's graph semantics.

## WebSocket workspace boundary and generated-ID follow-up

The authenticated legacy WebSocket reader checked tenant and active membership but omitted the
workspace check already present in the modern collaboration API and legacy HTTP handlers. A
member shared across workspaces could therefore subscribe by knowing another workspace's
collaboration ID. Commit `8177daa` adds the configured workspace to the common WebSocket read
gate, which covers both the read-only channel and the runtime subscribe/replay path. A real
loopback WebSocket test creates a collaboration in a second workspace for the same tenant and
same user; both endpoints refuse it and leave zero event subscriptions. This is a source-code
and socket-test result, not yet a deployed-browser test of a multi-workspace account.

The same commit replaces KeeCo-generated millisecond/prefixed chat-completion response IDs on
both gateway surfaces and Echo tool-call IDs with unprefixed UUID v7 values. Repeated-call tests
assert valid, distinct IDs. Provider-supplied IDs, opaque protocol tokens, content digests and
historical stored IDs are not rewritten by this change.

## Ninth-turn replay performance and browser recheck

The `4310` launchd API process was older than the current built server. After a server build and
controlled restart, the same shared account still authenticated and loaded the historical
collaboration. A protocol-level subscription to its 81-event backlog received all events and
the ordered acknowledgment, but took about 38 seconds. Repeated historical events of one Run
were each re-reading its full durable run projection. The runtime channel now reuses one
projection per Run within a replay only; live events still read fresh state, and each emitted
event still passes the membership, tenant and workspace gate. The same authenticated socket
probe then took about 9 seconds for 81 events and the acknowledgment. A focused test proves
that historical events share one projection while a later live continuation gets a fresh one;
the three WebSocket suites passed 91/91 tests.

In real Chrome with `zhoupeng@tlaic.ac.cn`, the existing collaboration reached “已连接” after
replay. A ninth browser-submitted turn returned “九轮正常”. Reload restored that request and answer
and returned to “已连接”. The new Run ID is an unprefixed UUID v7. This is an ordinary model and
collaboration proof, not proof of Agent graph publication or legacy plugin activation.

During earlier debugging, the page twice presented “登录已过期” although the account's recently
minted `identity_sessions` row was still unrevoked and within its database expiry. A temporary
frontend diagnostic showed `/api/center/v1/me` and several self APIs returning 401 after the
page had lost authenticated state, but did not establish whether the browser cookie was absent,
overwritten or rejected. That diagnostic was removed; the cause remains an open auth/session
investigation rather than a claim that the stored user or session data was deleted. No legacy
`public` rows or historical KeeCo IDs were changed by this performance fix.

The parallel isolated Office browser fixture was subsequently found on another `127.0.0.1`
port in the same Chrome profile, signed in as its synthetic account. Both local servers use
the host-only `keeco_session` cookie name; browser cookies do not separate ports. Cookie
replacement by that fixture is therefore the most likely explanation for the shared page's
401 while its PostgreSQL session remained valid, although raw cookie values were deliberately
not inspected. Repeating the shared-account check at `localhost:4310` gives it a separate
host-only cookie and avoids this test collision. The isolated fixture's cookie naming/host
should be separated before concurrent browser tests are treated as session-lifetime evidence.

## Read-only model and plugin-package reconciliation follow-up

The shared database still has 109 legacy users, 4/37/37/37 legacy model providers/models/routes/
grants, and 11 legacy package/revision pairs. KeeCo has 132 identity users, 23/56/73/40 model
rows, and 15 packages. All 115 legacy model-table IDs are present in KeeCo; their tenant changed
from `7Qx4mN9pL2aZ` to `local`. The four provider credential references compare equal in SQL;
no credential value was printed. For common columns other than tenant ID, providers and models
have no differences. One route has changed `protocol_capabilities` and `updated_at`; all 37
legacy tenant grants changed status from `enabled` to `active`, while their `subject_id` still
names the old tenant. The status change agrees with the current resolver's `active` check, but
the route change and tenant-grant subject semantics need an explicit review before cutover.

The existing import CLI's dry-run returned `applyBlocked: true` and classified every matched
row as `conflict`, despite the completed import batch retaining the same plan digest. Its
comparison intentionally requires unchanged tenant IDs and cannot be used as a post-remap
reconciliation or re-applied to this shared target. The new
`scripts/migrate-data/reconcile-model-catalog.mjs` runs one repeatable-read, read-only
transaction, compares matched IDs and common fields, and reports counts and tenant mappings
without row IDs or credential values. It makes no repair or cutover decision.

The 11 legacy packages consist of ten active and one archived `platform` MCP descriptors;
their manifests name old HTTPS streamable-MCP endpoints and `platform-policy://` grants.
They are not standard-package source archives or verified current runtime bindings. None was
copied or made executable. The 52 global `system` offers remain deferred per the owner's
decision. The `local` KeeCo package count now includes the in-progress first-party Office
package from a parallel task, which is outside this follow-up's write scope.
