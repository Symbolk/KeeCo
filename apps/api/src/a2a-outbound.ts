/**
 * A2A 出站委托桥（本地集成实测件）。
 *
 * 背景：KeeCo 的 A2A 协议栈（packages/protocol-a2a）已具备完整出站能力
 * （A2AOutboundService），但生产代码没有任何调用它的委托入口；本地
 * （local-default）模式下 secrets 为空，a2a-peers 管理路由也不注册。本桥
 * 在会话身份之上补齐“会话 → 出站 A2A send → 轮询 → 取回产物”的委托闭环，
 * 并实现最小记忆复用：同一会话上下文（contextId）下再次委托时，直接取回
 * 该上下文既往终态任务的结构化产物，不再重复触发远端计算。
 *
 * 授权边界：仅允许已审批（enabled、未吊销）的 peer；远端读取通过
 * A2AOutboundService.getTask（逐次重校验审批与意图归属）；产物取回通过
 * 与审批 base_url 同源（origin 校验）的 JSON-RPC 调用完成。
 */

import type { FastifyInstance, FastifyRequest } from 'fastify';
import { newEntityId } from '@keeco/ids';
import { isPeerApprovalLive } from '@keeco/protocol-a2a';
import type {
  A2AOutboundService,
  A2APeerApprovalStore,
  A2AProtocolStore,
  A2ATransportPrincipal,
  A2ARemoteTaskSnapshot
} from '@keeco/protocol-a2a';

export interface A2AOutboundBridgeOptions {
  outbound: A2AOutboundService;
  protocolStore: A2AProtocolStore;
  peerApprovals: A2APeerApprovalStore;
  scope: { tenantId: string; workspaceId: string };
  /** Session-authenticated local user id; null means unauthenticated. */
  resolveUserId(request: FastifyRequest): string | null;
}

interface PeerTaskEnvelope {
  id: string;
  state: string;
  terminal: boolean;
  artifacts: { name: string; parts: { text: string }[] }[];
}

const POLL_TICK_MS = 400;
const POLL_DEADLINE_MS = 110_000;

/** 与 mapping.ts scopeKeyOf 同编码（percent-encode 后 / 连接，单射）。 */
function scopeKeyOf(principal: {
  readonly tenantId: string;
  readonly workspaceId: string;
  readonly kind: string;
  readonly id: string;
}): string {
  return [principal.tenantId, principal.workspaceId, principal.kind, principal.id]
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

function isTerminalState(state: string | undefined): boolean {
  if (!state) return false;
  return ['TASK_STATE_COMPLETED', 'TASK_STATE_CANCELED', 'TASK_STATE_FAILED', 'TASK_STATE_REJECTED'].includes(state);
}

/** 与审批 origin 同源的 JSON-RPC 调用（origin 校验后仅允许审批 base_url 源）。 */
async function peerJsonRpc(
  peer: { baseUrl: string; cardJson: unknown },
  method: string,
  params: Record<string, unknown>
): Promise<{ result?: unknown; error?: { code: number; message: string } }> {
  const allowed = new URL(peer.baseUrl).origin;
  const card = (peer.cardJson ?? {}) as { supportedInterfaces?: { url?: string }[] };
  const iface = card.supportedInterfaces?.[0]?.url;
  const endpoint = iface && iface.trim() !== '' ? iface : `${peer.baseUrl.replace(/\/$/, '')}/jsonrpc`;
  let endpointOrigin: string;
  try {
    endpointOrigin = new URL(endpoint).origin;
  } catch {
    throw new Error(`A2A outbound blocked: unparseable peer endpoint ${endpoint}`);
  }
  if (endpointOrigin !== allowed)
    throw new Error(`A2A outbound blocked: ${endpointOrigin} is not the approved peer origin ${allowed}`);
  const body = JSON.stringify({
    jsonrpc: '2.0',
    id: newEntityId(),
    method,
    params
  });
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body,
    signal: AbortSignal.timeout(POLL_DEADLINE_MS)
  });
  if (!response.ok) throw new Error(`A2A peer ${method} failed: HTTP ${response.status}`);
  return (await response.json()) as { result?: unknown; error?: { code: number; message: string } };
}

