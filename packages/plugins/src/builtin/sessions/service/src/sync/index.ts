/**
 * EC-05 sync module barrel. A01 re-exports this from the package index; A03
 * does not edit package index files directly.
 */

export * from './types.js';
export * from './cursor.js';
export * from './watermark-window.js';
export * from './engine.js';
export * from './service.js';
export * from './sqlite.js';
export * from './pg.js';
export * from './handoff.js';
export * from './handoff-sqlite.js';
export * from './handoff-owner.js';
export * from './handoff-pg.js';
export * from './session-domain.js';
export * from './artifact-domain.js';
export * from './document-domain.js';
export * from './memory-domain.js';
export * from './model-domain.js';
export * from './selection.js';
// N5 cloud selection authority (A01 ruling 2026-10-18): per-principal stored
// allow-lists for the multi-tenant host, with the PostgreSQL twin.
export * from './selection-authority.js';
export * from './selection-authority-pg.js';
export * from './status-view.js';
export * from './runtime.js';
export * from './exit-plan.js';
export * from './exit-service.js';
export * from './exit-resources.js';
export * from './account-claim.js';
export * from './account-claim-state.js';
export * from './account-claim-sqlite.js';
export * from './account-claim-pg.js';
export * from './replicas-sqlite.js';
