# Plugin Release bundles

A Release is identified by SHA-256 of its original UTF-8 bytes. A bundle carries
that document, its detached publisher signature, and every artifact it names.
Downloading or verifying a bundle grants no enterprise admission or activation.

## Authoring

Prepare a package ZIP containing `plugin.json` and its referenced files. Use the
current Runtime manifest vocabulary. For example, an MCP declaration points to
an inert JSON descriptor in `mcp/`, rather than embedding a process command or a
credential. The public Release's package key, protocols, and contract set must
match the manifest.

```sh
go -C backend run ./cmd/plugin-pack \
  -in /absolute/path/release.json \
  -package /absolute/path/package.zip \
  -out /absolute/path/output \
  -key-id publisher-key-1 \
  -key-file /absolute/path/ed25519.pkcs8.pem
```

`-package` is an authoring operation: it canonicalizes `plugin.json` using the
Runtime decoder, builds the portable file closure, replaces the `package` and
`descriptor-closure` artifact references in the input Release, then signs the new
Release. In this mode the input is an unpublished metadata template and may omit
the two computed digests and the generated artifact references. All remaining
Release fields must be valid. Its publisher, package key,
version, permissions, dependencies, and other artifacts remain explicit author
choices. Omitting `-package` preserves the exact input Release bytes.

Additional artifacts, such as configuration schemas, are supplied with
`-objects /absolute/path/objects`. Each object is addressed by
`objects/blobs/sha256/<64 lowercase hex characters>`. Its length and SHA-256 must
match the signed artifact reference. A missing required object fails packaging.
The object directory is read through a confined filesystem root.

Outputs include `release.json`, `release.digest`, the optional
`release.json.signature.json`, and, when packaging artifacts, `plugin.bundle.zip`.
A failed bundle write does not replace an existing output bundle. Private keys
are PKCS#8 PEM Ed25519 files; key material is never written into the bundle.
Unsigned authoring is supported, but receiving Hosts reject unsigned bundles
unless their deployment policy explicitly allows them.

## Bundle format

The outer container is ZIP. Entry names are exact and no additional entries are
accepted:

```text
release.json
release.signature.json             # required by default trust policy
blobs/sha256/<artifact digest hex>   # one entry per distinct signed digest
```

Each artifact's bytes are verified while streaming. The outer bundle is limited
to 8 GiB, each individual object to 4 GiB, and the signed Release to 1 MiB.
These are fixed Host limits, not values supplied by the package.

Exactly one `package` artifact is required, with media type
`application/vnd.tlaic.plugin-package+zip` (`application/zip` is also accepted).
The package ZIP is limited to 64 MiB compressed, 128 MiB expanded, 256 entries,
and 16 MiB per entry. Traversal, symlinks and other special files, duplicate or
case-colliding paths, and file/directory collisions are rejected. Only regular
files and directories are extracted; executable bits are preserved without
preserving writable package files or special permission bits.

Exactly one `descriptor-closure` artifact is required, with media type
`application/vnd.tlaic.plugin-descriptor-closure+json`. Its bytes are the canonical
compact JSON encoding below, with files sorted lexicographically by path. Every
regular package file, including `plugin.json`, appears once:

```json
{
  "schemaVersion": "tlaic.plugin.descriptor-closure/v1",
  "files": [{ "path": "plugin.json", "digest": "sha256:<hex>", "bytes": 123, "executable": false }]
}
```

The Release's `descriptorClosureDigest` identifies this portable index, and
`manifestDigest` identifies the canonical `plugin.json` bytes. The runtime's
existing `ResolvedPluginDescriptor.ClosureDigest` additionally binds local source
authorities, handles, and fences. It is computed after source registration and
retained in installation evidence; it is not substituted for the public index.

If `configurationSchemaRef` is set, that digest must occur in the artifact list
and its object must be present. All other artifact references must also be
present. Opaque OCI artifacts can be carried and byte-verified, but this bundle
format alone does not validate OCI manifest/layer closure or deploy a container.
Those require the managed deployment descriptor and runtime driver pipeline.

## Host intake and recovery

Production Hosts can configure persistent bundle storage and publisher keys in
`backend/config.yaml`:

```yaml
plugins:
  artifacts:
    root: /var/lib/tlaic/plugins
    publisher_keys:
      enterprise/acme:
        publisher-1: BASE64_ED25519_PUBLIC_KEY
```

The root must be absolute. Every key is a base64-encoded 32-byte Ed25519 public
key. API bootstrap creates separate `artifacts` and `code` directories, registers
the signed-only source repository, and binds the `enterprise-catalog` installation
authority. No environment variable overrides this configuration. Changing the
configured trust roots takes effect when the Host restarts. This configuration
registers storage and authority; it does not upload or install a package.

