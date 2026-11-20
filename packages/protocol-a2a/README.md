# A2A adapter boundary

KeeCo speaks A2A 1.0 (P25b) through this package using the official
`@a2a-js/sdk`. This is a bidirectional Cordis adapter: inbound JSON-RPC over
local HTTP is served by the SDK `JsonRpcTransportHandler` and
`RunBackedA2ARequestHandler` against the real `AgentRunService` / `RunStore`;
outbound calls go through the SDK `ClientFactory` with an origin-pinned fetch
to APPROVED peers only, with the intent persisted BEFORE the send.

## Integration entry points

- `@keeco/protocol-a2a` is the single package export.
  `defineA2AProtocolPlugin` / `A2AProtocolService` install the inbound and
  outbound services; public signatures are defined here, and SDK types are
  translated at the server/client boundary.
- `src/types.ts` is deliberately free of SDK imports. The protocol store
  (memory and PostgreSQL) persists these shapes, and `src/server.ts` /
  `src/client.ts` translate to and from SDK types at their own boundary.
- `createA2AHttpHandler` (`src/http.ts`) exposes the real JSON-RPC/SSE path;
  `writeSseFrame` and `SSE_DRAIN_TIMEOUT_MS` define the streaming contract.
- `A2AProtocolStore`, `A2APeerApprovalStore` and `A2APeerCredentialVault` have
  in-memory and PostgreSQL implementations. The PostgreSQL DDL is applied by
  the integrator, not by this package.

## Invariants

- **Fail closed.** `src/authz.ts` never authenticates on its own and never
  reads credentials: it asks a port composed from the server auth services.
  A missing port, missing authentication or a dependency failure is an explicit
  refusal; there is no default-allow path through this adapter.
- **Honest card.** `src/card.ts` projects the AgentCard from PUBLISHED,
  authorized agent installations — never hand-written config and never fields
  the caller's own body claims. Only capabilities actually implemented are
  declared: streaming is on (the JSON-RPC SSE path is real), push notifications
  and the extended card are off.
- **Approval is an authorization fact, not a cache.** `src/peers.ts` records a
  persistent peer approval owned by the approving scope. A different scope
  asking for the same peer is NOT approved; approvals are deliberately separate
  from the mutable peer-card cache and capture the card as approved.
- **Two credential kinds, never mixed.** Inbound machine authentication stores
  irreversible hashes of tokens presented TO this deployment; those can never
  be decrypted or forwarded. Outbound peer credentials
  (`src/peer-credentials.ts`) are encrypted configuration facts owned by the
  approving scope. This store never reads the inbound hashes.
- **Intent before effect.** Outbound intents are recorded before a send and
  failures are classified explicitly (`classifySendFailure`). Unknown or
  unowned peers produce typed refusals rather than silent drops.

Do not add identity, authorization, approval, network restrictions or audit
here. Business modules own those controls; this package only translates protocol
operations to the official SDK.

## Updating the SDK

1. Review upstream release notes. The A2A protocol version
   (`A2A_PROTOCOL_VERSION`) and the SDK package version are separate.
2. Update the exact `@a2a-js/sdk` version in this package and regenerate
   `package-lock.json` with npm 11.
3. Adapt SDK calls inside this package. Preserve the store shapes in
   `src/types.ts`, the card projection, approval scoping, credential separation
   and the intent-before-send ordering.
4. Build with `npm run build:server`, run the focused checks below, then run
   `npm run check` using the isolated test resources in `CONTRIBUTING.md`.

```sh
node scripts/check-boundaries.mjs
npx vitest run tests/a2a-protocol.test.ts tests/a2a-api.test.ts \
  tests/a2a-lifecycle.test.ts tests/a2a-plugin.test.ts \
  tests/a2a-recovery.test.ts tests/a2a-independent-interop.test.ts \
  tests/api-a2a-peers-app.test.ts tests/boundaries.test.ts
```

`scripts/check-boundaries.mjs` is the executable counterpart of this contract:
official SDK imports and workspace dependencies stay inside the owning adapter
package. Tests may use the SDK to exercise independent peers. SDK additions do
not become available to KeeCo business code until exposed through a deliberate
adapter contract and integration test.
