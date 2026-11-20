/**
 * Portable barrel for the `@keeco/plugins/builtin/sessions` specifier
 * (phase 5d, 2026-10-23).
 *
 * The real barrel re-exports the sessions service package PLUS the
 * model-facing tool surfaces (tools/discovery) and replay projections. The
 * mobile trusted bundle's execution lane composes the service half through
 * `@keeco/session/portable` and needs ONE extra pure module from this level:
 * `goal-completion-evidence` (goalCompletionEvidence over agent-runtime
 * evidence digests — no Node builtin). The bundle build aliases
 * `@keeco/plugins/builtin/sessions` to THIS file; every Node consumer keeps
 * the real barrel unchanged.
 */
export * from '@keeco/session/portable';
export * from './goal-completion-evidence.js';
export * from './presets.js';
export * from './failure-readback.js';
export * from './evidence-page.js';
export { capabilityDiscoveryTool } from './capability-discovery.js';

export { validateAgentResultIndex } from './result-index.js';
