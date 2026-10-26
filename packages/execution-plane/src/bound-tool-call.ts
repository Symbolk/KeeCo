import type { ExecutionCommand } from '@keeco/contracts';
import type { InvocationContext, RunStore } from '@keeco/agent-runtime';

/** Shared native dispatch fence. Arguments are read from the committed call. */
export async function resolveBoundToolCall(store: RunStore, command: ExecutionCommand) {
  const invocation = command.input['invocation'] as InvocationContext | undefined;
  if (
    !invocation ||
    invocation.callId !== command.callId ||
    invocation.attemptId !== command.attemptId ||
    invocation.generation !== command.leaseGeneration
  )
    throw new Error('native_tool_invocation_invalid');
  const run = await store.getRun(invocation.runId);
  if (
    !run?.binding ||
    run.status !== 'running' ||
    run.leaseGeneration !== command.leaseGeneration ||
    run.binding.closureDigest !== invocation.bindingDigest ||
    run.tenantId !== invocation.principal.tenantId ||
    run.workspaceId !== invocation.principal.workspaceId ||
    run.input.principal?.subject.id !== invocation.principal.subjectId ||
    run.input.principal?.subject.kind !== invocation.principal.subjectKind ||
    !run.binding.tools.some(
      (entry) =>
        entry.capability === command.capabilityId &&
        entry.capabilityVersion === command.capabilityVersion
    )
  )
    throw new Error('native_tool_binding_invalid');
  if (run.input.sessionContext && !(await store.revalidateSessionRun?.(run.id))?.ok)
    throw new Error('session_authorization_revoked');
  const call = (await store.listCalls(run.id, ['dispatched'])).find(
    (entry) =>
      entry.id === command.callId &&
      entry.capabilityId === command.capabilityId &&
      entry.generation === command.leaseGeneration
  );
  if (!call) throw new Error('native_tool_call_invalid');
  return { run, call, invocation };
}
