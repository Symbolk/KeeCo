import { automationCreatorTools, type AutomationCreatorHost } from '@keeco/automation';
import type { NativeAgentToolContribution } from './native-agent-tools.js';

/** Same trusted contribution path as Agent/Skill Creator, without their
 * candidate/test/optimizer state machine. Approval is owned by the call ledger. */
export function automationCreatorNativeTools(
  resolve: () => AutomationCreatorHost | null
): NativeAgentToolContribution[] {
  return automationCreatorTools.map((tool) => ({
    id: tool.id,
    description: tool.description,
    schema: tool.schema,
    sideEffect: tool.sideEffect,
    display: { provider: 'Automation Creator', operation: tool.title },
    async run(input, run, signal, dispatch) {
      signal?.throwIfAborted();
      const principal = run.input.principal;
      if (
        !principal ||
        principal.subject.kind !== 'user' ||
        !run.input.sessionContext?.sessionId ||
        !dispatch?.callId
      )
        throw new Error('automation_creator_session_required');
      const host = resolve();
      if (!host) throw new Error('automation_creator_unavailable');
      return host.invoke(
        tool.operation,
        { tenantId: principal.tenantId, userId: principal.subject.id },
        input,
        `${run.id}:${dispatch.callId}`
      );
    }
  }));
}
