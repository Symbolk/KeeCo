import { isDeepStrictEqual } from 'node:util';
import type { AgentContextContributor } from '@keeco/agent-context';
import {
  projectTaskWorkingState,
  createWorkingCheckpoint,
  restoreWorkingCheckpoint,
  reconcileWorkingCheckpoint,
  type WorkingCheckpointStore,
  type AgentReferenceRequest,
  type WorkingRunIdentity,
  type RunStore
} from '@keeco/agent-runtime';

type WorkingStateSource = Pick<
  RunStore,
  'getWorkingIdentity' | 'getWorkingSnapshot' | 'revalidateSessionRun'
>;

function assertOwner(
  run: WorkingRunIdentity | null,
  request: AgentReferenceRequest
): asserts run is WorkingRunIdentity {
  const principal = request.principal;
  if (
    !run ||
    run.id !== request.runId ||
    run.status !== 'running' ||
    !principal ||
    !request.scope ||
    principal.tenantId !== run.tenantId ||
    principal.workspaceId !== run.workspaceId ||
    request.scope.tenantId !== run.tenantId ||
    request.scope.workspaceId !== run.workspaceId ||
    !isDeepStrictEqual(principal, run.input.principal) ||
    !isDeepStrictEqual(principal, run.binding?.principal) ||
    request.sessionId !== run.input.sessionContext?.sessionId ||
    !isDeepStrictEqual(request.reference, run.input.context)
  )
    throw new Error('working_state_access_denied');
}

/** Rebuild from the current Run only. No cached ownership, inferred history or tool bodies. */
export function taskWorkingStateContributor(
  source: WorkingStateSource,
  checkpoints?: WorkingCheckpointStore
): AgentContextContributor {
  const read = async (request: AgentReferenceRequest, persist: boolean) => {
    // Local trusted runs have no cross-task retrieval identity.
    if (!request.principal) return null;
    if (!source.getWorkingSnapshot || !source.getWorkingIdentity)
      throw new Error('working_state_source_unavailable');
    const authorize = async (run: WorkingRunIdentity | null) => {
      request.signal?.throwIfAborted();
      assertOwner(run, request);
      if (run.input.sessionContext && !(await source.revalidateSessionRun?.(run.id))?.ok)
        throw new Error('working_state_access_denied');
    };
    await authorize(await source.getWorkingIdentity(request.runId));
    const snapshot = await source.getWorkingSnapshot(request.runId);
    if (!snapshot) throw new Error('working_state_source_unavailable');
    await authorize(snapshot.run);
    const checkpoint = createWorkingCheckpoint(snapshot);
    const material =
      checkpoints && persist
        ? (await reconcileWorkingCheckpoint(checkpoints, snapshot)).snapshot
        : restoreWorkingCheckpoint(checkpoint, { run: snapshot.run, digest: checkpoint.digest });
    const state = projectTaskWorkingState(material);
    const current = await source.getWorkingSnapshot(request.runId);
    await authorize(current?.run ?? null);
    if (!current || createWorkingCheckpoint(current).digest !== checkpoint.digest)
      throw new Error('working_state_changed_during_read');
    request.signal?.throwIfAborted();
    if (
      !snapshot.calls.length &&
      !state.inputAdoption.adopted.length &&
      !state.inputAdoption.pending.length
    )
      return null;
    return JSON.stringify(state);
  };
  return {
    id: 'keeco.task-working-state',
    version: '2',
    order: -200,
    contribute: (request) => read(request, true),
    async validate(request, content) {
      const current = (await read(request, false)) ?? '';
      if (current === content) return;
      // Recording this model intent advances the legacy driver version AFTER
      // assembly. Permit that monotonic bookkeeping change only when authority,
      // generation, all input/call facts and the entire projection still agree.
      if (current && content) {
        const expected = JSON.parse(content) as ReturnType<typeof projectTaskWorkingState>;
        const fresh = JSON.parse(current) as ReturnType<typeof projectTaskWorkingState>;
        const version = expected.watermark?.driverVersion;
        if (
          Number.isSafeInteger(version) &&
          version >= 0 &&
          version <= fresh.watermark.driverVersion
        ) {
          if (
            isDeepStrictEqual(
              { ...fresh, watermark: { ...fresh.watermark, driverVersion: version } },
              expected
            )
          )
            return;
        }
      }
      throw new Error('working_state_changed_before_adoption');
    }
  };
}
