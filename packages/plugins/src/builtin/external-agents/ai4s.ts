import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { newEntityId } from '@keeco/ids';
import {
  EXTERNAL_AGENT_GATEWAY_CONTENT_POLICY,
  EXTERNAL_AGENT_MODEL_CONTENT_POLICY,
  type ExternalAgentProvider
} from '@keeco/contracts';
import type { ExternalAgentStore, ExternalCall, StoredExternalActivity } from './store.js';

/**
 * AI4S HTTP/A2A provider: nine independent, self-managed Python algorithm
 * services. KeeCo acts purely as an A2A client (it never spawns, supervises or
 * owns the peer process). The wire contract is frozen (2026-11-03):
 *   GET  {base}/a2a/agent-card.json
 *   POST {base}/a2a/v1  JSON-RPC 2.0: SendMessage / GetTask / ListTasks / CancelTask
 * AI4S inference is pure-algorithm (zero model), so every run carries the
 * external-private model content policy. No model relay is implemented; remote
 * services cannot consume a loopback-injected model.
 */

export interface Ai4sServiceSpec {
  /** Provider enum value (protocol alias, never a KeeCo entity id). */
  provider: ExternalAgentProvider;
  /** Chinese display name. */
  name: string;
  /** A2A agent-card name / session mention alias. */
  agentName: string;
  /** Default loopback port. */
  port: number;
  /** Per-task timeout. 06 space quality is a multi-hour batch scan; 07 scheduling
   *  is the heaviest algorithm solve; the rest are short. */
  timeoutMs: number;
  /** Cordis Context service key registered for this connection. */
  cordisServiceKey:
    | 'ai4sLaserHealthMonitorConnection'
    | 'ai4sSteelFaultDiagnosisConnection'
    | 'ai4sMultiagentVerificationConnection'
    | 'ai4sMarketRegulationConnection'
    | 'ai4sEquityValuationConnection'
    | 'ai4sSpaceDataQualityConnection'
    | 'ai4sCapacitySchedulingConnection'
    | 'ai4sImpellerProcessConnection'
    | 'ai4sKaryotypeConnection';
}

export const AI4S_SERVICES = [
  {
    provider: 'ai4s-laser-health-monitor',
    name: '激光器健康监测',
    agentName: 'laser-health-monitor',
    port: 18001,
    timeoutMs: 300_000,
    cordisServiceKey: 'ai4sLaserHealthMonitorConnection'
  },
  {
    provider: 'ai4s-steel-fault-diagnosis',
    name: '钢铁故障诊断',
    agentName: 'steel-fault-diagnosis',
    port: 18002,
    timeoutMs: 300_000,
    cordisServiceKey: 'ai4sSteelFaultDiagnosisConnection'
  },
  {
    provider: 'ai4s-multiagent-verification',
    name: '多智能体可信研判',
    agentName: 'multiagent-verification',
    port: 18003,
    timeoutMs: 300_000,
    cordisServiceKey: 'ai4sMultiagentVerificationConnection'
  },
  {
    provider: 'ai4s-market-regulation',
    name: '市场监管巡检',
    agentName: 'market-regulation-patrol',
    port: 18004,
    timeoutMs: 300_000,
    cordisServiceKey: 'ai4sMarketRegulationConnection'
  },
  {
    provider: 'ai4s-equity-valuation',
    name: '股权投资估值',
    agentName: 'equity-valuation-advisor',
    port: 18005,
    timeoutMs: 300_000,
    cordisServiceKey: 'ai4sEquityValuationConnection'
  },
  {
    provider: 'ai4s-space-data-quality',
    name: '空间数据质量评价',
    agentName: 'space-data-quality-auditor',
    port: 18006,
    timeoutMs: 7_200_000,
    cordisServiceKey: 'ai4sSpaceDataQualityConnection'
  },
  {
    provider: 'ai4s-capacity-scheduling',
    name: '有限产能排产',
    agentName: 'capacity-scheduler',
    port: 18007,
    timeoutMs: 600_000,
    cordisServiceKey: 'ai4sCapacitySchedulingConnection'
  },
  {
    provider: 'ai4s-impeller-process',
    name: '叶轮工艺参数推荐',
    agentName: 'impeller-process-advisor',
    port: 18008,
    timeoutMs: 300_000,
    cordisServiceKey: 'ai4sImpellerProcessConnection'
  },
  {
    provider: 'ai4s-karyotype',
    name: '染色体核型分析',
    agentName: 'karyotype-review-assistant',
    port: 18009,
    timeoutMs: 300_000,
    cordisServiceKey: 'ai4sKaryotypeConnection'
  }
] as const satisfies readonly Ai4sServiceSpec[];

