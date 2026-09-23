# KeeCo entity IDs: UUID v7 without prefixes

Decision on 2026-09-23: every **KeeCo-owned entity ID**, new and eventually migrated,
must be a canonical, unprefixed UUID v7. Supplier model IDs, third-party task IDs,
content digests and opaque idempotency keys are not KeeCo entity IDs and retain their
original values. The old `public` schema is a source of record during migration and
must not be rewritten to impose this rule.

This is a migration requirement, not a claim about the current database. A source
scan found direct `randomUUID()` use in at least 60 app/package files, an additional
`gen_random_uuid()` in migration 0082, and several prefix/truncation or
time/random-string producers. Current standard plugin IDs (`pp_...`, `pi_...`),
market plan IDs (`plan-...`), Agent/Skill IDs and account IDs are counterexamples.
The pinned `uuid@11.1.1` package offers an [RFC 9562](https://www.rfc-editor.org/rfc/rfc9562)
v7 generator ([official package documentation](https://github.com/uuidjs/uuid)). A source scan
does not cover every database default, imported row, JSON reference or browser
contract; an authoritative schema/data inventory is required before cutover.

A read-only, repeatable-revision inventory of the shared `keeco` schema on
2026-09-23 found 119 tables with an `id` column, 3,797 rows in those columns,
and 1,901 values that are not UUID v7 across 80 tables. These are shape counts,
not a final classification of every table's semantic ID. The largest old-ID
groups include `identity_sessions` (262), `identity_accounts` (132),
`identity_users` (132), `plugin_standard_audits` (110), `model_routes` (72 of
73), and `models` (55 of 56). The inventory script is
`scripts/acceptance/uuid-v7-inventory.ts`; it emits counts, never row values or
credentials. There are 143 declared foreign-key constraints referencing tables
in this schema; undeclared text/JSONB references still need separate analysis.
The planned `model_specs (tenant_id, base_model_name)` uniqueness
index has zero conflicting key groups in the current shared snapshot. No
shared primary key was rewritten during this check.

## Contract and transition

1. A tiny shared ID module generates and validates only canonical UUID v7
   strings. Do not abbreviate, encode, prefix or use a UUID as a display key.
   Business keys and protocol handles remain separate fields with separate
   names. Tests verify version, variant, canonical form, uniqueness and
   ordering, and reject existing v4/prefixed examples.
2. Replace KeeCo entity-ID producers domain by domain, including SQL defaults,
   CLI tools, workers and background jobs. At each boundary, update route
   parsers, regexes, database constraints, client contracts and test fixtures
   together. Existing IDs remain readable during the transition; no new
   prefixed or v4 entity ID may be emitted by a converted domain.
3. Inventory every primary/foreign-key pair, nullable reference, composite
   key, JSONB/event/outbox payload, artifact metadata reference and public URL
   that carries a KeeCo ID. Distinguish source-system IDs and content hashes
   from target KeeCo IDs. Store immutable `source_system + source_id -> UUID v7`
   mappings for imported users, models, plugin records and other old assets.
4. Produce a dry-run plan against the shared database: row counts, orphan
   references, duplicate source IDs, all mappings, projected writes and a
   deterministic plan digest. Take a verified backup before any apply. Apply
   only a reviewed plan under a writer-stop/transactional cutover, verify every
   FK and embedded reference, and retain a read-only alias for old bookmarked
   IDs during the compatibility window. Roll back from the backup if counts,
   referential integrity or runtime checks fail. Never delete source rows.
5. Re-run original frontend snapshots, complete `npm run check`, private-schema
   migration rehearsals, and browser collaboration/plugin flows. Completion
   requires zero non-v7 KeeCo-owned entity IDs in the new schema and no new
   producer of them; passing generator unit tests alone is insufficient.

## Near-term sequence

- Land the shared generator and a guard against new direct v4/prefixed entity
  producers. Convert the market/standard-plugin path first because its exact
  handles and parsers were just exercised in a real browser.
- Extend the producer/reference inventory across identity, model, Agent,
  collaboration, Document, artifacts, automation and protocol adapters.
- Rehearse the full mapping on a private database copy, then request a
  reviewed shared-data cutover with backup and rollback evidence.

The all-domain completion condition is **one coherent cutover**: do not call
the request done while any KeeCo-owned ID producer or existing KeeCo entity
row remains non-v7. Forward-compatible code commits and private rehearsals can
be staged, but the shared database must not be partially rewritten. In
particular, seeded identity role/permission IDs, the default login host and
other natural-key-derived IDs have inbound references and need an explicit
mapping table. Historical source-system IDs in `public` are out of scope and
must remain unchanged.

The normal `db migrate` path now refuses to apply migrations 0113/0114 to an
already-migrated schema. Only a cutover runner that explicitly opts into the
data rewrite after backup, writer stop and mapping verification may cross that
gate. Fresh private schemas and explicit rehearsal tests can still apply the
SQL. This guard is not itself a full cutover plan or backup.

The current browser acceptance fixture creates and removes a random test
schema; it is not the shared-data migration rehearsal or proof of UUID v7
conformance.

## Remaining source and reference work found in this pass

- The model-catalog legacy importer still copies source provider/model/route/
  grant IDs into the target and creates a digest-derived batch ID. It needs a
  durable source-to-target ID map, including plan replay, before it can be used
  under the new rule. The 52 legacy global system offers are explicitly
  deferred by the user and must not be made executable by this cutover.
- Identity roles and permissions, the default login host, and composite-key
  wire projections (for example enterprise auth) still expose natural or
  prefixed IDs. Migrate their references and keep business codes separately.
- Matter evidence journal/fact/event IDs and Document/Office proposal,
  preview, export and generation IDs still contain digest-derived entity
  handles. Their idempotency keys must be separated from entity IDs; concurrent
  Office edits in this worktree are preserved for independent verification.
- Agent attachment uploads use a digest-derived primary ID for duplicate
  detection. Keep the digest as a unique lookup key while issuing a UUID v7
  attachment ID. Protocol request IDs, supplier IDs and content digests are
  not included merely because their field is named `id`.
- Existing users, models, Agent, collaboration, plugin and audit rows in
  `keeco` retain legacy IDs. Rewriting those 80 table groups requires a full
  FK/JSONB/reference mapping, a verified backup and a stopped-writer cutover;
  the numeric-row migration rehearsal covers only six tables and does not
  establish all-domain safety.

## 2026-09-23 browser and automation checkpoint

- In the real Chrome session for the supplied test account, the existing
  collaboration history and authorized model catalog were visible. A seventh
  turn in the existing migration test collaboration completed and returned the
  expected answer. The new run ID was UUID v7; historical collaboration and
  run IDs on the same page still carried legacy prefixes. The WebSocket status
  temporarily showed subscription recovery, then returned to connected.
- The enterprise plugin market exposed one historical Flow Package entry, but
  its detail correctly disabled installation with
  `standard_package_binding_unavailable`. This is not evidence that a usable
  package has been migrated. The 52 deferred global system offers remain out
  of scope by user decision.
- Native automation execution now persists a UUID v7 once, keyed by the
  existing unique `automation_run_id` index. Retries recover that stored ID,
  including an execution-link failure followed by worker restart. This only
  fixes new executions; existing `aex_` rows require the all-domain remap.
- The read-only inventory now checks every declared foreign-key column that
  points at an `id` column, not just primary IDs. On the live `keeco` schema it
  found 132 such columns, with 2,351 non-v7 values spread across 79 columns.
  These are reference occurrences (one entity may be referenced many times),
  not additional entity rows. The same snapshot had 3,807 rows in `id`
  columns, 1,902 non-v7. Text and JSONB references without foreign keys are
  not covered by that foreign-key count and must be mapped before shared-data
  cutover.

## 2026-09-23 embedded-reference checkpoint

The same repeatable-read, read-only inventory now compares legacy `id` values
against non-FK text/array columns named like IDs and every JSON/JSONB column. The
shared `config/local.yaml` target still had 119 `id` tables, 3,807 rows, and
1,902 non-v7 rows; these contained 1,695 distinct legacy ID strings. Of 635
candidate columns, 183 contained exact legacy-ID matches, including 20 JSON
columns. The sum of per-column matching **rows** was 17,116; it is not a count
of unique references or entities. This exposed otherwise undeclared links in
`collaboration_events.payload`, `agent_runs.binding`, `identity_audit_log.payload`,
`plugin_standard_audits.record`, `model_grants.subject_id`, and usage/archive
records. Repeated ID strings across entity tables mean cutover mappings need
the source table/type and context, not only the old string.

This scan intentionally reports counts and column names, never ID values or
payloads. It detects exact string equality only: IDs embedded in prose or
URLs, non-ID-named free-text columns, binary formats, and semantic distinctions
between KeeCo and external IDs remain outside its proof. A private-copy
rewrite rehearsal must cover those before touching the shared schema.
`.local/test-database.yaml` points at the separate local test database and must
not be confused with this shared-data snapshot.

## 2026-09-23 later shared-data read-only check

The same inventory script, run against `config/local.yaml` in a repeatable-read,
read-only transaction, found 119 tables with an `id` column, 3,845 rows and
1,903 non-v7 values. Declared references comprised 144 foreign keys and 133
columns referencing an `id`; 2,359 non-v7 reference occurrences remain. The
`identity_users` table still held 132 rows, and `models` still held 56 rows
(55 historical non-v7 IDs). This confirms those target-schema rows were present
at the time of the check; it is not a byte-for-byte reconciliation with the
legacy `public` source or proof that the UUID cutover is safe. No row was
rewritten by this inventory.
