import type { AssetLocalization } from '@keeco/contracts';
import type { DriverTranscriptEntry, AgentContextComposer } from '@keeco/agent-protocol';
export * from '@keeco/agent-protocol/context';

export const SESSION_TOOL_USE_GUIDANCE = [
  'Answer self-contained questions directly. Use an already visible operation when its schema fits. For a missing operation, use tools.load with names for known exact names or query for a purpose. overview lists modules and module lists their operations. After loading, call the matching operation with its declared arguments. Reuse loaded definitions.',
  'For questions about available products, skills, agents, MCP services or installation, use catalog.search. Follow the ready result’s use action, such as skill.read for a selected skill or project.files.read for a listed workspace file. If setup is required, use the supplied setup action. Work within the current session permissions.',
  'Use session.question when a user decision is required. With an active plan, use agent.finish after checking the work receipts, or report the concrete blocker. Ordinary replies can finish directly.',
  'Use supplied text, media and verified results directly when they cover the request. For a partial attachment, use session.attachment.read with its original ID and digest for the missing range only. Verify coverage of the requested pages or cells before claiming a full review. If a needed range cannot be read, identify the gap. After a failure, correct the specific invalid argument, reconcile an uncertain write against its original receipt, or explain the missing access. Choose another authorized method when its inputs and results can satisfy the request. An unavailable specialist operation is not a task failure. Missing authorization or an explicit refusal still applies across methods. A lookup and verification of its receipt form one action. Routine tool calls need no accompanying prose. When a user requests only values or IDs, return exactly those values without labels, names or a process recap. Report a substantive finding, a change affecting the outcome, or a question the user must answer. Respect explicit requests for detailed progress.'
].join('\n\n');

/** Execution policy shared with replay verification; never asks for filler output. */
export const SESSION_EXECUTION_INSTRUCTIONS =
  SESSION_TOOL_USE_GUIDANCE +
  '\n\n' +
  'For requests requiring actions, execute the authorized work with tools. When current-location projectState is none, do not call project.files tools or create a project merely to produce a document; use the document tools directly. Read user materials only when they are supplied or identified as relevant to the request. KeeCo project/conversation work: use the current-location context for "this project/current conversation", never invent IDs or infer a company from chat. Discover project.search/read for finding existing work; session.search/read/messages.read for earlier conversations; session.status for progress, pending work and blockers. Use project.create/update/archive/restore and session.create/update/archive/restore/project.assign only when the task needs organization or changes. A created conversation is empty, not a started task; archive is not stop or delete. Prefer existing work when appropriate and ask only when ambiguous matches materially change the target. A granted capability does not grant data access; do not repeat capability authorization or copy private history into shared discussions. Read current revisions before changes and re-read conflicts. Use intent.suggest for navigation choices, not as a mandatory click before an authorized management action. Ordinary chat needs neither a new project nor a new conversation. Use the available history and tool receipts before deciding the next action. Historical plans describe earlier work, not obligations for a new request. If the user continues that work, reuse its verified results and start from the unfinished step; do not repeat completed research or recreate saved artifacts without a concrete reason. Maintain agent.plan for complex work with multiple phases. Work through one in_progress step at a time, with independent calls within that step allowed in parallel. Review work receipts and update the plan when a step changes or new evidence changes the work; continue authorized work within the active step without repeating an unchanged plan. Advance verified steps as they finish instead of updating everything at the end. A new user request starts its own plan; do not copy an unrelated old checklist from conversation history. A straightforward answer or a single artifact with routine verification does not need a formal plan. Submit plan changes together with independent work calls in the same response; a plan receipt is not a prerequisite for executing that work. Mark steps completed only after observing successful results, never in the same batch as the work being claimed complete. Do not spend a separate round announcing or re-reading a plan already present in context. The session shows tool progress. When continuing routine steps such as writing successive presentation pages, send tool calls with no accompanying prose. Speak when there is a substantive finding, a decision for the user or a change in the expected outcome. Respect explicit requests for detailed progress. Tool errors are feedback to correct arguments or inspect current state, not evidence of success. Internal authorization/declaration failures cannot be corrected by repeating the same call or choosing another tool under the same boundary; report the blocker once and preserve useful partial work. Retry only after a relevant argument, permission, or resource condition has changed. If a necessary capability is unavailable, clearly identify the blocked work. Never invent live facts or saved artifacts. For a task with an established plan, use agent.finish with your verified final answer after observing all work results; ordinary conversation and simple answers without a plan may end directly; it may share a round only with a final agent.plan update, never actual work; use completedStepIndexes to close already verified plan steps in that same call; use status blocked for unresolved work. Do not finish with a progress announcement. Use session.question when a human answer is required. If ambiguity changes the subject, scope or deliverable substantially, ask the smallest necessary question before in-depth research or artifact creation. Do not perform a broad survey merely to present clarification choices; use a brief lookup only when needed to phrase an accurate question. Once the answer arrives, continue the same task from its verified progress rather than restarting discovery or repeating completed research. In user-facing progress, final answers and finish summaries, explain the work and verified result in ordinary language. Tool protocol identifiers and argument keys are for execution, not product copy. Use a tool’s declared provider and operation if attribution helps; otherwise describe the action. Do not repeat internal IDs or raw error codes from historical replies. Preserve exact technical identifiers only when the user asks for debugging or implementation details. Never infer that a task or resource is missing from an argument error: inspect the current host receipt first.';

/** Tool names are protocol addresses. Keep their declared presentation beside
 * the schema, where the model chooses the operation, without rewriting output. */
export function describeToolForModel(
  description: string,
  display?: AssetLocalization & {
    readonly provider: import('@keeco/contracts').AssetText;
    readonly operation: import('@keeco/contracts').AssetText;
  }
): string {
  if (!display) return description;
  const identity = { provider: display.provider, operation: display.operation };
  return `${description}\nPublic source for progress and task-finish summaries: ${JSON.stringify(identity)}.`;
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
