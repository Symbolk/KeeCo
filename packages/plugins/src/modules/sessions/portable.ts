/** Session capabilities available to trusted mobile hosts. */
export * from '@keeco/session/portable';
export * from './goal-completion-evidence.js';
export * from './presets.js';
export * from './failure-readback.js';
export * from './evidence-page.js';
export { capabilityDiscoveryTool } from './capability-discovery.js';

export { validateAgentResultIndex } from './result-index.js';

// The execution plane reads the evidence ledger through the sessions package;
// these receipt helpers must ride along or the trusted mobile bundle drops
// them and every downstream import fails to resolve.
export { memoryHistoryValue, sessionEvidenceMatchesReceipt } from './receipt.js';
