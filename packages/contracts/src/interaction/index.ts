/**
 * @keeco/interaction-contracts — form-factor independent contracts for the
 * Browser-use / Computer-use plugin system (design §6, WP02).
 *
 * Pure types, schemas, error taxonomy and negotiation rules. Browser-safe:
 * the only dependency is Zod; no Node builtins, no Cordis, no database, no
 * UUID generation. TypeScript is the first implementation; the JSON Schemas
 * under `schemas/` and golden fixtures under `fixtures/` carry the same
 * semantics for future Swift/Kotlin adapters.
 */

export * from './identity.js';
export * from './errors.js';
export * from './version.js';
export * from './observations.js';
export * from './actions.js';
export * from './capabilities.js';
export * from './receipts.js';
export * from './protocol.js';
export * from './node.js';
export * from './browser-viewport.js';
