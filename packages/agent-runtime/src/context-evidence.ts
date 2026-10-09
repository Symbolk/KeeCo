export { sessionToolEvidence, type SessionToolEvidence } from '@keeco/agent-protocol';
import type { RunRecord } from './domain/state.js';

/** Historical evidence authority, separate from driver state, budgets and model binding.
 * The complete server-sealed Session snapshot is retained; a stored digest alone is not proof. */
export interface RunHistorySource extends Pick<RunRecord, 'id' | 'tenantId' | 'workspaceId'> {
  readonly input: Pick<RunRecord['input'], 'principal' | 'sessionContext'>;
  readonly binding: Pick<NonNullable<RunRecord['binding']>, 'principal' | 'tools'> | null;
}

export function runHistorySource(run: RunHistorySource): RunHistorySource {
  return structuredClone({
    id: run.id,
    tenantId: run.tenantId,
    workspaceId: run.workspaceId,
    input: {
      ...(run.input.principal !== undefined ? { principal: run.input.principal } : {}),
      ...(run.input.sessionContext !== undefined
        ? { sessionContext: run.input.sessionContext }
        : {})
    },
    binding: run.binding ? { principal: run.binding.principal, tools: run.binding.tools } : null
  });
}