Tenant administrators can upload `plugin.bundle.zip` from the enterprise catalog.
The binary API is `POST /api/v1/plugin-market/bundle-imports`, with
`Content-Type: application/vnd.tlaic.plugin-bundle+zip` and a caller-generated
`Idempotency-Key` of at most 256 characters. The optional `digest` query parameter
pins the expected Release digest; `admit=true` explicitly approves and lists the
verified release. Omitting `admit` submits it for review. The UI offers this choice
before upload; neither choice installs or activates a plugin.

The endpoint requires current tenant membership and `tenant.manage`, checked
before reading the body and again after verification. Uploads stream to a private
temporary file, bounded at 8 GiB, which is removed on success, failure or cancellation.
The local development proxy permits this limit only for the bundle endpoint;
other deployed proxies must also permit it. The release, admission, listing and
idempotency receipt commit in one PostgreSQL transaction. Concurrent retries with
the same key reuse the original receipt without changing listing revisions;
reusing a key with a different release, actor or admission decision is rejected.
After an uncertain response, retry with the same key and exact request.

The Runtime module's `RegisterBundleRepository` registers an operator-owned
artifact root and publisher trust policy. Trusted key IDs are bound to
`sourceNamespace/publisher`; a key trusted for one publisher cannot claim another.
A bundle cannot choose its trust roots. Import checks signature and identity,
all artifacts, portable closure, canonical manifest, actual referenced resources,
and HTTP/MCP descriptors before publishing the local Release marker.

Artifacts are staged, synced and linked under their content digest. Repeated
imports reuse identical bytes and reject conflicting content. Package extraction
uses confined filesystem roots. Existing extracted trees must match the verified
package exactly. A fresh module can reconstruct its source authorities from
persisted artifacts and current trust policy; a revoked signer is rejected.

`BundleSources.Import` and `Resolve` return original Release bytes plus a verified
Host-bound descriptor. They do not approve a Release, create an installation, or
activate a provider. Enterprise admission must still supply a scope-bound release
selection and admission receipt to the existing `InstallationCommands` queue.
The production enterprise authority re-reads the exact persisted plan, current
membership and scope permissions, listing revision, allowed version, admission
fingerprint, dependency lock, and verified bundle. Workers obtain their tenant,
actor, scope and acceptance time from the persisted command. A command accepted
before preview expiry can resume later, but current approval is still required.
Approval is checked again after runtime preparation before final registration.

The preview response includes a canonical `dependencyLocks` list and its
`lockDigest`. Each required plugin entry pins the exact Release digest,
enterprise admission digest and listing revision; Skill, Agent and Workflow
entries pin a revision digest from their own authority. The plan stores this
list immutably in PostgreSQL, and submission re-resolves every entry before
acceptance. Required plugin dependencies are resolved recursively: shared
nodes are pinned once, and cycles or conflicting exact versions block the
plan. A changed transitive dependency requires a new preview. The client presents
the pinned revisions for review before submitting an install with dependencies.
These plan locks do not yet install missing dependencies or protect reverse
references from uninstall.

`TestOfflineBundleInstallsThroughExistingDurableCommands` exercises the production
enterprise bridge, actual PostgreSQL enterprise records, and the durable Runtime
queue. It verifies that revocation during preparation prevents installation
registration, and restored permission permits resuming the original operation.
The membership reader is controlled by the test; production bootstrap uses the
Identity module's current membership and permissions. Tenant-wide management
requires `tenant.manage`; personal Runtime installation requires the same user
and `agent.manage`. Workspace installation currently rejects unverifiable
membership.

New enterprise HTTP submissions use this durable Runtime queue, with source and
code-store authorities selected by bootstrap. The preview reports unavailable
package sources before submission. Repeated requests read the original Runtime
operation and do not retry cancelled or failed work implicitly. Historical
enterprise operations remain readable, but new requests do not create entries
in that former operation table or run container setup inside the HTTP request.
The response includes `installationHandle`; installation status is read from the
Runtime operation endpoint. A successful installation registers code and control
state; it does not by itself mean that a service is bound or activated.

The existing activation API now selects `enterprise-activation` from an installed
enterprise admission receipt. Callers cannot substitute a different policy or
data authority. For approved remote packages without credentials, data namespaces
or required dependency bindings, activation derives
component grants and declared network/effect bounds from the exact verified
manifest. It rechecks current membership, scope, listing, admission and bundle
trust, including on an idempotent activation retry. Preview expiry does not
expire an already installed package's ability to activate.

