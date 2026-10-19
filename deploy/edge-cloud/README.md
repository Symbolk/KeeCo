# Edge-cloud deployment templates (A01)

Templates for the two halves of the edge-cloud system (plans
`2026-10-14-edge-cloud-collaboration-*.md`, five-agent plan §3.1 A01 duty
"连接装配/协议/API/云服务"; service deployment templates are A01-owned):

- **`cloud-node.yaml.example`** — the CLOUD half: the existing `apps/api` PG
  composition root run as the tenant-authority node. The edge-cloud service
  surface (12 sync transport routes + handoffs + account claims, mounted in
  `apps/api/src/app.ts` over the PG stores) activates from the database
  presence — no extra switch — once migrations are current.
- **`personal-node.yaml.example`** — the EDGE half: the personal-local entry
  (`apps/api/src/local-entry.ts`) over its own SQLite owner under
  `personal.dataRoot`. One process, loopback port, `identity.mode:
local-default`.
- **`compose.edge-cloud.yaml`** — example Compose wiring for one cloud node
  plus its PostgreSQL and an S3-compatible object backend, for isolated
  verification topologies.

## Boundaries (standing rules)

- These are TEMPLATES. Nothing here deploys production, migrates real
  accounts, or touches the shared development services (8080/4310/5173 and
  the `keeco` schema on this machine). Verification topologies use throwaway
  databases/schemas/ports and are run only by A05 during unified acceptance.
- Every credential in the examples is a placeholder (`REPLACE_…`) or a
  clearly marked dev-only value. Real values live in gitignored local YAML,
  never in this directory, and never in agent mailboxes or reports.
- Cloud-node prerequisites: `npm run db migrate` applied through `0275`
  (`0274` sync authority tables for any `/api/v1/sync/*` traffic; `0275`
  delegation PG twin DDL — inbox/outbox/usage — for any
  `/api/v1/delegation-orders/*` traffic); pool
  `maxConnections >= 2` (release locks and owner cleanup run in parallel).
- Personal-node prerequisites: an absolute, empty-or-owned `personal.dataRoot`
  directory; the entry enforces `identity.mode: local-default` and refuses to
  boot otherwise. Set `personal.admissionRuns: true` when the node must take
  part in A2 admission (durable run ledger, delegation target/initiator, and
  the recovery pump); absent means the node deliberately boots A1-only and has
  none of those capabilities — a silent absence, not an error. `cloudOrigin`
  stays absent until an operator names the cloud this node belongs to, so
  cloud target scopes remain honestly unrouted rather than half-configured.

## What each side exposes

| Surface                                                                                 | Cloud node                                                                                                    | Personal node                                                       |
| --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| Sync transport `/api/v1/sync/*` (page+ack, intents, tombstones, conflicts, status-view) | PG stores, all four domains (session/artifact/document/model-config)                                          | SQLite stores, mounted domains only (session/artifact/model-config) |
| Handoffs `/api/v1/handoffs/*`                                                           | same                                                                                                          | same                                                                |
| Account claims `/api/v1/account-claims/*`                                               | same                                                                                                          | same                                                                |
| Connection transport `/api/v1/connection/*`                                             | not mounted this wave (no PG variant; interfaces.md §10)                                                      | SQLite device-trust + account-merge stores                          |
| Cloud-exit plan `/api/v1/sync/exit-plan`                                                | route source ready; mounts with the composite facts port once A03 resource listing lands (interfaces.md §9.5) | same                                                                |

Edge devices and the personal node reach the cloud node over the same
authenticated HTTP surface; pairing and credential rotation run through the
connection transport contracts frozen in `interfaces.md` §9.3.

Status: template sources only — UNVERIFIED until A05 unified acceptance.
