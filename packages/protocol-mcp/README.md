# MCP SDK boundary

KeeCo uses the official [TypeScript MCP SDK](https://github.com/modelcontextprotocol/typescript-sdk)
through this package. Runtime SDK dependencies belong to this package only.
The repository root declares SDK development dependencies for independent test peers.

## Integration entry points

- `@keeco/protocol-mcp`: approved connections, process ownership, installation,
  persistence and audited invocation through the existing runtime.
- `@keeco/protocol-mcp/sdk`: host integration contracts for HTTP clients, tool
  servers, in-memory connections and HTTP handlers. Public signatures use KeeCo
  types, web platform types and the existing Zod schemas; no SDK classes escape.
- `@keeco/protocol-mcp/stdio-bridge`: the desktop stdio-to-HTTP bridge. Its caller
  validates the local endpoint and supplies the credential and restricted fetch.

Business modules own identity, authorization, approval, network restrictions and
audit. These adapters only translate protocol operations to the official SDK.
They do not grant permission to connect or execute tools.

The low-level runtime uses SDK protocol negotiation, message schemas and transport
interfaces directly inside this package. The owned-process stdio transport and
DNS-pinned HTTP transport remain here because their resource and network controls
are specific to KeeCo.

## Updating the SDK

1. Review upstream release notes and compatibility changes. SDK package versions
   and MCP protocol versions are separate; keep protocol negotiation in the SDK.
2. Update the exact `client`, `server` and `core` versions in this package, and
   the root's client/server development dependencies. Keep these on one verified
   release and regenerate `package-lock.json` with npm 11.
3. Adapt SDK calls inside this package. Preserve the host integration contracts
   unless a new capability requires an intentional contract change. Preserve
   approval, transport ownership and cancellation behavior.
4. Build with `npm run build:server`. Run the focused checks below, then run
   `npm run check` using the isolated test resources in `CONTRIBUTING.md`.

```sh
node scripts/check-boundaries.mjs
npx vitest run tests/mcp-sdk-adapter.test.ts tests/boundaries.test.ts \
  tests/mcp-runtime.test.ts tests/mcp-stateful-session.test.ts \
  tests/mcp-input-decisions.test.ts tests/p13-mcp-process-host.test.ts \
  tests/system-capability-catalog.test.ts tests/native-workspace-mcp.test.ts \
  tests/local-mcp-discovery.test.ts tests/external-framework-sharing.local.test.ts \
  tests/creator-agent-domain.test.ts tests/creator-skill-domain.test.ts \
  tests/skill-hub-community.test.ts tests/skill-hub-security.test.ts
```

`scripts/check-boundaries.mjs` rejects official SDK imports and workspace
dependencies outside this package. Tests may use the SDK to exercise independent
peers. SDK additions do not automatically become available to KeeCo business code;
expose them through a deliberate adapter contract and integration test.

## Installed connection policies

All installed connections use `profile: 'auto'` and let the SDK negotiate. The
management UI offers no version selection. Old clients may still submit the
historical profile field, but new approvals always save `auto`.

Existing approvals also use automatic negotiation when a connection is opened.
Historical records are left intact so approval identities, revision fences and
sealed credentials remain valid; their stored pins no longer control connection
behavior. No uninstall or re-approval is necessary.

The management page shows only the last successful handshake: negotiated protocol
version, peer name/version and time.
These facts belong to a binding at an exact approval revision. They attest to a
past handshake and do not imply that the connection is currently live.

PostgreSQL migration `0416_mcp_automatic_protocol_negotiation.sql` extends the
approval constraint without rewriting old rows. SQLite's existing JSON facts
storage accepts the additive policy and handshake fields. Keep a database backup
with the matching application version for recovery; do not edit historical
migrations or discard approval records. Low-level protocol adapters may still use
explicit pins internally for compatibility testing; they are not a user setting.