Remote configuration is resolved against the target installation's exact schema
and materialized file digest. Endpoint bindings and MCP `startup_timeout_seconds`
and `tool_timeout_seconds` bindings are compiled from validated stored values.
Timeouts must be integral seconds from 1 through 300. Configured endpoints must
be HTTPS, contain no user information, query or fragment, and remain within the
approved manifest's network host and port bounds. A configuration cannot grant
new network access. Other configured binding targets still require their own
input authorities.

Migration `0408_plugin_installation_configurations.sql` scopes configuration
records, write receipts and inheritance to an exact installation. Personal
overrides may inherit tenant defaults only within that same instance. The
configuration API and catalog use `installationHandle`; package-only lookup
rejects ambiguous or truncated results. Existing deployment-owned records keep
their NULL installation identity and original metadata digests. They are not
copied or inherited by installed packages: an installation previously relying on
those values requires an explicit configuration save and reactivation. Apply
the migration before running the updated backend; no new YAML fields are needed.
Migration `0409_plugin_configuration_encryption.sql` adds authenticated
ciphertext storage. Startup encrypts historical JSONB values in bounded
transactions before serving traffic and clears the plaintext column; failed
encryption blocks startup and can be retried without changing configuration
versions or write receipts. Startup also verifies that its keyring can open
every stored ciphertext. New saves use the platform secret keyring with the
record digest as authenticated context. Apply both migrations before starting
the updated backend. Rotate configuration ciphertext with the platform's
`secretsrotation` storage inventory. Old database backups can still contain
plaintext values and need the usual restricted handling and retention policy.

The activation pins the schema and configuration revision along with the typed
endpoint and timeout settings. Tenant activation uses tenant values only; user
activation uses that user's effective configuration. Raw configuration objects
and credentials are not copied into the lease. The component loader checks the
same revision before and after loading; a change requires reactivation. Scoped
MCP uses the pinned values, without applying personal endpoint overrides on top
of a tenant activation. The catalog and invocation review share this revision,
and a stale configuration makes the component unavailable.

Missing or incompatible configuration, connections, managed endpoints, data or
dependency receipts are not fabricated from declarations. Until their required
inputs are available, these packages return `plugin_activation_input_required`
with an operation handle. That persisted operation reports `waiting_input` and
does not create an activation lease. Its original idempotency key can be retried
after the required inputs are available.

Market publication checks all remote endpoints before writing ready bindings,
then rechecks current approval and the active lease after the probes. MCP uses
the production SDK's initialize and ping. HTTP checks a bounded, nonempty JSON
response; this transport check does not replace operation-specific conformance
or actual invocation testing. Failed probes leave the activation unpublished.

Community now accepts this signed ZIP through its publisher upload API and returns
the original bytes from `GET /api/hub/v1/releases/:digest/bundle`. Its publication
checks the current publisher account, signature and artifact digests; enterprise
trust, package compatibility and installation approval remain Host decisions.
Community also exposes `GET /api/hub/v1/releases/:digest/artifacts` and the
release-scoped `.../artifacts/:artifactDigest` download. The index includes the
signed artifact metadata and relative download paths; individual content is fully
length/hash-verified before transmission and remains available after withdrawal.
Objects absent from the requested published Release cannot be fetched through
this route. Enterprise intake continues to fetch the complete signed bundle.
Enterprise `POST /api/v1/plugin-market/imports` accepts `sourceId: "community"`,
`releaseId`, `expectedDigest` and the explicit `admit` choice, with the same
`Idempotency-Key` header. It fetches the exact Release and complete bundle from
the deployment-configured Community base URL, verifies them through the Host
bundle repository, and then commits the enterprise import. JSON-only Community
publications cannot use this path until their complete signed bundle is available.
The Host must trust the release's `community/<publisher>` key independently of
the Community server's publication keys.

Bundle transfer permits at most 8 GiB and 10 minutes, with an 8-second response
header deadline. Cross-origin redirects, wrong media type, unexpected Release
digest, withdrawal and truncated transfers fail intake. The source's current
withdrawal status and the actor's current tenant permissions are checked again
after transfer and verification. No upstream authentication is taken from the
enterprise request. Downloaded inert artifacts may remain after a denied import;
they grant no enterprise admission or installation authority.

The UI shows download/verification progress, can cancel its request, and retains
the same idempotency key for retries of that release within the current tenant
view. An interrupted response may follow a committed import; retry the exact
request to retrieve its receipt. The local proxy allows 20 minutes for this
endpoint so the transfer deadline leaves time for verification; other deployed
proxies need an equivalent response timeout. Search and handoff checks alone
do not download or import artifacts.

