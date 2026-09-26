# Cordis Office integration correction

## Scope and distinction

The Office capability the user requested is a trusted **Cordis plugin**. Its first product entry point is **Collaboration runtime loading**, not the Agent editor's “添加插件” selection shown in the screenshot. That selection is an Agent dependency/authorization surface; tenant `plugin_installations` are durable business records. Neither one proves that a Collaboration run has loaded a Cordis Office scope or can invoke it.

At the initial audit, code contradicted the intended boundary: `firstPartyOfficeModule` only checked that an app-owned executor already existed, `apps/api/src/app.ts` constructed and closed the Office compute host directly, and `packages/execution-plane/src/worker.ts` constructed a second Office executor without a Cordis Office scope. The database installation could therefore be active while the Office service was not actually Cordis-owned. The earlier plan's “publish an Office Agent” gate was based on this conflation and is **not** a prerequisite for installing a Cordis plugin.

## Target

1. `@keeco/office` exposes a trusted Cordis service plugin. The host owns admission, in-flight operations, bounded compute workers and their confirmed disposal; it borrows Document and attachment authorities supplied by bootstrap.
2. API and independent worker application bootstraps own the root Cordis Context and plugin composition. A Collaboration execution that needs Office loads a scoped Office plugin through official Cordis APIs, and its end or cancellation confirms release. An eager root mount is only a transitional compatibility path, not acceptance for Collaboration loading.
3. Collaboration's native Office invocation is independent of Agent-editor plugin selection and Agent publication. Existing Agent tool execution and direct Office HTTP compatibility must preserve their contracts but do not define Collaboration Office availability.
4. Native Collaboration Office is authorized by the sealed Collaboration run, principal and active membership; it does not require a tenant Agent-plugin installation. Tenant installation remains a separate Agent-package authorization boundary, not a Cordis loading signal. Unsupported/untrusted packages never execute in the API process.
5. Real Collaboration acceptance must show a durable Office document, authorized reopen, exact tool/model activity and safe failure/retry details in the original page. A database installation row, Agent draft, script, or model prose alone does not satisfy this.

## Verification sequence

- Cordis mount exposes `ctx.office`; dispose rejects new calls, drains in-flight work and confirms compute-worker exit. A missing Document/attachment dependency fails activation without a leaked worker.
- API and worker integration tests prove both paths use the scoped host, and tenant revocation/refusal remains independent of Cordis disposal.
- Run a real Collaboration document journey and inspect the persisted revision and visible activity in the browser. Keep raw prompts, credentials and private reasoning out of the public debug projection.
- Run `npm run frontend:check`, focused PG/API/worker tests and `npm run check`; preserve the original UI except for a narrowly required safe-debug correction.

No ADR is created: the repository explicitly forbids ADRs.

## Current implementation evidence

The Office Cordis service now exists in `packages/office/src/plugin.ts`. API bootstrap still mounts a root instance for existing Agent/HTTP adapters; the CLI worker also keeps one for that compatibility path. Native Collaboration calls separately mount and release an isolated Cordis Office Fiber at invocation time in both processes. A worker with configured artifact storage and no application mount refuses startup. The old Office tenant activation no longer mounts a readiness-only Cordis Fiber; it checks the already-mounted trusted service and retains only an authorization handle. The mounted host closes admission, disposes bounded compute workers and waits for admitted work before confirming release.

The free Collaboration run formerly submitted `tools: []`, while `plugin.*` capabilities are intentionally refused without an installed Agent release. The new `collaboration.office` target is deliberately outside that namespace. Free Collaboration preflight and execution now declare it when Document/Office infrastructure is present. At dispatch, it checks the sealed invocation against an exact durable outer-run/inner-run relation, principal and active participant; its application callback mounts an isolated Cordis Office Fiber for that call and confirms disposal. The Agent editor's selection is not consulted. The resulting Document receipt is eligible for Collaboration activities and resource projection. A PostgreSQL integration run has created a real Document revision without a published Agent, projected its resource and shown its Office call/receipt through the Collaboration observation API. A second run through the independent worker now covers the same native capability and Cordis scope.

An isolated instance of the unchanged original browser page was used for a live journey: sign in, send a free Collaboration message, inspect its Office call parameters and one-time approval, approve, observe call ID/status/attempts and the Document receipt, open the generated resource and preview its PPTX. The first live pass exposed an unnamed resource; Office creation now persists a safe source filename from the requested title, and the second live pass showed the named PPTX in both the resource list and preview. The evidence is real UI activity against a temporary schema and model fixture, not a script-only assertion. The ordinary 4310 instance was not restarted.

This is a first native path, not complete acceptance: Agent-branched Collaboration runs still follow their separate installed-Agent tool bindings; the original browser session has not yet been run against the rebuilt server, and the existing API/worker root Office mounts still exist for Agent/HTTP compatibility. The native capability is offered when Office infrastructure is configured and execution checks authorization at dispatch; tenant-specific allowlisting and richer in-page debug presentation still need verification. Do not equate this test evidence with the user-visible journey.

Focused checks passed: strict typecheck, Cordis service/lifecycle tests, Office HTTP/Agent adapter tests, plugin-platform tests, and the PostgreSQL personal/team Document execution path through both API and mounted worker. These are implementation checks, **not** the requested original-page Collaboration run. The currently running local server predates these source changes; its `/api/v1/system` response cannot establish that the new Cordis Office service is live there. A restart and browser journey remain pending. Tenant installation liveness on the direct legacy HTTP path, full format coverage, activity rendering/history and migration reconciliation also remain open.