export function isAi4sProvider(provider: string): boolean {
  return AI4S_SERVICES.some((service) => service.provider === provider);
}
export function ai4sServiceFor(provider: string): Ai4sServiceSpec | undefined {
  return AI4S_SERVICES.find((service) => service.provider === provider);
}
export function ai4sDefaultBaseUrl(port: number): string {
  return `http://127.0.0.1:${port}`;
}

export interface Ai4sConnectionConfig {
  provider: ExternalAgentProvider;
  /** Service root, e.g. http://127.0.0.1:18001. Empty only before settings resolve. */
  baseUrl: string;
  /** Resolved access token; attached as `Authorization: Bearer` when present. */
  tokenRef?: string;
  timeoutMs: number;
  /** AI4S services are external-private by design; 'keeco' is rejected at setup. */
  modelSource?: 'external-private' | 'keeco';
}

const entityPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const digestOf = (value: unknown) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');
const unknownOutcome = (reason?: string) =>
  Object.assign(new Error(`external_agent_outcome_unknown${reason ? `:${reason}` : ''}`), {
    code: 'EXTERNAL_UNKNOWN'
  });
const safeFailureCode = (error: unknown) =>
  error instanceof Error && /^external_agent_[a-z0-9_]{1,100}$/.test(error.message)
    ? error.message
    : error instanceof Error && error.name === 'TimeoutError'
      ? 'native_timeout'
      : error instanceof Error && error.name === 'AbortError'
        ? 'native_cancelled'
        : error instanceof SyntaxError
          ? 'native_invalid_response'
          : error instanceof TypeError
            ? 'native_transport_failed'
            : 'native_failure';

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
function textFromTask(task: unknown): string {
  const row = asRecord(task);
  const parts = Array.isArray(asRecord(row.message).parts)
    ? (asRecord(row.message).parts as unknown[])
    : [];
  const inline = parts
    .map((part) => {
      const p = asRecord(part);
      return p.kind === 'text' && typeof p.text === 'string' ? p.text : '';
    })
    .filter(Boolean)
    .join('\n');
  const artifacts = Array.isArray(row.artifacts) ? (row.artifacts as unknown[]) : [];
  const artifactText = artifacts
    .flatMap((artifact) => {
      const parts = Array.isArray(asRecord(artifact).parts)
        ? (asRecord(artifact).parts as unknown[])
        : [];
      return parts.map((part) => {
        const p = asRecord(part);
        return p.kind === 'text' && typeof p.text === 'string' ? p.text : '';
      });
    })
    .filter(Boolean)
    .join('\n');
  return [inline, artifactText].filter(Boolean).join('\n');
}

/** JSON-RPC 2.0 over HTTP client for the frozen AI4S A2A contract. */
export class Ai4sHttpClient {
  constructor(private readonly config: Ai4sConnectionConfig) {}

  private get endpoint(): string {
    return this.config.baseUrl.replace(/\/+$/, '');
  }

  private authHeaders(): Record<string, string> {
    return this.config.tokenRef
      ? { authorization: `Bearer ${this.config.tokenRef}` }
      : {};
  }

