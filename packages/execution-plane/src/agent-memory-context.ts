import type { AgentContextContributor } from '@keeco/agent-context';
import type { AgentContextAssemblyRequest } from '@keeco/agent-runtime';
import type { OuterRunPrincipal } from './collaboration-legacy-vocabulary.js';
import type { CoreMemoryService } from '@keeco/memory';

export interface AgentMemoryContexts {
  getOuterRun(id: string): Promise<{
    tenantId: string;
    workspaceId: string;
    principal: OuterRunPrincipal | null;
    collaborationId: string;
  } | null>;
}
export type AgentMemorySource = Pick<CoreMemoryService, 'selfMemory' | 'recallCoreMemory'>;

export async function readAgentMemory(
  memory: AgentMemorySource,
  request: Pick<
    AgentContextAssemblyRequest,
    'principal' | 'scope' | 'reference' | 'sessionId' | 'signal'
  >,
  contexts?: AgentMemoryContexts
): Promise<string | null> {
  request.signal?.throwIfAborted();
  const principal = request.principal;
  if (!principal || principal.subject.kind !== 'user') return null;
  if (
    !request.scope ||
    request.scope.tenantId !== principal.tenantId ||
    request.scope.workspaceId !== principal.workspaceId
  )
    throw new Error('Memory context scope does not match the submitting principal');
  const actor = { tenantId: principal.tenantId, userId: principal.subject.id };
  let text: string;
  if (request.sessionId) {
    // The owner rechecks current Session membership/history before returning memory.
    text = await memory.recallCoreMemory(actor, request.sessionId);
  } else if (request.reference?.kind === 'collaboration') {
    // A context reference identifies an outer run, not a collaboration space.
    const outer = await contexts?.getOuterRun(request.reference.id);
    if (
      !outer ||
      outer.tenantId !== principal.tenantId ||
      outer.workspaceId !== principal.workspaceId ||
      outer.principal?.subjectKind !== principal.subject.kind ||
      outer.principal.subjectId !== principal.subject.id
    )
      throw new Error('Memory context owner mismatch');
    text = await memory.recallCoreMemory(actor, outer.collaborationId);
  } else {
    const snapshot = await memory.selfMemory(actor);
    text = [snapshot.tenant, ...snapshot.teams, snapshot.user]
      .flatMap((view) => {
        const values = [view.document.memory.text];
        if (view.privateAvailableToAgents) values.push(view.document.memory.private);
        return values
          .filter((value) => value.trim())
          .map((content) =>
            JSON.stringify({
              layer: view.layer,
              id: view.document.entityId,
              revision: view.document.memory.revision,
              content
            })
          );
      })
      .join('\n');
  }
  request.signal?.throwIfAborted();
  return text || null;
}

/** Both API and workers read memory through its owner and persist it in the model call. */
export function agentMemoryContributor(
  memory: AgentMemorySource,
  contexts?: AgentMemoryContexts
): AgentContextContributor {
  return {
    id: 'keeco.core-memory',
    version: '1',
    order: -100,
    contribute: (request) => readAgentMemory(memory, request, contexts)
  };
}