For `container-managed`, a complete bundle additionally requires exactly one
`managed-deployment` artifact (`application/vnd.tlaic.plugin.managed-deployment+json`)
and one `oci-layout` artifact (`application/vnd.tlaic.oci-layout.v1.tar`). The latter
is an uncompressed tar containing a standard OCI layout, not a Docker-save archive.
Its signed artifact `os` and `arch` must match the deployment descriptor. The
descriptor schema is published as `plugins/spec/managed-deployment.schema.json`
and through the public contract catalog.

The descriptor identifies three different things: `image.archiveDigest` pins the
tar artifact; `image.manifestDigest` pins a manifest reachable from `index.json`;
that manifest pins the image configuration and its ordered layers. The Host also
derives the configuration digest, but does not substitute it for the OCI manifest
identity. The current descriptor selects one Linux amd64/arm64 image, including
an explicit variant when needed. Nested OCI indexes are supported, with bounded
depth and count; a matching manifest must be locally present.

`services` declares each package plugin's `pluginKey`, HTTP/MCP `protocol`, container
`port`, endpoint `path` and `healthPath`. Every package plugin must appear exactly
once, and protocols must match the Release. `storage` may declare named paths at
`/data/<name>` and read-only intent; declarations do not grant or create volumes.
No Host path, privilege, network mode, command or environment override is accepted
in this descriptor. Endpoint and health paths cannot contain credentials, queries,
fragments or path traversal. Host configuration remains in the package's existing
configuration schema and its installation authority.

