import { assetLocalization } from '@keeco/contracts';
import { registerAsrStreamRoute, type AsrActor } from './asr.js';
import type { SpeechModelResources } from './speech-models.js';
import type { AsrService } from '@keeco/asr';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import { DEVICE_MODEL_STREAM_TYPE, deviceModelErrorCode } from './device-model-stream.js';
import { MonthlyBudgetService } from '@keeco/usage';
import { z } from 'zod';
import { newEntityId } from '@keeco/ids';
import {
  readResourceIdentity,
  type DeviceAuthorizationPort,
  type DeviceResourceAuthentication
} from '@keeco/identity';
import type {
  ModelCatalogService,
  ModelCatalogStore,
  createAdHocModelCall
} from '@keeco/model-gateway';
import type {
  AgentAuthoringService,
  AgentLifecycleService,
  AgentSpec
} from '@keeco/plugins/builtin/agents';
import {
  approvalDigest,
  toolUserArguments,
  type RunStore,
  type ModelStreamDelta,
  type AgentRunService
} from '@keeco/agent-runtime';
import type { RunRoutesOptions } from './runs.js';
import { executableAgentConfigs } from './agent-center.js';
import {
  launchAgentRuntimeSession,
  type AgentRuntimeSessionStore,
  type AgentRuntimeTrigger
} from './agent-runtime-sessions.js';

export const DEVICE_RESOURCE_PATHS = [
  '/api/v1/device-resources/todos',
  '/api/v1/device-resources/catalog',
  '/api/v1/device-resources/summary',
  '/api/v1/device-resources/model',
  '/api/v1/device-resources/conversation',
  '/api/v1/device-resources/agent',
  '/api/v1/device-resources/result',
  '/api/v1/device-resources/cancel',
  '/api/v1/device-resources/approval'
] as const;
const reference = z.string().min(1).max(200);
const resourceInput = z.strictObject({ tenantId: reference, resourceId: reference });
const modelInput = resourceInput.extend({
  messages: z
    .array(
      z.strictObject({ role: z.enum(['user', 'assistant']), text: z.string().min(1).max(12000) })
    )
    .min(1)
    .max(20)
});
const toolCall = z.strictObject({
  id: reference,
  name: reference,
  arguments: z.string().max(128_000)
});
const conversationInput = resourceInput.extend({
  transcript: z
    .array(
      z.strictObject({
        role: z.enum(['user', 'assistant', 'tool']),
        content: z.string().max(256_000),
        reasoning: z.string().max(256_000).optional(),
        toolCallId: reference.optional(),
        toolName: reference.optional(),
        toolCalls: z.array(toolCall).max(64).optional()
      })
    )
    .min(1)
    .max(200),
  tools: z
    .array(
      z.strictObject({
        id: reference,
        description: z.string().max(32_000).optional(),
        inputSchema: z.record(z.string(), z.unknown()).optional()
      })
    )
    .max(128),
  instructions: z.array(z.string().max(128_000)).max(32).default([]),
  responseFormat: z.literal('json_object').optional(),
  outputContinuationProtocol: z.literal('durable-output-v1').optional(),
  inferenceBudget: z
    .strictObject({
      protocol: z.literal('single-inference-v1'),
      maxInputTokens: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
      maxOutputTokens: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
      inputAccounting: z.literal('capacity-reservation'),
      outputReservationTokens: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).optional()
    })
    .optional()
});
const agentInput = resourceInput.extend({ prompt: z.string().min(1).max(12000) });
class ResourceError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
    message: string
  ) {
    super(message);
  }
}
export interface DeviceResourceOptions {
  pool: Pool;
  speech?: { models: SpeechModelResources; service: AsrService };
  devices: DeviceAuthorizationPort;
  models: ModelCatalogService;
  catalog: ModelCatalogStore;
  modelCall: ReturnType<typeof createAdHocModelCall>;
  agents: AgentAuthoringService;
  lifecycle: AgentLifecycleService;
  sessions: AgentRuntimeSessionStore;
  trigger: AgentRuntimeTrigger;
  ledger: RunStore;
  runs: Pick<AgentRunService, 'cancel'>;
  bridgedApprovals?: RunRoutesOptions['bridgedApprovals'];
  cancelBridgedRun?: RunRoutesOptions['cancelBridgedRun'];
  kickExecution?: () => void;
  checkGraph?: (spec: AgentSpec) => void;
  canViewUsage?(actor: { tenantId: string; userId: string }): Promise<boolean>;
  canUse(actor: { tenantId: string; userId: string }): Promise<boolean>;
}

