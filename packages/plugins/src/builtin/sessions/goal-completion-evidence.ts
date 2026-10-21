import { historyContentDigest, type RunToolEvidence } from '@keeco/agent-runtime';
import type { SessionGoalCompletionReport, SessionGoalCompletionEvidence } from '@keeco/contracts';

/** Verify provenance, not whether the model's interpretation proves a requirement. */
export async function goalCompletionEvidence(
  report: SessionGoalCompletionReport,
  read: (callId: string) => Promise<RunToolEvidence | null>
): Promise<SessionGoalCompletionEvidence[]> {
  const result: SessionGoalCompletionEvidence[] = [];
  const excluded = new Set([
    'agent.plan',
    'agent.finish',
    'agent.capabilities',
    'agent.result',
    'session.evidence.read'
  ]);
  for (const callId of new Set(report.criteria.flatMap((criterion) => criterion.callIds))) {
    const receipt = await read(callId);
    if (!receipt || excluded.has(receipt.tool))
      throw new Error('goal_completion_evidence_required');
    // Tool transport success alone is not a successful command/test receipt.
    let value: unknown;
    try {
      value = JSON.parse(receipt.result.content);
    } catch {
      /* Plain text is retained as evidence. */
    }
    if (receipt.tool === 'project.process.run' && (!value || typeof value !== 'object'))
      throw new Error('goal_completion_evidence_failed');
    if (value && typeof value === 'object') {
      const data = value as Record<string, unknown>;
      if (receipt.tool === 'project.process.run') {
        // Desktop commands return a durable execution record; server commands
        // return the command result directly. Both need a successful exit.
        const result = data.result === undefined ? data : data.result;
        const command =
          result && typeof result === 'object' ? (result as Record<string, unknown>) : null;
        if (
          !command ||
          command.exitCode !== 0 ||
          command.timedOut === true ||
          command.canceled === true ||
          command.signal != null ||
          data.sourceCurrent === false ||
          data.sourceCurrent === null ||
          (data.result !== undefined && data.status !== 'completed')
        )
          throw new Error('goal_completion_evidence_failed');
        const workspace = command.workspace;
        if (workspace && typeof workspace === 'object') {
          const sync = workspace as Record<string, unknown>;
          if (
            sync.scanTruncated === true ||
            ['conflicts', 'rejected', 'skippedOversized', 'skippedInvalid'].some(
              (key) => Array.isArray(sync[key]) && sync[key].length > 0
            )
          )
            throw new Error('goal_completion_evidence_failed');
        }
      }
      if (
        data.ok === false ||
        data.success === false ||
        data.timedOut === true ||
        data.canceled === true ||
        data.cancelled === true ||
        (data.exitCode !== undefined && data.exitCode !== 0) ||
        ['failed', 'canceled', 'cancelled', 'error', 'interrupted'].includes(String(data.status))
      )
        throw new Error('goal_completion_evidence_failed');
    }
    result.push({
      callId: receipt.callId,
      tool: receipt.tool,
      resultDigest: historyContentDigest(receipt.result.content)
    });
  }
  return result;
}