Before the local Release marker is published, the Host validates every OCI blob
name against its bytes, descriptor sizes, the selected manifest/config/platform,
and each layer's uncompressed DiffID. Plain tar, gzip and zstd layers are checked
as tar streams without extraction. External blob URLs, foreign layers, missing
objects, malformed layers and hidden trailing archives are rejected. Metadata is
bounded to 1 MiB per document; layout archives and individual expanded layers are
bounded to 4 GiB, and all expanded layers together to 8 GiB. Reopening stored bundles
rechecks these facts and the publisher signature. These checks follow the
[OCI 1.1.1 image layout](https://github.com/opencontainers/image-spec/blob/v1.1.1/image-layout.md)
and [image manifest](https://github.com/opencontainers/image-spec/blob/v1.1.1/manifest.md)
structures, with the documented limits for self-contained executable packages.

The installation worker now prepares this verified image before registering the
disabled installation. It queries the actual container daemon's stable node identity,
OS and architecture, imports the local archive only when the exact image is missing,
and inspects the image by its verified manifest digest. It never treats an archive
digest or an import-output tag as the image identity. No registry pull is needed.

Migration `0405_plugin_runtime_image_preparations.sql` stores an immutable receipt
under the original installation operation, binding the release, plan, deployment,
archive, manifest/config digests and actual node. The worker rechecks enterprise
approval after import. Receipt writes acquire operation/execution locks before
checking the current lease, owner, fence and cancellation flag. Retries preserve
the first receipt and its single `runtime_image_prepared` event, visible through
the existing JSON/SSE operation event feed. Installation does not start a container
or issue an activation lease.

The OCI runtime adapter can consume this exact preparation receipt and verified
deployment definition. It publishes each distinct declared container port once,
derives each component URL from the daemon's actual port bindings and declared path,
and checks both the component's health path and protocol handshake. Health paths
must return a successful nonempty JSON object. Every service must pass before the
instance is reported healthy. The adapter checks image identity, node identity,
ports and workload identity again after probing. Missing data grants and image
volumes without grants are rejected. Cleanup through the managed lifecycle driver
checks the revision's ownership even when a persisted instance ID is supplied;
an unhealthy instance can be cleaned up without importing or pulling an image.

Real PostgreSQL and Docker tests cover signed bundle upload, enterprise preview,
the existing durable queue, offline image import, receipt persistence and recovery
after authority is revoked during import. The resulting stored definition and receipt
are then passed to the runtime adapter in the test: two MCP components on different
ports and paths pass health checks, echo invocation, repeat ensure, drain and cleanup.
The activation domain now binds managed routes to the exact scope, activation,
installation, approval inputs, preparation, physical container and node. These
receipts participate in policy, projection and lease digests. Component loaders
and the activation planner have separate checks: the planner reconstructs the
grant from the signed deployment and the original installation operation's
PostgreSQL preparation receipt, rejecting a policy adapter's substituted routes
or unbound policy digest. Component loaders
require a current managed runtime validator before and after loading; an absent
validator, changed instance or revoked lease rejects execution. Managed routes do
not expand the manifest's general network permissions. Scoped MCP passes a sealed,
call-scoped route to a numeric-address transport that pins the address, port and
path, disables proxies and rejects redirects. Ordinary MCP dialing still rejects
loopback and metadata addresses.

The fixture first verifies explicit test authorities, then runs the production
enterprise policy, persistent instance manager, activation commands and market
publication. Both declared components receive exact persistent bindings and ready
state, and execute echo through Scoped MCP. Current enterprise membership is
checked again on invocation. Replaying activation reuses the physical instance;
replacement retires the superseded instance; revocation disables the component
and deletes the exact owned container, preserving volumes. Repeated publication
and revocation converge without invalid optimistic-lock writes.

Managed publication does not send arbitrary internal URLs through the ordinary
remote endpoint checker. The instance authority matches the persisted activation
and receipt, checks the precise endpoint/protocol, and re-observes all declared
ports, health responses and physical container identity. The binding seals the
managed receipt obtained from the validated component descriptor. Ordinary
bindings still require HTTPS. Full Agent execution and credential, connection,
model, feature, data and dependency inputs remain to be integrated and verified.
Image readiness alone is not an active installation.

Persistent activation commands now acquire an installation-scoped execution
lease before policy or external preparation. Migration
`0406_plugin_activation_execution.sql` adds ownership metadata under the existing
activation operation. Only one operation may own an installation at a time;
recovery increments the operation's fence. The lease lasts 30 seconds, renews
every 10 seconds and at step boundaries, and is released when execution ends.
Losing ownership cancels the preparation context. Replaying the same command
with a new service instance preserves its operation and activation lease identity.
There is no new operator configuration.

Checkpoint updates and activation-lease replacement enforce execution ownership
in PostgreSQL. The expiry check follows acquisition of every relevant row lock,
including the installation and previous active lease. An expired process cannot
revoke the old lease, insert a replacement, advance a checkpoint or resurrect its
execution by a delayed renewal. Dropping the execution context cannot bypass a
command-owned operation.

Migration `0407_plugin_managed_activation_intents.sql` persists the approved
request, inputs receipt, signed deployment definition and original preparation
receipt before starting a container. The intent and first physical-instance grant
are immutable and their writes require the current activation execution fence.
Bootstrap registers this production authority automatically using the existing
runtime driver and sandbox network/host configuration; there are no new operator
fields. A failed attempt before grant persistence leaves a recoverable intent.
Rechecking an already granted activation only observes the instance and never
creates a replacement. Retirement persists `retiring` before deleting by physical
container ID and `retired` afterward; another live lease cannot be retired.
Once a replacement lease has committed under the installation execution fence,
cleanup also retires older preparations that never acquired a lease. Replaying
those retired operations cannot restart them. If container deletion temporarily
fails after revocation, market state is still disabled and the `retiring`
checkpoint lets a later revoke retry finish deletion.

Activation publication and revocation publication acquire the same installation
execution lease as activation commands. Desired-state writes participate in a
PostgreSQL transaction that locks the installation, component state and exact
active lease before checking the execution fence. An expired publisher cannot
overwrite ready state after a lock wait. Enabled publication must match the
binding's projection and policy against that operation's active lease; disabled
publication cannot overwrite a newer active lease. Replaying an old successful
revocation leaves a replacement's ready state intact.

Bootstrap also runs a bounded background reconciler every ten seconds. An intent
without an active lease becomes eligible after ten minutes without an intent or
grant update; `retiring` and `retired` records are checked at one-minute intervals.
These are fixed Host policies. A live execution on the same installation excludes
it from discovery. Before any effect, the worker acquires that installation's
execution lease, locks the installation and intent, and rechecks eligibility and
the current execution fence using database time. It does not retire an active
lease, even if the lease's logical expiration has passed; revocation remains the
existing authority's responsibility.

The worker records retirement and the next retry interval before deletion, so a
temporary runtime failure does not monopolize every batch. Cleanup validates the
signed deployment, node, image and ownership labels and deletes by exact physical
container ID, preserving volumes. Retired intents remain terminal tombstones and
are periodically inspected again: a delayed external create that completes after
an earlier cleanup cannot acquire a grant and is removed on a later pass.
No new activation or replacement operation is created by reconciliation.

Real PostgreSQL/Docker tests cover the retry window, active-worker exclusion,
active-lease preservation, deletion failure/backoff, fresh-adapter recovery and
late external creation. A row-lock wait past execution expiry also rejects the
reconciliation checkpoint. Uninstall/drain/data-retention policy and the complete
authenticated Community publish-to-Agent user journey still need completion.