function taskEnvelopeOf(raw: any): PeerTaskEnvelope {
  const task = raw?.task ?? raw;
  const stateNumber = typeof task?.status?.state === 'number' ? (task.status.state as number) : -1;
  const state: string =
    stateNumber >= 0 && stateNumber <= 8
      ? `TASK_STATE_${['UNSPECIFIED', 'SUBMITTED', 'WORKING', 'INPUT_REQUIRED', 'COMPLETED', 'CANCELED', 'FAILED', 'REJECTED', 'AUTH_REQUIRED'][stateNumber]}`
      : String(task?.status?.state ?? 'TASK_STATE_UNSPECIFIED');
  const artifacts = (task?.artifacts ?? []).map((artifact: any) => ({
    name: String(artifact?.name ?? 'artifact'),
    parts: (artifact?.parts ?? []).filter((part: any) => typeof part?.text === 'string')
  }));
  return { id: String(task?.id ?? ''), state, terminal: isTerminalState(state), artifacts };
}

async function fetchPeerTask(
  peer: { baseUrl: string; cardJson: unknown },
  remoteTaskId: string
): Promise<PeerTaskEnvelope> {
  const envelope = await peerJsonRpc(peer, 'tasks/get', { id: remoteTaskId });
  if (envelope.error) throw new Error(`A2A peer tasks/get error ${envelope.error.code}: ${envelope.error.message}`);
  return taskEnvelopeOf(envelope.result);
}

function transportPrincipalOf(userId: string, scope: { tenantId: string; workspaceId: string }): A2ATransportPrincipal {
  return {
    kind: 'user',
    id: userId,
    tenantId: scope.tenantId,
    workspaceId: scope.workspaceId,
    authenticatedBy: 'http-session'
  };
}

