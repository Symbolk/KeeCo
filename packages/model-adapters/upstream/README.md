# OmniRoute source integration

The portable request codecs in `src/omniroute` derive from OmniRoute 3.8.54,
commit `2f2c1957638c59c9f846dc2775488871df28a123`. `omniroute.json` lists each
original path and SHA-256; `LICENSE.omniroute` preserves the upstream MIT notice.
The `@omniroute` comments identify adapted source. Distribute these notices with
the package. No upstream dashboard, logo, server entry point, ACP process
launcher, OAuth credentials, database or global fetch patch is included.

KeeCo validates cross-protocol capabilities before calling these codecs.
Unsupported stateful Responses references, signed reasoning, provider-native
tools and opaque file handles require a native route. The host owns credentials,
network policy, authorization, attempts, reservations and settlement.

Local adaptations include ESM imports, strict TypeScript boundaries, UUID v7 tool
IDs from the trusted host, and removal of process-global prompt injection. A
narrow lint exemption preserves upstream dynamic JSON types in four files;
the KeeCo routing and translation boundary remains checked. Upstream files are
not assumed to be independently hardened or safe to invoke without that boundary.

Before updating: review the source diff and security advisories, update the
manifest and notices, and rerun protocol, cancellation, authorization,
accounting, SQLite and PostgreSQL tests. Do not replace the host transport with
the upstream application bootstrap.
