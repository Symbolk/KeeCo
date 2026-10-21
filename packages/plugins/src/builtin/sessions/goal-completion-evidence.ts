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
    if (value && typeof value === 'object') {
      const data = value as Record<string, unknown>;
      if (
        data.ok === false ||
        data.success === false ||
        data.timedOut === true ||
        data.canceled === true ||
        data.cancelled === true ||
        (data.exitCode !== undefined && data.exitCode !== 0) ||
        ['failed', 'canceled', 'cancelled', 'error'].includes(String(data.status))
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
