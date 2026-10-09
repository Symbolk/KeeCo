import type { RunRecord, RunToolEvidence } from '@keeco/agent-runtime';

/** Domain owners authorize ledger evidence; the ledger itself is not an access grant. */
export interface RunEvidenceAuthorizer {
  authorize(run: RunRecord, evidence: RunToolEvidence, signal?: AbortSignal): Promise<void>;
}