/** Narrow use-only protocol. No cookie exchange, arbitrary proxy, configuration
 * writes or credential export. Resource owners remain the billing authority. */
export function registerDeviceResources(app: FastifyInstance, deps: DeviceResourceOptions) {
  const authenticate = async (request: FastifyRequest) => {
    const deviceKey = /^Bearer ([A-Za-z0-9_-]+)$/.exec(request.headers.authorization ?? '')?.[1];
    const device = deviceKey ? await deps.devices.resolveDevicePrincipal({ deviceKey }) : null;
    if (!device)
      throw new ResourceError(401, 'device_access_revoked', '设备授权已失效，请在 Web 重新授权。');
    const proof: DeviceResourceAuthentication = {
      kind: 'device-resource',
      accountId: device.accountId,
      deviceId: device.deviceId,
      generation: device.generation
    };
    const identity = await readResourceIdentity(deps.pool, { account: proof });
    if (!identity) throw new ResourceError(401, 'device_access_revoked', '设备授权已失效。');
    const owner = identity.members.find((member) => member.id === device.ownerUserId);
    if (!owner)
      throw new ResourceError(403, 'account_resource_unavailable', '账号使用身份暂不可用。');
    return {
      proof,
      members: identity.members,
      actor: {
        tenantId: owner.tenant_id,
        userId: owner.id,
        admin: false,
        accountAuthentication: proof
      }
    };
  };
  const catalog = async (request: FastifyRequest) => {
    const auth = await authenticate(request);
    const models = [];
    const visible = await deps.models.listModelsForUser(auth.actor, 'execution');
    const preferred = await deps.models.defaultPreferenceView(auth.actor);
    for (const member of auth.members) {
      const actor = { tenantId: member.tenant_id, userId: member.id };
      if (!(await deps.canUse(actor))) continue;
      const source = { id: member.tenant_id, name: member.name, kind: member.kind };
      for (const model of visible) {
        const row = await deps.catalog.getModel(member.tenant_id, model.id);
        if (!row) continue;
        models.push({
          id: model.id,
          ...assetLocalization(row),
          name: assetLocalization(row).name ?? model.modelId,
          providerId: model.providerId,
          providerName:
            (await deps.catalog.getProvider(member.tenant_id, model.providerId))?.name ?? null,
          modelId: model.modelId,
          upstreamModelId: model.upstreamModelId,
          preferred:
            preferred.available &&
            [model.id, model.modelId].includes(preferred.effectiveModelId ?? ''),
          contextLength: model.contextLength,
          maxOutputTokens: model.maxOutputTokens,
          inferenceBudgetProtocol: 'single-inference-v1',
          reasoningReplayProtocol: 'assistant-reasoning-v1',
          outputContinuationProtocol: 'durable-output-v1',
          modelTypes: model.modelTypes,
          modelFeatures: model.modelFeatures,
          protocolCapabilities: model.protocolCapabilities,
          source,
          pricing: model.pricing,
          ownerUserId: model.ownerUserId
        });
      }
    }
    const agents = [];
    for (const member of auth.members) {
      if (!(await deps.canUse({ tenantId: member.tenant_id, userId: member.id }))) continue;
      const executable = await executableAgentConfigs(
        deps.lifecycle,
        member.tenant_id,
        deps.checkGraph
      );
      for (const agent of await deps.agents.listAgents(member.tenant_id)) {
        if (!executable.has(agent.id)) continue;
        agents.push({
          id: agent.id,
          ...assetLocalization(executable.get(agent.id)?.metadata),
          name:
            assetLocalization(executable.get(agent.id)?.metadata).name ??
            assetLocalization({ name: executable.get(agent.id)?.metadata.name || agent.name })
              .name ??
            {},
          description:
            assetLocalization(executable.get(agent.id)?.metadata).description ??
            assetLocalization({ description: executable.get(agent.id)?.metadata.description })
              .description ??
            {},
          source: { id: member.tenant_id, name: member.name, kind: member.kind }
        });
      }
    }
    return { auth, models, agents };
  };
  const receipt = async (accountId: string, requestId: string) =>
    (
      await deps.pool.query(
        `SELECT request_id AS "requestId",funding_kind AS "fundingKind",funding_owner_id AS "fundingOwnerId",
       billing_mode AS "billingMode",cost_decimal::text AS "costDecimal",currency,total_tokens AS "totalTokens"
     FROM usage_events WHERE account_id=$1 AND request_id=$2`,
        [accountId, requestId]
      )
    ).rows;
  const handlers = {
    summary: async (request: FastifyRequest) => {
      const auth = await authenticate(request);
      const budgets = new MonthlyBudgetService(deps.pool);
      const enterprises = [];
      for (const member of auth.members) {
        if (member.kind !== 'organization') continue;
        const actor = { tenantId: member.tenant_id, userId: member.id };
        const source = { tenantId: member.tenant_id, tenantName: member.name, kind: member.kind };
        if (!(await deps.canUse(actor)) || !(await deps.canViewUsage?.(actor))) {
          enterprises.push({ ...source, status: 'unavailable' });
          continue;
        }
        const quota = (await budgets.isManaged(member.tenant_id))
          ? await budgets.userView(member.tenant_id, member.id)
          : null;
        // Only this account's enterprise-funded usage. Never expose the whole
        // enterprise ledger through a use-only device credential.
        const usage = (
          await deps.pool.query(
            `SELECT currency, SUM(total_tokens)::text AS tokens,
             CASE WHEN COUNT(cost_decimal)=COUNT(*) THEN SUM(cost_decimal)::text ELSE NULL END AS cost, COUNT(*)::text AS calls
           FROM usage_events WHERE account_id=$1 AND funding_kind='enterprise'
             AND funding_owner_id=$2 AND status='succeeded'
             AND created_at >= (date_trunc('month', now() AT TIME ZONE 'Asia/Shanghai') AT TIME ZONE 'Asia/Shanghai')
           GROUP BY currency ORDER BY currency`,
            [auth.proof.accountId, member.tenant_id]
          )
        ).rows;
        enterprises.push({
          ...source,
          status: quota ? 'available' : 'not_configured',
          ...(quota ? { quota } : {}),
          usage
        });
      }
      // A revoke while reading billing data must not return a stale privileged view.
      const current = await authenticate(request);
      return {
        enterprises: enterprises.filter((item) =>
          current.members.some(
            (member) => member.tenant_id === item.tenantId && member.kind === 'organization'
          )
        )
      };
    },
    catalog: async (request: FastifyRequest) => {
      const { auth, models, agents } = await catalog(request);
      const speechModels = [];
      for (const model of (await deps.speech?.models.list(auth.actor)) ?? []) {
        for (const member of auth.members) {
          const row = await deps.catalog.getModel(member.tenant_id, model.modelId);
          if (!row || !(await deps.canUse({ tenantId: member.tenant_id, userId: member.id })))
            continue;
          speechModels.push({
            id: row.id,
            name: model.name,
            i18n: model.i18n,
            modelId: row.modelId,
            upstreamModelId: row.upstreamModelId,
            providerId: row.providerId,
            providerName: model.source,
            source: { id: member.tenant_id, name: member.name, kind: member.kind }
          });
        }
      }

      return { accountId: auth.proof.accountId, models, agents, speechModels };
    },
    model: async (request: FastifyRequest) => {
      const body = modelInput.parse(request.body);
      const { auth, models } = await catalog(request);
      const model = models.find(
        (item) => item.id === body.resourceId && item.source.id === body.tenantId
      );
      if (!model)
        throw new ResourceError(403, 'resource_not_authorized', '此模型已不可用或未获授权。');
      const requestId = newEntityId();
      const response = await deps.modelCall({
        ...auth.actor,
        modelCatalogId: model.id,
        modelIdentifier: model.modelId,
        generate: {
          transcript: body.messages.map((message) => ({
            role: message.role,
            content: [{ type: 'text', text: message.text }]
          })),
          tools: [],
          stream: false,
          auditRequestId: requestId,
          beforeDispatch: async () => {
            const current = await authenticate(request);
            if (
              current.proof.deviceId !== auth.proof.deviceId ||
              current.proof.generation !== auth.proof.generation
            )
              throw new ResourceError(401, 'device_access_revoked', '设备授权已失效。');
            const member = current.members.find((item) => item.tenant_id === body.tenantId);
            if (!member || !(await deps.canUse({ tenantId: member.tenant_id, userId: member.id })))
              throw new ResourceError(403, 'resource_not_authorized', '此模型已不可用或未获授权。');
          }
        }
      });
      return {
        requestId,
        text: response.content ?? '',
        usage: response.usage,
        receipts: await receipt(auth.proof.accountId, requestId)
      };
    },
    conversation: async (request: FastifyRequest, reply: FastifyReply) => {
      const body = conversationInput.parse(request.body);
      const { auth, models } = await catalog(request);
      const model = models.find(
        (item) => item.id === body.resourceId && item.source.id === body.tenantId
      );
      if (!model)
        throw new ResourceError(403, 'resource_not_authorized', '此模型已不可用或未获授权。');
      const requestId = newEntityId();
      const guard = async () => {
        const current = await authenticate(request);
        if (
          current.proof.deviceId !== auth.proof.deviceId ||
          current.proof.generation !== auth.proof.generation
        )
          throw new ResourceError(401, 'device_access_revoked', '设备授权已失效。');
        const member = current.members.find((item) => item.tenant_id === body.tenantId);
        if (!member || !(await deps.canUse({ tenantId: member.tenant_id, userId: member.id })))
          throw new ResourceError(403, 'resource_not_authorized', '企业资源授权已停止。');
      };
      const controller = new AbortController();
      const disconnect = () => {
        if (!reply.raw.writableEnded) controller.abort();
      };
      reply.raw.once('close', disconnect);
      const streaming = request.headers.accept === DEVICE_MODEL_STREAM_TYPE;
      const startedAt = Date.now();
      let firstProgressMs: number | undefined;
      let lastProgressMs: number | undefined;
      const write = (frame: Record<string, unknown>) => {
        controller.signal.throwIfAborted();
        if (reply.raw.destroyed || reply.raw.writableLength > 1_048_576) {
          controller.abort();
          throw new Error('device_model_consumer_disconnected');
        }
        reply.raw.write(`${JSON.stringify(frame)}\n`);
      };
      if (streaming) {
        reply.hijack();
        reply.raw.writeHead(200, {
          'content-type': `${DEVICE_MODEL_STREAM_TYPE}; charset=utf-8`,
          'cache-control': 'no-store, no-transform',
          'x-accel-buffering': 'no'
        });
        reply.raw.flushHeaders();
      }
      try {
        let dispatched = false;
        const response = await deps.modelCall({
          ...auth.actor,
          modelCatalogId: model.id,
          modelIdentifier: model.modelId,
          generate: {
            transcript: body.transcript,
            tools: body.tools,
            instructions: body.instructions,
            ...(body.outputContinuationProtocol === 'durable-output-v1'
              ? { acceptTruncatedOutput: true }
              : {}),
            ...(body.responseFormat ? { responseFormat: body.responseFormat } : {}),
            stream: streaming,
            ...(streaming
              ? {
                  onDelta: (delta: ModelStreamDelta) => {
                    if (
                      delta.text ||
                      delta.reasoning ||
                      delta.toolCall?.arguments ||
                      delta.toolCall?.name ||
                      delta.toolCall?.id
                    ) {
                      lastProgressMs = Date.now() - startedAt;
                      firstProgressMs ??= lastProgressMs;
                    }
                    write({ type: 'delta', delta });
                  }
                }
              : {}),
            signal: controller.signal,
            auditRequestId: requestId,
            beforeDispatch: guard,
            ...(body.inferenceBudget
              ? {
                  callBudget: {
                    maxInputTokens: body.inferenceBudget.maxInputTokens,
                    maxOutputTokens: body.inferenceBudget.maxOutputTokens,
                    inputAccounting: body.inferenceBudget.inputAccounting,
                    ...(body.inferenceBudget.outputReservationTokens === undefined
                      ? {}
                      : {
                          outputReservationTokens: body.inferenceBudget.outputReservationTokens
                        })
                  },
                  beforeInferenceDispatch: async () => {
                    await guard();
                    if (dispatched)
                      throw Object.assign(new Error('connected_model_inference_budget_exhausted'), {
                        code: 'connected_model_inference_budget_exhausted'
                      });
                    dispatched = true;
                  }
                }
              : {})
          }
        });
        await guard();
        const result = {
          requestId,
          response: {
            content: response.content ?? null,
            ...(response.reasoning !== undefined ? { reasoning: response.reasoning } : {}),
            ...(response.termination ? { termination: response.termination } : {}),
            toolCalls: response.toolCalls ?? [],
            ...(response.usage ? { usage: response.usage } : {})
          },
          receipts: await receipt(auth.proof.accountId, requestId)
        };
        if (!streaming) return result;
        write({ type: 'result', data: result });
      } catch (error) {
        const code = deviceModelErrorCode(error);
        request.log.warn(
          {
            requestId,
            code,
            streaming,
            elapsedMs: Date.now() - startedAt,
            firstProgressMs,
            lastProgressMs
          },
          'Device model call failed'
        );
        if (!streaming) {
          if (error instanceof ResourceError) throw error;
          return reply.code(code === 'provider_timeout' ? 504 : 502).send({ error: { code } });
        }
        if (!controller.signal.aborted && !reply.raw.destroyed) write({ type: 'error', code });
      } finally {
        reply.raw.off('close', disconnect);
        if (streaming && !reply.raw.destroyed) reply.raw.end();
      }
      return reply;
    },
    agent: async (request: FastifyRequest) => {
      const body = agentInput.parse(request.body);
      const { auth, agents } = await catalog(request);
      if (!agents.some((item) => item.id === body.resourceId && item.source.id === body.tenantId))
        throw new ResourceError(403, 'resource_not_authorized', '此智能体已不可用或未获授权。');
      const member = auth.members.find((item) => item.tenant_id === body.tenantId)!;
      const actor = {
        tenantId: member.tenant_id,
        userId: member.id,
        accountAuthentication: auth.proof
      };
      const launched = await launchAgentRuntimeSession(
        deps.sessions,
        deps.lifecycle,
        actor,
        body.resourceId
      );
      if (!launched.ok) throw new ResourceError(launched.status, launched.code, launched.message);
      const context = z
        .object({ runtimeSessionId: reference, triggerId: reference })
        .parse(launched.view.context);
      const result = await deps.trigger.trigger(actor, {
        runtimeSessionId: context.runtimeSessionId,
        triggerId: context.triggerId,
        kind: 'manual',
        requestKey: newEntityId(),
        payload: { question: body.prompt }
      });
      if (!result.ok) throw new ResourceError(result.status, result.code, result.message);
      return { executionId: result.executionId };
    },
    cancel: async (request: FastifyRequest): Promise<unknown> => handlers.result(request, 'cancel'),
    approval: async (request: FastifyRequest): Promise<unknown> =>
      handlers.result(request, 'approval'),
    result: async (
      request: FastifyRequest,
      action: 'result' | 'cancel' | 'approval' = 'result'
    ) => {
      const decision =
        action === 'approval'
          ? z
              .strictObject({
                executionId: reference,
                callId: reference,
                requestDigest: reference,
                decision: z.enum(['approved', 'rejected'])
              })
              .parse(request.body)
          : null;
      const body = decision ?? z.strictObject({ executionId: reference }).parse(request.body);
      const auth = await authenticate(request);
      const row = (
        await deps.pool.query<{ native_run_id: string; tenant_id: string; created_by: string }>(
          'SELECT native_run_id,tenant_id,created_by FROM agent_executions WHERE id=$1',
          [body.executionId]
        )
      ).rows[0];
      if (
        !row ||
        !auth.members.some(
          (member) => member.id === row.created_by && member.tenant_id === row.tenant_id
        )
      )
        throw new ResourceError(404, 'execution_not_found', '未找到此任务。');
      const run = await deps.ledger.getRun(row.native_run_id);
      const proof = run?.input.principal?.accountAuthentication;
      if (
        !run ||
        proof?.kind !== 'device-resource' ||
        proof.deviceId !== auth.proof.deviceId ||
        proof.generation !== auth.proof.generation
      )
        throw new ResourceError(404, 'execution_not_found', '未找到此设备的任务。');
      if (!(await deps.canUse({ tenantId: row.tenant_id, userId: row.created_by })))
        throw new ResourceError(403, 'resource_not_authorized', '此任务的使用授权已失效。');
      if (decision) {
        if (run.status !== 'running' || run.barrier.active)
          throw new ResourceError(409, 'approval_changed', '任务状态已变化。');
        const bridged = (await deps.bridgedApprovals?.listApprovals(run.id))?.find(
          (item) => item.callId === decision.callId
        );
        const result =
          bridged && deps.bridgedApprovals
            ? await deps.bridgedApprovals.decideApproval({
                ...decision,
                runId: run.id,
                decidedBy: row.created_by,
                now: new Date()
              })
            : await deps.ledger.decideApproval({
                ...decision,
                runId: run.id,
                principal: run.input.principal!,
                now: new Date()
              });
        if (result.outcome === 'refused' || result.outcome === 'rejected')
          throw new ResourceError(409, 'approval_changed', '操作请求已变化，请刷新后重试。');
        deps.kickExecution?.();
        return { outcome: 'decided' };
      }
      if (action === 'cancel') {
        const result = await deps.runs.cancel(run.id, run.driverVersion);
        if (result.outcome === 'rejected')
          throw new ResourceError(409, 'execution_changed', '任务状态已变化，请刷新后重试。');
        await deps.cancelBridgedRun?.(run.id);
        return { executionId: body.executionId, status: result.run.status };
      }
      const receipts = (
        await deps.pool.query(
          `SELECT u.request_id AS "requestId",u.funding_kind AS "fundingKind",u.funding_owner_id AS "fundingOwnerId",
          u.billing_mode AS "billingMode",u.cost_decimal::text AS "costDecimal",u.currency,u.total_tokens AS "totalTokens"
         FROM usage_events u WHERE u.account_id=$1 AND EXISTS (
          SELECT 1 FROM agent_attempts a JOIN agent_calls c ON c.id=a.call_id
          WHERE c.run_id=$2 AND (u.request_id='attempt:'||a.id OR u.request_id LIKE 'attempt:'||a.id||':recovery:%'))`,
          [auth.proof.accountId, run.id]
        )
      ).rows;
      const approvals =
        run.status === 'running' && !run.barrier.active
          ? [
              ...(await deps.ledger.listCalls(run.id))
                .filter(
                  (call) =>
                    call.status === 'intended' &&
                    call.approval?.status === 'pending' &&
                    call.generation === run.leaseGeneration &&
                    call.approval.requestDigest === approvalDigest(run, call)
                )
                .map((call) => ({
                  callId: call.id,
                  name: call.capabilityId,
                  arguments: toolUserArguments(call.input),
                  requestDigest: call.approval!.requestDigest
                })),
              ...((await deps.bridgedApprovals?.listApprovals(run.id)) ?? [])
                .filter(
                  (item) => item.status === 'pending' && Date.parse(item.expiresAt) > Date.now()
                )
                .map((item) => ({
                  callId: item.callId,
                  name: item.toolName,
                  arguments: item.argumentsJson ? JSON.parse(item.argumentsJson) : {},
                  requestDigest: item.argumentsDigest
                }))
            ]
          : [];
      return {
        executionId: body.executionId,
        approvals,
        status: run.status,
        output: run.output,
        failure: run.failure,
        receipts
      };
    }
  };
  for (const action of [
    'catalog',
    'summary',
    'model',
    'conversation',
    'agent',
    'result',
    'cancel',
    'approval'
  ] as const)
    app.post(
      `/api/v1/device-resources/${action}`,
      { bodyLimit: action === 'conversation' ? 1_048_576 : 65_536 },
      async (request, reply) => {
        try {
          return action === 'conversation'
            ? await handlers.conversation(request, reply)
            : await handlers[action](request);
        } catch (error) {
          if (error instanceof z.ZodError)
            return reply
              .code(400)
              .send({ error: { code: 'invalid_resource_request', message: '资源请求格式无效。' } });
          if (error instanceof ResourceError)
            return reply
              .code(error.statusCode)
              .send({ error: { code: error.code, message: error.message } });
          throw error;
        }
      }
    );
  // Registered only after the host has installed its WebSocket router.
  return () => {
    if (!deps.speech) return;
    const resolveSpeechActor = async (request: FastifyRequest): Promise<AsrActor> => {
      const auth = await authenticate(request);
      const query = request.query as Record<string, unknown>;
      const member = auth.members.find((item) => item.tenant_id === query['tenantId']);
      if (
        !member ||
        typeof query['modelId'] !== 'string' ||
        !(await deps.catalog.getModel(member.tenant_id, query['modelId'])) ||
        !(await deps.canUse({ tenantId: member.tenant_id, userId: member.id }))
      )
        throw new ResourceError(403, 'model_not_authorized', '转写模型未授权。');
      return auth.actor;
    };
    registerAsrStreamRoute(app, {
      path: '/api/v1/device-resources/speech',
      requireModel: true,
      service: deps.speech.service,
      models: deps.speech.models,
      resolveActor: resolveSpeechActor,
      revalidate: async (request) => {
        await resolveSpeechActor(request);
      }
    });
  };
}
