# Collaboration resource migration continuation

Continue the full S0–S4 goal after the activity/usage increment. The original
`src/client/shared/api/collaborationResources.ts` consumes save, list, history and
reconcile. At the start of this increment Node resource/history reads were fixed empty placeholders,
reconcile returns 501, and the save POST is absent. The route scanner previously
mistook the save helper's shorthand `{ body }` for GET, merging it into the list
entry. This is now corrected with a regression; the inventory has 537 entries
and the missing POST was explicitly pending-migration. Manual save/list/history are
now implemented; see [current evidence and remaining requirements](../verification/2026-09-23-collaboration-resources.md).
Automatic ingestion, reconciliation and old-data migration below remain open.

Read-only behavior references: the sibling backend's orchestration
`service/collaboration_resources.go`, `collaboration_resource_ingestion.go`,
`repository/postgres/collaboration_resources.go`, HTTP resource handlers and
`migrations/0386_collaboration_resources.sql`. No old runtime dependency.

Implement a collaboration-owned resource catalog and revision/command stores.
Reuse original deterministic source identity (collaboration, resource kind,
source kind and source ID), safe monotonic revision, per-actor request digest and
exact replay before CAS. Authorize current membership before source access and
again under the membership/write lock. Readers are active members; edits retain
the original owner/coordinator/contributor/reviewer role boundary. Keep source
ownership separate from catalog edit rights.

Compose Document exact revision metadata and owned attachment authority through
ports. Verify source ID/version/digest; take attachment names, MIME and sizes
from authority. Never construct sources from assistant prose or caller-provided
ownership. Updating only shared metadata may retain an already verified exact
source and its original owner. Validate derived-resource existence/no-self-link
and Matter membership/binding; do not silently discard unsupported references.

Persist catalog row, immutable history, command receipt and resource event in one
transaction. Automatic ingestion advances verified source versions without
overwriting human title/tags/folder/status; archived resources remain archived.
Reconcile only owned, terminal durable Runs and verified Document/attachment
receipts. Reconcile performs no model/tool replay. Include selected input material,
export deduplication and accepted delivery resources when their provenance is
available; missing authority is not a successful empty reconciliation.

Register canonical `/api/v1/collaboration-resources`, history and reconcile with
thin existing self aliases. Retain original DTO, pagination, search and optimistic
revision errors. Integrate new tables with tenant deletion/write barriers and old
data migration; resource catalog deletion must not delete independently owned
source bytes. Preserve user/model data and immutable history.

Verify real Document revision and owned attachment save/readback, shared metadata
edits, source owner isolation, tenant/member revocation, conflicting CAS, exact
retry, later source revisions, archive behavior, restart, paginated history,
automatic receipt replay, deletion and unavailable sources. Read frozen client
contracts and run full repository gates without inventing endpoint acceptance.

## Source authority findings for the next integration

The native Office executor is `keeco-office` (`execution-plane/src/office.ts`).
Its result is stored directly in `agent_calls.result`; the first-party response
contains documentId/version/digest/format/sourceName, and export additionally
returns attachmentId/name/mediaType/sizeBytes/contentDigest. Office mutation
receipts use a deterministic key from the logical native Run and Call, not the
attempt. A successful call may identify a source only after checking the sealed
`agent_runs.binding.tools` capability, plugin package pin and allowed operation,
matching principal/scope, and independently verifying exact Document metadata.
Never accept a tool result merely because it has documentId-shaped fields.

Exact outer/native links already exist in the observation adapter's `nativeRuns`
CTE: current/continuation/branches, historic queued events and persisted context,
with tenant/workspace/principal checks. Share this authority query rather than
introducing request-key-prefix matching. Reconcile reads only caller-owned
terminal outer Runs (deduplicate at most 16 input IDs). The original handler skips
nonterminal runs without executing them. A valid terminal run with no actual
sources is a legitimate empty fold; absent native/source authority is not.

Automatic saves need a separate domain command whose source/version receipt is
stable and whose transaction preserves human metadata and source owner. Same or
older verified versions are no-ops; an archived row stays unchanged without
recording a permanent skip receipt, so unarchiving can allow later advancement.
Manual source-owner immutability must also apply to this path. Ensure source
verification releases its borrowed connection before the catalog transaction.

The collaboration service currently projects observations before convergence and
returns early on terminal Runs. A new automatic resource hook must see the actual
terminal transition, including the last coordinator pass, not require another
client read to trigger it. Projection failures must remain repairable through
manual reconcile and must not modify native execution outcomes. Do not assume
selected input attachments or Agent delivery receipts exist: admission currently
refuses unconsumed attachment selections, and missing producer semantics remain
part of the full migration scope.