export function registerA2AOutboundBridge(app: FastifyInstance, options: A2AOutboundBridgeOptions): void {
  const { outbound, protocolStore, peerApprovals, scope } = options;

  async function approvedPeerOrNull(peerId: string) {
    const record = await peerApprovals.getPeerApproval({
      peerId,
      tenantId: scope.tenantId,
      workspaceId: scope.workspaceId
    });
    if (!record || !isPeerApprovalLive(record)) return null;
    return record;
  }

  app.post<{ Params: { peerId: string }; Body: { text?: string; contextId?: string } }>(
    '/api/v1/a2a-peers/:peerId/send',
    async (request, reply) => {
      const userId = options.resolveUserId(request);
      if (!userId) return reply.code(401).send({ ok: false, error: 'session required' });
      const { peerId } = request.params;
      const text = (request.body?.text ?? '').trim();
      if (text === '') return reply.code(400).send({ ok: false, error: 'text required' });
      const contextId = (request.body?.contextId ?? '').trim() || undefined;

      const principal = transportPrincipalOf(userId, scope);
      const scopeKey = scopeKeyOf({
        tenantId: principal.tenantId,
        workspaceId: principal.workspaceId,
        kind: principal.kind,
        id: principal.id
      });

      const peer = await approvedPeerOrNull(peerId);
      if (!peer) return reply.code(404).send({ ok: false, error: `peer ${peerId} is not approved` });

      const startedAt = Date.now();

      // ---- 记忆复用：同一上下文既往终态直接取回，不再触发远端计算 ----
      if (contextId) {
        const prior = await protocolStore.findOutboundIntentsByContext({ peerId, contextId, scopeKey });
        const terminal = prior.find((record) => record.state === 'terminal' && record.remoteTaskId);
        if (terminal) {
          try {
            const envelope = await fetchPeerTask(peer, terminal.remoteTaskId!);
            return reply.send({
              ok: true,
              memoryHit: true,
              outcome: 'terminal',
              remoteTaskId: envelope.id,
              state: envelope.state,
              terminal: envelope.terminal,
              artifacts: envelope.artifacts,
              latencyMs: Date.now() - startedAt
            });
          } catch (error) {
            return reply.send({
              ok: false,
              error: `memory recall failed: ${String(error)}`,
              memoryRecallFailed: true,
              remoteTaskId: terminal.remoteTaskId
            });
          }
        }
      }

      // ---- 新委托：send → 轮询 → 取回产物 ----
      const messageId = newEntityId();
      let result;
      try {
        result = await outbound.send({
          peerId,
          principal,
          messageId,
          text,
          ...(contextId ? { contextId } : {}),
          returnImmediately: false,
          acceptedOutputModes: ['text/plain']
        });
      } catch (error) {
        return reply.code(502).send({ ok: false, error: `outbound send failed: ${String(error)}` });
      }

      if (result.outcome === 'refused')
        return reply.code(502).send({
          ok: false,
          outcome: 'refused',
          code: result.code,
          message: result.message,
          record: result.record
        });
      if (result.outcome === 'unknown')
        return reply.code(502).send({
          ok: false,
          outcome: 'unknown',
          reason: result.reason,
          detail: result.detail,
          record: result.record
        });
      if (result.outcome === 'message')
        return reply.send({ ok: true, outcome: 'message', messageId: result.messageId, record: result.record });

      // outcome: 'task' | 'replay' | 'observed'
      let snapshot: A2ARemoteTaskSnapshot | undefined;
      let remoteTaskId: string | undefined;
      if (result.outcome === 'task') {
        snapshot = result.snapshot;
        remoteTaskId = snapshot.taskId;
      } else {
        remoteTaskId = result.record.remoteTaskId ?? undefined;
        if (!remoteTaskId)
          return reply.send({
            ok: false,
            outcome: result.outcome,
            error: 'remote task id unavailable; cannot continue polling',
            record: result.record
          });
      }
      const taskId = snapshot?.taskId ?? remoteTaskId;

      while ((!snapshot || !snapshot.terminal) && Date.now() - startedAt < POLL_DEADLINE_MS) {
        await new Promise((resolve) => setTimeout(resolve, POLL_TICK_MS));
        try {
          snapshot = await outbound.getTask(principal, peerId, taskId);
        } catch (error) {
          return reply.code(502).send({ ok: false, error: `poll getTask failed: ${String(error)}` });
        }
      }
      if (!snapshot || !snapshot.terminal)
        return reply.send({
          ok: false,
          error: 'remote task not terminal within bridge deadline',
          remoteTaskId: taskId,
          state: snapshot?.state
        });

      let envelope: PeerTaskEnvelope | null = null;
      try {
        envelope = await fetchPeerTask(peer, taskId);
      } catch (error) {
        return reply.send({
          ok: false,
          error: `artifact recall failed: ${String(error)}`,
          remoteTaskId: taskId,
          state: snapshot.state
        });
      }

      return reply.send({
        ok: true,
        memoryHit: false,
        outcome: 'terminal',
        remoteTaskId: envelope.id,
        state: envelope.state,
        terminal: envelope.terminal,
        artifactCount: envelope.artifacts.length,
        artifacts: envelope.artifacts,
        latencyMs: Date.now() - startedAt
      });
    }
  );

  app.get<{ Params: { peerId: string; remoteTaskId: string } }>(
    '/api/v1/a2a-peers/:peerId/tasks/:remoteTaskId',
    async (request, reply) => {
      const userId = options.resolveUserId(request);
      if (!userId) return reply.code(401).send({ ok: false, error: 'session required' });
      const { peerId, remoteTaskId } = request.params;
      const principal = transportPrincipalOf(userId, scope);
      try {
        const snapshot = await outbound.getTask(principal, peerId, remoteTaskId);
        const peer = await approvedPeerOrNull(peerId);
        let envelope: PeerTaskEnvelope | null = null;
        if (peer) {
          try {
            envelope = await fetchPeerTask(peer, remoteTaskId);
          } catch {
            envelope = null;
          }
        }
        return reply.send({
          ok: true,
          snapshot: { ...snapshot },
          ...(envelope ? { task: envelope } : {})
        });
      } catch (error) {
        return reply.code(502).send({ ok: false, error: String(error) });
      }
    }
  );
}
