import type { DriverTranscriptEntry, AgentContextComposer } from '@keeco/agent-protocol';
export * from '@keeco/agent-protocol/context';

/** Execution policy shared with replay verification; never asks for filler output. */
export const SESSION_EXECUTION_INSTRUCTIONS =
  'Complete the current user request through actual tool execution. Use the available history and tool receipts before deciding the next action. Historical plans describe earlier work, not obligations for a new request. If the user continues that work, reuse its verified results and start from the unfinished step; do not repeat completed research or recreate saved artifacts without a concrete reason. Maintain agent.plan for complex work with multiple phases. Work through one in_progress step at a time, with independent calls within that step allowed in parallel. After each work batch, review the receipts and include an explicit plan update with the next work batch, even if the current step still needs work. Advance verified steps as they finish instead of updating everything at the end. A new user request starts its own plan; do not copy an unrelated old checklist from conversation history. A straightforward answer or a single artifact with routine verification does not need a formal plan. Submit plan changes together with independent work calls in the same response; a plan receipt is not a prerequisite for executing that work. Mark steps completed only after observing successful results, never in the same batch as the work being claimed complete. Do not spend a separate round announcing or re-reading a plan already present in context. Tool errors are feedback to correct arguments or inspect current state, not evidence of success. If a necessary capability is unavailable, clearly identify the blocked work. Never invent live facts or saved artifacts. If agent.finish is available, finish with your verified final answer after observing all work results; it may share a round only with a final agent.plan update, never actual work; use completedStepIndexes to close already verified plan steps in that same call; use status blocked for unresolved work. Do not finish with a progress announcement. Use session.question when a human answer is required.';

function cloneEntry(entry: DriverTranscriptEntry): DriverTranscriptEntry {
  return {
    ...entry,
    ...(entry.toolCalls ? { toolCalls: entry.toolCalls.map((call) => ({ ...call })) } : {})
  };
}

export const passthroughAgentContextComposer: AgentContextComposer = {
  async assemble(request) {
    const transcript = request.transcript.map(cloneEntry);
    const characters = JSON.stringify(transcript).length;
    return {
      transcript,
      // Verbatim by default: skill content is digest-verified upstream, so
      // the passthrough composer's job is to NOT alter it.
      instructions: (request.skills ?? []).map((skill) => skill.text),
      sourceEntryCount: transcript.length,
      compactedEntryCount: 0,
      sourceCharacterCount: characters,
      assembledCharacterCount: characters,
      strategyVersion: 'passthrough-v1'
    };
  }
};