  /** GET {base}/a2a/agent-card.json with a short timeout and contract validation. */
  async fetchCard(signal?: AbortSignal): Promise<Record<string, unknown>> {
    if (!this.config.baseUrl) throw new Error('external_agent_endpoint_required');
    let response: Response;
    try {
      response = await fetch(`${this.endpoint}/a2a/agent-card.json`, {
        method: 'GET',
        redirect: 'error',
        headers: { accept: 'application/json', ...this.authHeaders() },
        signal: AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(3_000)])
      });
    } catch (error) {
      throw new Error(
        error instanceof Error && error.name === 'AbortError'
          ? 'external_agent_endpoint_timeout'
          : 'external_agent_endpoint_unreachable'
      );
    }
    if (!response.ok) throw new Error(`external_agent_a2a_http_${response.status}`);
    const body = await response.text();
    if (body.length > 64 * 1024) throw new Error('external_agent_card_too_large');
    let card: unknown;
    try {
      card = JSON.parse(body);
    } catch {
      throw new Error('external_agent_card_invalid');
    }
    return this.validateCard(card);
  }

  validateCard(card: unknown): Record<string, unknown> {
    const row = asRecord(card);
    if (row.protocolBinding !== 'JSONRPC') throw new Error('external_agent_card_binding');
    if (typeof row.protocolVersion !== 'string' || !/^1(?:\.|$)/.test(row.protocolVersion))
      throw new Error('external_agent_card_version');
    if (typeof row.url !== 'string' || row.url !== `${this.endpoint}/a2a/v1`)
      throw new Error('external_agent_card_url');
    if (!Array.isArray(row.skills) || row.skills.length === 0)
      throw new Error('external_agent_card_skills');
    return row;
  }

  async rpc(method: string, params: Record<string, unknown>, signal: AbortSignal): Promise<unknown> {
    if (!this.config.baseUrl) throw new Error('external_agent_endpoint_required');
    const id = Math.floor(Math.random() * 0x7fffffff);
    let response: Response;
    try {
      response = await fetch(`${this.endpoint}/a2a/v1`, {
        method: 'POST',
        redirect: 'error',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json',
          ...this.authHeaders()
        },
        body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
        signal
      });
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') throw error;
      throw new Error('external_agent_endpoint_unreachable');
    }
    if (!response.ok) throw new Error(`external_agent_a2a_http_${response.status}`);
    const body = await response.text();
    if (body.length > 4 * 1024 * 1024) throw new Error('external_agent_message_limit');
    let reply: unknown;
    try {
      reply = JSON.parse(body);
    } catch {
      throw new Error('external_agent_a2a_protocol_failed');
    }
    const envelope = asRecord(reply);
    if (envelope.jsonrpc !== '2.0' || envelope.id !== id)
      throw new Error('external_agent_a2a_protocol_failed');
    if (envelope.error) {
      const err = asRecord(envelope.error);
      const code = typeof err.code === 'number' ? err.code : 0;
      throw new Error(
        code === -32602
          ? 'external_agent_a2a_invalid_params'
          : code === -32004
            ? 'external_agent_a2a_task_not_found'
            : 'external_agent_a2a_error'
      );
    }
    return envelope.result;
  }
}

export type Ai4sTaskStatus = 'submitted' | 'working' | 'completed' | 'failed' | 'canceled';
const TERMINAL: ReadonlySet<string> = new Set(['completed', 'failed', 'canceled']);

export interface Ai4sInvocation {
  ownerId: string;
  sessionId: string;
  runId: string;
  callId: string;
  executionScope: { tenantId: string; workspaceId: string };
  prompt: string;
  signal: AbortSignal;
  authorize(): Promise<void>;
  present?: (activity: StoredExternalActivity) => Promise<void>;
}

/** Connection object shaped for createConnectionPlugin: run / status / reconcile / close. */
export class Ai4sConnection {
  private readonly config: Readonly<Ai4sConnectionConfig>;
  private readonly store: ExternalAgentStore;
  private readonly client: Ai4sHttpClient;
  private readonly stop = new AbortController();
  private readonly jobs = new Set<Promise<unknown>>();
  private closed = false;

  constructor(config: Ai4sConnectionConfig, store: ExternalAgentStore) {
    if (
      !Number.isInteger(config.timeoutMs) ||
      config.timeoutMs < 1_000 ||
      config.timeoutMs > 8_640_000
    )
      throw new Error('external_agent_invalid_timeout');
    this.config = Object.freeze({ ...config });
    this.store = store.forProvider(config.provider);
    this.client = new Ai4sHttpClient(this.config);
  }

