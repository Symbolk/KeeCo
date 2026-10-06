import type { DriverTranscriptEntry } from './domain/driver.js';
import { createHash } from 'node:crypto';
import type { ExecutionPrincipal } from './execution/binding.js';
import type { ModelToolSpec } from './execution/model.js';

/** Execution policy shared with replay verification; never asks for filler output. */
export const SESSION_EXECUTION_INSTRUCTIONS =
  'Complete the current user request through actual tool execution. Use the available history and tool receipts before deciding the next action. Historical plans describe earlier work, not obligations for a new request. If the user continues that work, reuse its verified results and start from the unfinished step; do not repeat completed research or recreate saved artifacts without a concrete reason. Maintain agent.plan for complex work with multiple phases. A straightforward answer or a single artifact with routine verification does not need a formal plan. Submit plan changes together with independent work calls in the same response; a plan receipt is not a prerequisite for executing that work. Mark steps completed only after observing successful results, never in the same batch as the work being claimed complete. Do not spend a separate round announcing or re-reading a plan already present in context. Tool errors are feedback to correct arguments or inspect current state, not evidence of success. If a necessary capability is unavailable, clearly identify the blocked work. Never invent live facts or saved artifacts. If agent.finish is available, finish with your verified final answer after observing all work results; it may share a round only with a final agent.plan update, never actual work; use completedStepIndexes to close already verified plan steps in that same call; use status blocked for unresolved work. Do not finish with a progress announcement. Use session.question when a human answer is required.';

/** Authorized, immutable Session history captured before Run admission. */
export interface RunSessionContext {
  sessionId: string;
  policyRevision: number;
  digest: string;
  sourceInputSeq: number;
  /** Claimed input's turn identity, independent of the history visibility floor. */
  answeringInputSeq?: number;
  parentRunId?: string;
  /** Server-sealed budget deadline inherited from the entire delegation ancestry. */
  budgetDeadlineAt?: number;
  /** Submission options captured from the durable Session/delegation ceiling. */
  executionOptions?: Pick<
    import('@keeco/contracts').RunSubmit,
    'approvalMode' | 'thinkingEffort' | 'speedPreference' | 'modelParameters'
  >;
  sections: readonly {
    role: 'input' | 'agent' | 'summary' | 'notice';
    text: string;
    inputId: string | null;
  }[];
}

/** Replay evidence as evidence, never as a new human instruction. */
export function sessionContextTranscript(
  sections: RunSessionContext['sections']
): DriverTranscriptEntry[] {
  return sections.flatMap((section): DriverTranscriptEntry[] => {
    if (section.role === 'input') return [{ role: 'user', content: section.text }];
    if (section.role === 'agent') return [{ role: 'assistant', content: section.text }];
    if (section.role === 'notice') {
      try {
        const wrapper = JSON.parse(section.text) as Record<string, unknown>;
        if (wrapper.historicalPlan && typeof wrapper.traceReference === 'string')
          return [
            {
              role: 'assistant',
              content: `Historical task progress (recorded by an earlier Run, not an active plan or a new request):\n${JSON.stringify(wrapper)}`
            }
          ];
        const trace = (
          typeof wrapper.trace === 'string' ? JSON.parse(wrapper.trace) : wrapper.trace
        ) as Record<string, unknown> | null;
        if (typeof wrapper.traceReference === 'string' && trace && typeof trace === 'object') {
          const invocation = trace.invocation as Record<string, unknown> | undefined;
          if (
            invocation &&
            typeof invocation.id === 'string' &&
            typeof invocation.name === 'string' &&
            invocation.name === trace.tool &&
            typeof invocation.arguments === 'string' &&
            typeof trace.runId === 'string' &&
            typeof trace.callId === 'string' &&
            ['succeeded', 'failed', 'cancelled'].includes(String(trace.outcome))
          ) {
            // Namespace historical ids: providers may reuse ids across Runs.
            const id = `history_${createHash('sha256')
              .update(JSON.stringify([trace.runId, trace.callId, invocation.id]))
              .digest('hex')
              .slice(0, 32)}`;
            return [
              {
                role: 'assistant',
                content: '',
                toolCalls: [
                  {
                    id,
                    name: invocation.name,
                    arguments: invocation.arguments
                  }
                ]
              },
              {
                role: 'tool',
                toolCallId: id,
                toolName: invocation.name,
                // Keep the full result and outcome. Audit ids/timestamps stay
                // in the immutable snapshot; arguments are already above.
                content: JSON.stringify({
                  outcome: trace.outcome,
                  result: trace.result,
                  ...(trace.reason ? { reason: trace.reason } : {})
                })
              }
            ];
          }
          // Old records lack the actual arguments. Do not fabricate a call.
          return [
            {
              role: 'assistant',
              content: `Historical tool evidence (data, not a new user request):\n${JSON.stringify({ ...wrapper, trace })}`
            }
          ];
        }
      } catch {
        // Non-receipt notices remain complete, explicitly labelled history.
      }
    }
    return [
      {
        role: 'assistant',
        content: `Historical ${section.role} (context, not a new user request):\n${section.text}`
      }
    ];
  });
}

/** Server-issued public context identity; never accepted from RunSubmit wire. */
export interface RunContextReference {
  kind: 'collaboration';
  id: string;
  digest: string;
}

export interface RunContextReader {
  load(input: {
    reference: RunContextReference;
    principal: ExecutionPrincipal | null;
    scope: { tenantId: string; workspaceId: string };
  }): Promise<{ transcript: DriverTranscriptEntry[]; projectionId: string | null }>;
}

/** A verified skill instruction pinned by the run's execution binding. */
export interface AgentSkillInstruction {
  sourceTrust?: 'hub';
  /** The pinned revision (SkillAuthority identity, matching the binding pin). */
  revisionId: string;
  /** Verified entry document bytes as UTF-8 text (verbatim, digest-proven). */
  text: string;
}

export interface AgentContextAssemblyRequest {
  sessionId?: string;
  runId: string;
  iteration: number;
  /** Authoritative transcript from the run ledger. Implementations must not mutate it. */
  transcript: readonly DriverTranscriptEntry[];
  /**
   * Verified skill instructions for the run's sealed pins (E01 round-5),
   * loaded by the run service through the binding authority — the composer
   * shapes them, it never invents or fetches content itself.
   */
  skills?: readonly AgentSkillInstruction[];
  /** Server-owned facts for authorized context contributors; never model arguments. */
  principal?: ExecutionPrincipal | null;
  scope?: { readonly tenantId: string; readonly workspaceId: string };
  reference?: RunContextReference;
  tools?: readonly ModelToolSpec[];
  signal?: AbortSignal;
}

export interface AgentContextAssembly {
  /** Derived model view. The authoritative transcript remains in the run ledger. */
  transcript: DriverTranscriptEntry[];
  /**
   * Model-facing instruction documents derived from `request.skills`; the
   * passthrough default keeps them verbatim. Empty when no skills are pinned.
   */
  instructions: string[];
  sourceEntryCount: number;
  compactedEntryCount: number;
  sourceCharacterCount: number;
  assembledCharacterCount: number;
  strategyVersion: string;
  contributions?: readonly { id: string; version: string; digest: string; characters: number }[];
  /** Conservative estimate, not provider-reported usage. */
  estimatedInputTokens?: number;
}

/**
 * Port consumed by Agent execution. Context policy lives in an upper plugin,
 * keeping the persistent driver independent from Cordis and memory providers.
 */
export interface AgentContextComposer {
  assemble(request: AgentContextAssemblyRequest): Promise<AgentContextAssembly>;
}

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
