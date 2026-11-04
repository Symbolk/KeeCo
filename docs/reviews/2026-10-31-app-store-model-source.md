# AppStore model descriptor source — Task 3c2d2

## Required outcome and source of truth

User/controller requirement: “Publish real model capability/access descriptors into the existing AppStore authority through explicit authenticated commands in both roots.” This is the next producer slice after Skill, not full AppStore completion. The full goal remains AppStore → system applications → Feishu. The exact task brief is `.superpowers/sdd/2026-10-31-app-store-implementation/task-3c2d2-brief.md`; it remains binding. No design screenshots apply to this backend slice.

Existing gateway provider/model/route records, authorization, secrets, budgets, metering, defaults and inference remain authoritative. Trusted authorship proves the description's origin/integrity only; external vendor weights/runtime, provider claims and successful model behavior are not proven. Descriptors may require configuration. No credentials or paid inference are prerequisites for publishing metadata, and current execution pin authorization must not be weakened.

## Acceptance requirements

- Actual root-authenticated personal local/Web and enterprise creation/editing, then explicit private-default store publication; GET, ordinary save and execution pin capture do not publish.
- Original server-proven owner/creator is distinct from current editor/publisher. Current domain management and AppStore management are independently checked; enterprise creator departure does not transfer ownership or orphan an enterprise resource. Actual account ID is never a legacy member ID. Local enterprise selectors, body/query disagreement and remote-connected model copying fail before writes.
- Immutable complete descriptor binds model, all default/manual routes, all provider dependencies and full capability/parameter declarations. Unknown/incomplete contracts fail honestly without deleting domain data. Complete private closure does not contain credential ciphertext, secrets, grants or authentication proofs. Public source manifests/responses do not leak private endpoint, parameter transport mapping or enterprise route details.
- All normal provider/model/route semantic edits support trusted continuation. Per-resource immutable evidence is atomic with the corresponding catalog write; provider updates need no fanout. Credential-only rotation is outside semantic identity. Generic imports/raw/legacy writers never gain trusted provenance by saving, renaming, hashing or publishing.
- Existing source mapping is the durable intent: owner, known producer, model UUID and payload-independent request marker; immutable observed head; accepted historical replay is distinct from fresh validity. Fresh plan/commit/retry/enable/prepare/use rejects invalid source. Old private versions stay private. No cross-domain atomicity or in-flight cancellation is claimed.
- Existing Agent/Skill typed dispatch and native/external history remain. Unknown producers and disposed/replaced Cordis source services reject new calls. Root retains DB/pool ownership.
- Isolated actual SQLite and temporary-schema PostgreSQL contracts plus actual local/Web/enterprise HTTP authentication/management acceptance, cleanup, source drift/disable/delete/rights removal, creator departure/new manager, replay/head recovery/stale candidate, redaction and lifecycle coverage. Metadata tests are never reported as inference acceptance.

## Architecture checkpoint (approved before production edits)

Read-only inspection confirms `ModelPublicationRevisionService` is a single-route currently-authorized execution binding that includes base URL; retain it unchanged except preserving real accountAuthentication at its HTTP capture boundary. A separate model-domain immutable descriptor revision is appropriate, with UUIDv7 revision ID separate from content digest. It is not another mutable catalog or a new store publication ledger.

Proposed internal catalog-owned atomic port accepts typed before/after provider/model/route changes and trusted source author resolved by roots. Each actual resource has an immutable semantic mutation evidence chain, original owner/creator, current author, predecessor and tombstones. SQLite uses one statement batch with expected-row guards; PG uses a transaction over existing catalog tables. Model/default-route compound changes commit together. Catalog service and SQLite portable closure use portable SHA-256, not Node imports.

Descriptor capture selects the exact current model proof, complete route inventory (including authorized tombstones), and each distinct provider proof. It checks uninterrupted provenance and complete actual state. Provider semantic edits change the next explicit descriptor, without rewriting every dependent model. Raw/import drift cannot be reclassified by a later ordinary trusted edit. Legacy/unproven records remain preserved and editable but ineligible for developer-source exemption until explicit evidence migration.

Capability closure covers actual model and route protocolCapabilities: protocol-keyed and legacy flat representations; input/output/tool-result modalities; webSearch; streaming/nonStreaming/tools/reasoning/idempotentReplay; declared evidence; parameterProfile including assistantReasoning. Reuse `parameterProfileOf` for every declared protocol and every selected route; reject mixed/unknown unsupported forms without stripping fields. Full pricing remains privately integrity-bound and declared/unverified, not a new pricing verification system.

Proposed commands: POST `/api/v1/models/:id/descriptor-revisions` returns safe UUID/digest/public DTO only; POST `/api/v1/models/:id/store-publications` binds descriptor revision UUID, idempotency key, private-default visibility and optional explicit enterprise target. Publishing reuses typed known `keeco.model-descriptor-authoring` source and existing source mapping/admission/head protections. Public DTO exposes safe capability/protocol declarations and opaque private closure reference, never the private closure itself.

## Boundaries and exclusions

No inference/scanner simulation; no inference acceptance claimed. No Git mutations, deployment, daily service/config/keychain/data changes. Tests use isolated attachments and cookie names. No frontend work, installation readiness, consumer secret binding, live gateway grants, upstream weight verification, global cancellation, full AppStore completion or Feishu completion. Broader workflow/plugin producers, Agent closure, host preparation, distribution/offline, scanners, UI/migration/system applications, real browser/platform/model acceptance and full npm check remain whole-goal gates.

## Progress

- Read task brief and installed Superpowers TDD/writing-good-tests/SDD guidance.
- Inspected actual model catalog types, ports, services, PG/SQLite/memory adapters, execution pins, parameter consumers, roots, management credentials and Agent/Skill/AppStore source composition.
- Submitted architecture checkpoint and concrete per-resource continuation mechanism to controller. Controller approved the binding checkpoint appended to the brief before production edits.
- Real isolated local HTTP RED: missing descriptor capture returned 404 instead of 201; after implementation credential-free creation, safe capture, explicit private publication and restart replay passed.
- Model gateway/plugins/API reference build passed. Real SQLite source contracts passed 8/8. Initial PG contracts caught normalized persisted model metadata differing from planned input; evidence now records the actual normalized row inside the same transaction. Subsequent SQLite/PG contracts passed 16/16. Web personal root passed; enterprise fixture departure timestamp is being corrected before re-run.
- Snapshot/inventory tracking initialized before this document. All subsequent targets must be snapshotted before editing; concurrent unrelated changes remain intact.
