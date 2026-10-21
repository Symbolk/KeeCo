import {
  SessionError,
  SessionItemProjection,
  readingPositionOf,
  type SessionContextService,
  type SessionAdmissionStore
} from '@keeco/session';
import type { createSessionAutoCompaction } from '@keeco/execution-plane';

export interface RequestedCompactionInput {
  tenantId: string;
  userId: string;
  sessionId: string;
  modelId: string;
  signal: AbortSignal;
}

export type RequestedCompactionResult =
  { status: 'compacted'; throughSeq: number } | { status: 'unchanged' };

/** Idle-session maintenance over the same governed summarizer and context owner. */
export function createRequestedSessionCompaction(options: {
  store: ConstructorParameters<typeof SessionContextService>[0]['store'];
  admission: SessionAdmissionStore;
  context: SessionContextService;
  workspaceId: string;
  compact: ReturnType<typeof createSessionAutoCompaction>;
}) {
  const active = new Set<string>();
  return async (input: RequestedCompactionInput): Promise<RequestedCompactionResult> => {
    const scope = { tenantId: input.tenantId };
    const key = `${input.tenantId}:${input.sessionId}`;
    if (active.has(key)) throw new SessionError('invalid_request', '当前会话正在压缩，请稍候。');
    active.add(key);
    try {
      const check = async () => {
        input.signal.throwIfAborted();
        const session = await options.store.getSession(scope, input.sessionId);
        const members = await options.store.listMemberships(scope, input.sessionId);
        const position = session && readingPositionOf(session, members, 'human', input.userId);
        if (
          !session ||
          session.lifecycle !== 'open' ||
          position?.audience !== 'owner' ||
          position.historyFromInputSeq > 1
        )
          throw new SessionError(
            'permission_denied',
            '只有拥有完整历史访问权限的会话所有者可以压缩上下文。'
          );
        if (
          (await options.admission.liveRootRun(scope, input.sessionId)) ||
          (
            await options.admission.listInputs(scope, input.sessionId, {
              pendingOnly: true,
              limit: 1
            })
          ).length
        )
          throw new SessionError('invalid_request', '请等待当前任务和排队任务结束后再压缩。');
        return { session, position };
      };
      const baseline = await check();
      const head = await options.store.eventHead(scope, input.sessionId);
      await new SessionItemProjection({ store: options.store }).advance(scope, input.sessionId);
      const snapshot = await options.context.buildSnapshot(scope, input.sessionId, {
        position: baseline.position,
        beforeInputSeq: baseline.session.nextInputSeq
      });
      const validateControl = async () => {
        const current = await check();
        if (
          current.session.controlRevision !== baseline.session.controlRevision ||
          current.session.policyRevision !== baseline.session.policyRevision ||
          current.session.stopEpoch !== baseline.session.stopEpoch ||
          current.session.nextInputSeq !== baseline.session.nextInputSeq ||
          (await options.store.eventHead(scope, input.sessionId)) !== head
        )
          throw new SessionError('invalid_request', '压缩期间会话已变化，本次摘要未写入，请重试。');
      };
      const validate = async () => {
        await validateControl();
        const current = await options.context.buildSnapshot(scope, input.sessionId, {
          position: baseline.position,
          beforeInputSeq: baseline.session.nextInputSeq
        });
        if (current.digest !== snapshot.digest)
          throw new SessionError('invalid_request', '压缩期间历史已变化，本次摘要未写入，请重试。');
      };
      const result = await options.compact({
        trigger: 'manual',
        snapshot,
        sessionId: input.sessionId,
        prompt: '',
        principal: {
          tenantId: input.tenantId,
          workspaceId: options.workspaceId,
          subject: { kind: 'user', id: input.userId },
          source: 'http-session',
          delegatedBy: null
        },
        model: {
          identifier: input.modelId,
          ...(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(input.modelId)
            ? { modelCatalogId: input.modelId }
            : {})
        },
        signal: input.signal,
        validateControl,
        validate,
        persist: async (summary) => {
          await validate();
          await options.context.compactAutomatically(scope, input.sessionId, {
            ...summary,
            sourceDigest: snapshot.digest,
            beforeInputSeq: baseline.session.nextInputSeq,
            audience: 'owner',
            trigger: 'manual',
            actor: { type: 'human', id: input.userId },
            now: new Date()
          });
        }
      });
      if (result && 'pending' in result)
        throw new SessionError('invalid_request', '当前会话正在压缩，请稍候。');
      return result
        ? { status: 'compacted', throughSeq: result.throughSeq }
        : { status: 'unchanged' };
    } finally {
      active.delete(key);
    }
  };
}
