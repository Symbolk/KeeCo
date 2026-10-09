# KeeCo CoreMemory

`CoreMemory` is the shared long-lived memory engine. It owns one record and command
model across global, team, personal and agent scopes. Preferences, experience and
background information are record content, not separate subsystems.

The engine implements scoped reading, save/correct, enable/disable and forgetting.
Current identity/resource authority is injected through `MemoryScopeAuthority`.
All changes use the same transaction, expected revision and command ID. Forgetting
clears current and historical record bodies and keeps a tombstone against stale
retries. `CoreMemoryHost` gives the engine Cordis admission/drain lifecycle.

`PgCoreMemoryProvider` in execution-plane uses this engine for API and worker
context contribution and `memory.read` / `memory.write`. `materials.ts` defines
the neutral source reference boundary. Context owns model-input assembly; runtime
checks current permissions and source revisions before adopting or reusing history.
Personal automatic reuse currently requires a private personal task.

There are no identity-table memory documents, legacy document adapters, memory
store registry, memory workbench, source catalog, dedicated preference/experience
services or automatic consolidation workers. Schema change `0216_core_memory.sql`
discards old memory data and removes the old tables/columns. It does not import
or map that data. Applied historical SQL files remain schema history only.

Session task notes stay with Session and its membership/event model. Original
files and knowledge remain owned by their applications. Neither is another
long-lived memory engine. No `tl-memory` or OpenViking bridge is used.

Task-specific semantic ranking, authorized personal reuse in shared work,
cross-Session derivation tracking and backup erasure are not implemented by this
four-scope baseline. Existing execution receipts retain their audit policy;
changed or forgotten sources prevent reuse of dependent history.
