# Model catalog parameter governance continuation

Continue the full S0–S4 migration. Execution profile compilation and personal
defaults are implemented, but accepting arbitrary catalog metadata and validating
it only when a run starts does not complete the original model administration
contract.

## Read-only contract evidence

- Original client `src/client/shared/api/types.ts`: protocol capabilities are
  keyed by ModelProtocol; each capability owns an optional parameterProfile.
  `src/client/shared/modelParameters.ts` selects application rendering metadata.
- Original backend reference
  `../TongminLAIC-AI-Platform/backend/internal/modules/modelhub/service/protocol.go`:
  validate bounded capability maps, protocol names, typed flags, evidence,
  protocol-specific native search and parameter profiles before catalog writes.
  Nonempty deprecated parameter-policy mutations are rejected.
- Original `model_capabilities.go`: model asset facts (including parameterProfile)
  remain distinct from channel transport evidence. Current Node model-record
  authority must not let route flags override model parameters. Full asset/channel
  inheritance is a separate retained migration requirement, not proved by the
  parameter compiler.
- Current Node `ModelCatalogService.createModel/updateModel` accepts unknown
  protocolCapabilities; model/default-route changes use separate store calls.
  `modelCreateSchema` and its update schema similarly accept unknown metadata.

## Implementation requirements

1. Validate and normalize capability metadata in the domain service, before any
   writes, using known protocol definitions and the existing parameter compiler.
   Validate all declared profiles, not merely the currently selected route.
   Keep errors bounded and free of configuration values or credentials.
2. Preserve unrelated valid metadata on partial update. Define null/reset and
   empty-map behavior consistently with the original contract. Keep historical
   flat Node profiles readable without silently converting accepted execution
   bindings. Reject ambiguous mixed representations.
3. Validate model creation, capability edits, default-route protocol changes,
   additional routes and enabling edited routes against the resulting state.
   Do not copy bindings from a different protocol or fabricate vendor capabilities.
4. Make model/default-route mutation atomic in memory and PostgreSQL so a failed
   route update cannot leave half a successful administration operation. Preserve
   route priority, weight and compliance settings on model metadata changes.
   Concurrency must validate and write the same authoritative state.
5. Verify authenticated canonical routes and old thin aliases with real PostgreSQL:
   original JSON shape → persistence/readback → bound execution, invalid profile
   produces zero writes, protocol changes and drift, rollback and concurrent edits,
   owner isolation and publication continuity. Use actual effects, not status alone.
6. Native MaaS passthrough is not permission to rewrite arbitrary provider input.
   Compare its original contract independently; the frozen frontend marks the old
   parameter-policy rewrite fields deprecated. Retain that boundary while finishing
   management and execution semantics.
7. Run repository gates and preserve the full migration ledger. This work alone
   cannot close model asset governance, all original-page journeys, supplier
   acceptance, runtime modes, plugins/references or S4 reconciliation/cutover.
