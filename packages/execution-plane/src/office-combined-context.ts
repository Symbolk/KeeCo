import { isDeepStrictEqual } from 'node:util';
import { sessionToolEvidence, type RunStore } from '@keeco/agent-runtime';
import type { AgentContextStrategy } from '@keeco/agent-context';
import {
  officeHistoryFactsStrategy,
  officeHistoryInspectionStrategy
} from './office-history-context.js';
import { officeCurrentRunStrategy } from './office-current-run-context.js';
import type { SessionEvidenceReader } from './session-evidence.js';
import type { RunEvidenceAuthorizer } from './office-run-evidence.js';

/** One policy, two source owners. Neither source is promoted to the other's authority. */
export function officeCombinedStrategy(
  runs: Pick<RunStore, 'getRun' | 'getHistorySource' | 'getWorkingSnapshot' | 'readToolEvidence'>,
  history: SessionEvidenceReader,
  current: RunEvidenceAuthorizer,
  version: 'office-combined-v1' | 'office-combined-v2' = 'office-combined-v1'
): AgentContextStrategy {
  const historical =
    version === 'office-combined-v2'
      ? officeHistoryInspectionStrategy(runs, history)
      : officeHistoryFactsStrategy(runs, history);
  const active = officeCurrentRunStrategy(runs, current);
  return {
    id: version,
    version,
    async project(request) {
      const previous = await historical.project(request);
      const live = await active.project(request);
      return [
        ...previous.map((entry) => ({ ...entry, requiredTools: historical.requiredTools ?? [] })),
        ...live.map((entry) => ({ ...entry, requiredTools: active.requiredTools ?? [] }))
      ];
    },
    async validate(request, adoption) {
      request.signal?.throwIfAborted();
      const run = await (runs.getHistorySource
        ? runs.getHistorySource(request.runId)
        : runs.getRun(request.runId));
      if (
        !run ||
        run.id !== request.runId ||
        run.tenantId !== request.scope?.tenantId ||
        run.workspaceId !== request.scope.workspaceId ||
        !isDeepStrictEqual(run.input.principal, request.principal) ||
        run.input.sessionContext?.sessionId !== request.sessionId
      )
        throw new Error('office_combined_context_mismatch');
      // Classification comes from the server-sealed snapshot, not model-supplied tags.
      const references = new Set(
        sessionToolEvidence(run.input.sessionContext?.sections ?? [])
          .filter((entry) => entry.runId !== run.id)
          .map((entry) => entry.reference)
      );
      const previous = adoption.entries.filter((entry) => references.has(entry.reference));
      const live = adoption.entries.filter((entry) => !references.has(entry.reference));
      if (previous.length) await historical.validate!(request, { ...adoption, entries: previous });
      if (live.length) await active.validate!(request, { ...adoption, entries: live });
      request.signal?.throwIfAborted();
    }
  };
}
