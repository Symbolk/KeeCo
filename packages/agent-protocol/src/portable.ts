/**
 * Portable subpath entry (`@keeco/agent-protocol/portable`, phase 5d
 * 2026-10-23).
 *
 * The SAME public surface as the Node barrel minus the Node side effect: the
 * Node barrel installs `node:crypto`/`node:util` facility defaults at import
 * time (platform-facilities-node), which a non-Node trusted runtime (the
 * mobile trusted-engine bundle) must never load. Here the facility ports keep
 * their PORTABLE built-in fallbacks (`@keeco/contracts/sha256`, byte-identical
 * digests; `@keeco/contracts/json-domain` deep equality) — a portable host
 * installs its own native-backed defaults through
 * `setDefaultAgentProtocolHash` / `setDefaultAgentProtocolDeepEqual` before
 * first use. Every other module in the barrel is already Node-free (the
 * remaining `Buffer` seams were ported to `@keeco/contracts/utf8`), so this
 * entry and the Node barrel expose one identical surface.
 */
export * from './platform-facilities.js';

export * from './messages.js';
export * from './operations.js';
export * from './tool-media.js';
export * from './invocation.js';
export * from './model.js';
export * from './context.js';
export * from './context-evidence.js';
export * from './context-input.js';
export * from './context-history.js';
export * from './context-references.js';
export * from './context-pack.js';
export * from './context-budget.js';
export * from './context-estimate.js';
export * from './model-call-budget.js';
export * from './model-input-size.js';