  private track<T>(job: Promise<T>): Promise<T> {
    this.jobs.add(job);
    void job.finally(() => this.jobs.delete(job)).catch(() => {});
    return job;
  }

  /** Read-only liveness probe: card + light ListTasks. Never starts a task. */
  async status(ownerId?: string): Promise<Record<string, unknown>> {
    if (this.closed) throw new Error('external_agent_plugin_closed');
    if (ownerId && !entityPattern.test(ownerId))
      throw new Error('external_agent_identity_required');
    let reachable = false;
    let protocol: 'a2a-1.0' | 'unreachable' = 'unreachable';
    let auth: 'not-checked' | 'configured' = this.config.tokenRef ? 'configured' : 'not-checked';
    if (this.config.baseUrl) {
      try {
        await this.client.fetchCard();
        reachable = true;
        protocol = 'a2a-1.0';
      } catch {
        reachable = false;
        auth = this.config.tokenRef ? 'configured' : 'not-checked';
      }
    }
    return {
      provider: this.config.provider,
      modelContentPolicy:
        this.config.modelSource === 'keeco'
          ? EXTERNAL_AGENT_GATEWAY_CONTENT_POLICY
          : EXTERNAL_AGENT_MODEL_CONTENT_POLICY,
      protocol,
      pluginVersion: '0.1.0',
      available: reachable,
      installed: reachable,
      runtimeSupported: reachable,
      authenticated: auth,
      endpoint: this.config.baseUrl || null,
      control: 'http-a2a-client-no-spawn',
      memory: 'explicit-task-context-only'
    };
  }

  run(input: Ai4sInvocation): Promise<Record<string, unknown>> {
    return this.track(
      this.store.coordinate(`${input.ownerId}:${input.sessionId}`, () => this.perform(input))
    );
  }

  private async perform(input: Ai4sInvocation): Promise<Record<string, unknown>> {
    if (this.closed) throw new Error('external_agent_plugin_closed');
    if (
      ![input.ownerId, input.sessionId, input.runId].every((id) => entityPattern.test(id)) ||
      !input.callId ||
      !input.executionScope?.tenantId ||
      !input.executionScope.workspaceId
    )
      throw new Error('external_agent_identity_required');
    if (!input.prompt.trim() || Buffer.byteLength(input.prompt) > 128 * 1024)
      throw new Error('external_agent_prompt_limit');
    if (this.config.modelSource === 'keeco')
      throw new Error('external_agent_model_source_unsupported');
    const signal = AbortSignal.any([
      input.signal,
      this.stop.signal,
      AbortSignal.timeout(this.config.timeoutMs)
    ]);
    signal.throwIfAborted();
    await input.authorize();
    const scope = { ...input.executionScope };
    const binding = digestOf({
      runtime: 'ai4s-http-a2a-0.1.0',
      baseUrl: this.config.baseUrl,
      provider: this.config.provider
    });
    const digest = digestOf({ binding, prompt: input.prompt, scope });
    const prior = await this.store.find(input.runId, input.callId);
    if (prior) {
      if (
        prior.ownerId !== input.ownerId ||
        prior.sessionId !== input.sessionId ||
        prior.digest !== digest
      )
        throw new Error('external_agent_call_conflict');
      if (prior.state !== 'completed') throw unknownOutcome();
      await input.authorize();
      signal.throwIfAborted();
      return this.result(prior, true);
    }
    if ((await this.store.uncertain(input.ownerId, input.sessionId)).length)
      throw unknownOutcome();
    const call: ExternalCall = {
      id: newEntityId(),
      ownerId: input.ownerId,
      sessionId: input.sessionId,
      runId: input.runId,
      callId: input.callId,
      digest,
      binding,
      state: 'prepared',
      threadId: null,
      turnId: null,
      output: null
    };
    await this.store.insert(call);
    let taskId = '';
    try {
      signal.throwIfAborted();
      // Validate the endpoint/card before accepting the task into the ledger.
      await this.client.fetchCard(signal);
      // messageId is stable per KeeCo call: repeated submissions are idempotent
      // on the peer side (same messageId -> same taskId).
      const submitted = asRecord(await this.client.rpc('SendMessage', {
        messageId: call.id,
        text: input.prompt
      }, signal));
      if (typeof submitted.taskId !== 'string' || !submitted.taskId)
        throw new Error('external_agent_a2a_task_required');
      taskId = submitted.taskId;
      call.threadId = taskId;
      await this.store.update(call.id, { threadId: taskId, state: 'dispatched' });
      let status = this.asStatus(submitted.status);
      let outputText = textFromTask(submitted);
      while (!TERMINAL.has(status)) {
        signal.throwIfAborted();
        await delay(2_500, undefined, { signal });
        const task = asRecord(await this.client.rpc('GetTask', { taskId }, signal));
        if (typeof task.taskId === 'string' && task.taskId !== taskId)
          throw new Error('external_agent_a2a_task_mismatch');
        status = this.asStatus(task.status);
        outputText = textFromTask(task) || outputText;
      }
      if (signal.aborted) throw new Error('native_cancelled');
      call.state = status === 'completed' ? 'completed' : status === 'canceled' ? 'interrupted' : 'failed';
      call.output = outputText;
      await this.store.update(call.id, { state: call.state, output: call.output });
      return this.result(call, false);
    } catch (error) {
      let uncertain = true;
      // Best-effort cancel: never block the ledger update on the peer.
      if (taskId) {
        try {
          await this.client.rpc('CancelTask', { taskId }, AbortSignal.timeout(3_000));
        } catch {
          /* cancellation is advisory */
        }
      }
      if (error instanceof Error && error.message.startsWith('external_agent_')) uncertain = false;
      await this.store.update(call.id, { state: uncertain ? 'unknown' : 'failed' });
      if (uncertain) throw unknownOutcome(safeFailureCode(error));
      if (error instanceof Error && error.message.startsWith('external_agent_')) throw error;
      throw new Error('external_agent_ai4s_protocol_failed');
    }
  }

  private asStatus(value: unknown): Ai4sTaskStatus {
    return value === 'working' || value === 'completed' || value === 'failed' || value === 'canceled'
      ? value
      : 'submitted';
  }

  reconcile(input: Omit<Ai4sInvocation, 'prompt'>): Promise<Record<string, unknown>> {
    return this.track(
      this.store.coordinate(`${input.ownerId}:${input.sessionId}`, async () => {
        if (this.closed) throw new Error('external_agent_plugin_closed');
        input.signal.throwIfAborted();
        await input.authorize();
        const pending = await this.store.uncertain(input.ownerId, input.sessionId);
        await input.authorize();
        return {
          provider: this.config.provider,
          checked: 0,
          matched: 0,
          unknown: pending.length,
          retried: false,
          // Boundary: A2A GetTask reconciliation of unknown tasks is not performed
          // here. The peer is independent and KeeCo does not resend; unresolved
          // calls remain 'unknown' for the activity projection to surface.
          reason: pending.length ? 'a2a_reconcile_not_performed' : null
        };
      })
    );
  }

  private result(
    call: { id: string; state: string; output: string | null; ownerId: string; sessionId: string },
    duplicate: boolean
  ): Record<string, unknown> {
    return {
      provider: this.config.provider,
      modelContentPolicy:
        this.config.modelSource === 'keeco'
          ? EXTERNAL_AGENT_GATEWAY_CONTENT_POLICY
          : EXTERNAL_AGENT_MODEL_CONTENT_POLICY,
      protocol: 'a2a-1.0',
      pluginVersion: '0.1.0',
      externalCallId: call.id,
      state: call.state,
      output: call.output ?? '',
      duplicate,
      provenance: 'external-agent-reported',
      memoryWrite: 'not-performed'
    };
  }

  async close(): Promise<void> {
    this.closed = true;
    this.stop.abort();
    await Promise.allSettled([...this.jobs]);
  }
}
