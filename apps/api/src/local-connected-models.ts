import { z } from 'zod';
import {
  ModelAuthorityError,
  MODEL_EXECUTION_TIMEOUT_MS,
  type ModelStreamDelta,
  modelSemanticDigest,
  validateModelDispatch,
  type ModelAuthority,
  type ModelClient
} from '@keeco/agent-runtime';
import type {
  AccountConnection,
  OutboundCredentialPort,
  SqliteAccountConnections
} from '@keeco/identity';
import type {
  CatalogActor,
  ModelCatalogService,
  ModelCatalogStore,
  ModelView
} from '@keeco/model-gateway';

import { DEVICE_MODEL_STREAM_TYPE, readDeviceModelResponse } from './device-model-stream.js';

const resource = z.object({
  id: z.string(),
  name: z.string(),
  modelId: z.string(),
  upstreamModelId: z.string().optional(),
  providerName: z.string().nullable(),
  providerId: z.string().optional(),
  source: z.object({ id: z.string(), name: z.string(), kind: z.string() }),
  preferred: z.boolean().optional(),
  contextLength: z.number().nullable().optional(),
  modelTypes: z.array(z.string()).optional(),
  modelFeatures: z.array(z.string()).optional(),
  protocolCapabilities: z.unknown().optional()
});
type Resource = z.infer<typeof resource>;
type ConnectedModel = { connection: AccountConnection; resource: Resource; identifier: string };
type Principal = { tenantId: string; userId: string };
const prefix = 'connected/';
export const isConnectedModel = (identifier: string) => identifier.startsWith(prefix);
// This is an external resource locator, never a local entity ID. Device identity
// pins the authorization generation: reconnecting cannot revive an admitted run.
const identifierOf = (connection: AccountConnection, model: Resource) =>
  prefix +
  [connection.id, connection.deviceId!, model.source.id, model.id]
    .map(encodeURIComponent)
    .join('/');

/** Federation belongs to the trusted host. No remote provider keys, model rows,
 * memberships or accounts are copied into the personal database. */
export class LocalConnectedModels {
  constructor(
    private readonly deps: {
      links: Pick<SqliteAccountConnections, 'list' | 'finish'>;
      credentials: Pick<OutboundCredentialPort, 'outboundCredentialOf'>;
      actor(): Promise<(Principal & { accountId?: string }) | null>;
      fetchImpl?: typeof fetch;
    }
  ) {}

  private async owner(principal: Principal) {
    const actor = await this.deps.actor();
    if (
      !actor?.accountId ||
      actor.tenantId !== principal.tenantId ||
      actor.userId !== principal.userId
    )
      throw new ModelAuthorityError('model_not_authorized', '当前账号不能使用此连接。');
    return { ...actor, accountId: actor.accountId };
  }

  private async request(
    connection: AccountConnection,
    action: string,
    input: unknown,
    signal?: AbortSignal,
    stream?: { onDelta?: (delta: ModelStreamDelta) => void }
  ) {
    const current = (await this.deps.links.list(connection.localAccountId)).find(
      (item) =>
        item.id === connection.id &&
        item.deviceId === connection.deviceId &&
        item.state === 'connected'
    );
    if (!current) throw new ModelAuthorityError('model_not_authorized', 'device_access_revoked');
    const credential = await this.deps.credentials.outboundCredentialOf(current.targetScope);
    if (
      credential?.kind !== 'ok' ||
      new URL(credential.baseUrl).href !== new URL(current.baseUrl).href
    )
      throw new ModelAuthorityError('model_not_authorized', '企业设备授权已失效。');
    const idle = new AbortController();
    let idleTimer: ReturnType<typeof setTimeout> | undefined;
    const touch = () => {
      if (idleTimer) clearTimeout(idleTimer);
      idleTimer = setTimeout(
        () =>
          idle.abort(Object.assign(new Error('provider_timeout'), { code: 'provider_timeout' })),
        180_000
      );
      idleTimer.unref?.();
    };
    if (stream) touch();
    const active = AbortSignal.any([
      AbortSignal.timeout(
        stream ? MODEL_EXECUTION_TIMEOUT_MS : action === 'conversation' ? 180_000 : 15_000
      ),
      idle.signal,
      ...(signal ? [signal] : [])
    ]);
    try {
      const response = await (this.deps.fetchImpl ?? fetch)(
        `${current.baseUrl}/api/v1/device-resources/${action}`,
        {
          method: 'POST',
          redirect: 'error',
          signal: active,
          headers: {
            'content-type': 'application/json',
            ...(stream ? { accept: DEVICE_MODEL_STREAM_TYPE } : {}),
            authorization: `Bearer ${credential.deviceKey}`
          },
          body: JSON.stringify(input)
        }
      );
      if (response.status === 401) {
        await this.deps.links.finish(current);
        throw new ModelAuthorityError('model_not_authorized', 'device_access_revoked');
      }
      if (response.status === 413) throw new Error('connected_model_request_too_large');
      // Provider failures use a safe error envelope under 502/504. Read it
      // through the same bounded parser as streaming errors, without revoking
      // the person's still-valid device connection on an upstream 401.
      if (!response.ok && response.status !== 502 && response.status !== 504)
        throw new ModelAuthorityError(
          response.status === 403 ? 'model_not_authorized' : 'model_unavailable',
          response.status === 403 ? 'connected_model_not_authorized' : 'connected_model_unavailable'
        );
      return await readDeviceModelResponse(response, {
        signal: active,
        onProgress: touch,
        ...(stream?.onDelta ? { onDelta: stream.onDelta } : {}),
        assertCurrent: async () => {
          if (
            !(await this.deps.links.list(current.localAccountId)).some(
              (item) =>
                item.id === current.id &&
                item.deviceId === current.deviceId &&
                item.state === 'connected'
            )
          )
            throw new ModelAuthorityError('model_not_authorized', 'device_access_revoked');
        }
      });
    } finally {
      if (idleTimer) clearTimeout(idleTimer);
    }
  }

  async list(principal: Principal): Promise<ConnectedModel[]> {
    const actor = await this.owner(principal);
    const connections = (await this.deps.links.list(actor.accountId)).filter(
      (item) => item.state === 'connected'
    );
    const lists = await Promise.all(
      connections.map(async (connection) => {
        try {
          const catalog = z
            .object({ accountId: z.string(), models: z.array(resource) })
            .parse(await this.request(connection, 'catalog', {}));
          if (catalog.accountId !== connection.accountId) return [];
          return catalog.models.map((model) => ({
            connection,
            resource: model,
            identifier: identifierOf(connection, model)
          }));
        } catch {
          // An unavailable connection must not take the person's local models away.
          // Actual dispatch resolves the exact connection and fails closed below.
          return [];
        }
      })
    );
    return lists.flat();
  }

  private async resolve(principal: Principal, identifier: string) {
    const model = (await this.list(principal)).find((item) => item.identifier === identifier);
    if (!model)
      throw new ModelAuthorityError(
        'model_not_authorized',
        '所选企业模型不可用，请检查设备授权或选择其他模型。'
      );
    return model;
  }

  private semantics(model: ConnectedModel) {
    return {
      enterpriseProvided: model.resource.source.kind === 'organization',
      modelCatalogId: null,
      routeId: null,
      providerId: model.connection.id,
      routeProtocol: 'keeco.device-model',
      upstreamModelId: model.resource.upstreamModelId ?? model.resource.modelId,
      providerBaseUrl: model.connection.baseUrl,
      protocolCapabilities: model.resource.protocolCapabilities
    };
  }

  authority(local: ModelAuthority, store: ModelCatalogStore): ModelAuthority {
    return {
      defaultIdentifier: async (principal) => {
        const identifier = await local.defaultIdentifier(principal);
        if (identifier || (await store.getCatalogDefault(principal.tenantId))) return identifier;
        return (
          (await this.list(principal)).find((item) => item.resource.preferred)?.identifier ?? null
        );
      },
      resolveAuthorized: async (principal, identifier, catalogId) => {
        if (!isConnectedModel(identifier))
          return local.resolveAuthorized(principal, identifier, catalogId);
        if (catalogId != null)
          throw new ModelAuthorityError('model_not_authorized', '企业模型引用不匹配。');
        return this.semantics(await this.resolve(principal, identifier));
      }
    };
  }

  client(local: ModelClient): ModelClient {
    return {
      id: 'personal-and-connected-models',
      generate: async (request) => {
        const invocation = request.invocation;
        if (!invocation?.modelIdentifier || !isConnectedModel(invocation.modelIdentifier))
          return local.generate(request);
        if (invocation.principal.subjectKind !== 'user')
          throw new Error('connected_model_user_required');
        const principal = {
          tenantId: invocation.principal.tenantId,
          userId: invocation.principal.subjectId
        };
        const model = await this.resolve(principal, invocation.modelIdentifier);
        if (
          invocation.modelSemanticDigest !==
          modelSemanticDigest({ identifier: model.identifier, ...this.semantics(model) })
        )
          throw new ModelAuthorityError('model_not_authorized', '企业模型授权已变化，请重新发送。');
        await validateModelDispatch(request);
        // Text/tool context from THIS conversation only. Local attachment/provider
        // references cannot be resolved by the cloud and must never be silently dropped.
        const transcript = request.transcript.map((message) => {
          if (message.contentParts?.some((part) => part.type !== 'text'))
            throw new Error('connected_model_media_unsupported');
          return {
            role: message.role,
            content:
              message.contentParts
                ?.map((part) => (part.type === 'text' ? part.text : ''))
                .join('\n') ?? message.content,
            ...(message.toolCallId ? { toolCallId: message.toolCallId } : {}),
            ...(message.toolName ? { toolName: message.toolName } : {}),
            ...(message.toolCalls ? { toolCalls: message.toolCalls } : {})
          };
        });
        await request.beforeInferenceDispatch?.(request, request.signal);
        const result = z
          .object({
            response: z.object({
              content: z.string().nullable(),
              toolCalls: z.array(
                z.object({ id: z.string(), name: z.string(), arguments: z.string() })
              ),
              usage: z
                .object({
                  promptTokens: z.number(),
                  completionTokens: z.number(),
                  totalTokens: z.number()
                })
                .optional()
            })
          })
          .parse(
            await this.request(
              model.connection,
              'conversation',
              {
                tenantId: model.resource.source.id,
                resourceId: model.resource.id,
                transcript,
                tools: request.tools,
                instructions: request.instructions ?? [],
                ...(request.responseFormat ? { responseFormat: request.responseFormat } : {})
              },
              request.signal,
              request.stream
                ? { ...(request.onDelta ? { onDelta: request.onDelta } : {}) }
                : undefined
            )
          );
        // The native session driver persists the normal response and tool calls.
        // No parallel temporary result pane or alternative conversation store.
        return {
          content: result.response.content,
          toolCalls: result.response.toolCalls,
          ...(result.response.usage ? { usage: result.response.usage } : {})
        };
      }
    };
  }

  async views(principal: Principal): Promise<ModelView[]> {
    return (await this.list(principal)).map(({ connection, resource: model, identifier }) => ({
      enterpriseProvided: model.source.kind === 'organization',
      id: model.id,
      tenantId: model.source.id,
      providerId: model.providerId ?? connection.id,
      ownerUserId: null,
      modelId: identifier,
      legacyModelIds: [],
      upstreamModelId: model.modelId,
      upstreamModelName: null,
      baseModelName: null,
      displayName: model.name,
      modelVendor: null,
      providerName: model.providerName || model.source.name,
      modelTypes: model.modelTypes ?? ['text'],
      modelFeatures: [],
      // This transport currently carries text/tool turns; provider generation
      // controls are not advertised until their sealed protocol is supported.
      protocolCapabilities: {},
      webSearchEnabled: false,
      contextLength: model.contextLength ?? null,
      maxOutputTokens: null,
      modelSource: 'enterprise',
      pricing: null,
      status: 'enabled',
      createdAt: '',
      updatedAt: ''
    }));
  }

  async defaultView(actor: CatalogActor, service: ModelCatalogService, store: ModelCatalogStore) {
    const local = await service.defaultPreferenceView(actor);
    if (
      local.available ||
      (local.defaultModelId !== 'auto' && !isConnectedModel(local.defaultModelId))
    )
      return local;
    if (local.defaultModelId === 'auto' && (await store.getCatalogDefault(actor.tenantId)))
      return local;
    const models = await this.list({ tenantId: actor.tenantId, userId: actor.userId! });
    const chosen =
      local.defaultModelId === 'auto'
        ? models.find((item) => item.resource.preferred)
        : models.find((item) => item.identifier === local.defaultModelId);
    return {
      defaultModelId: local.defaultModelId,
      effectiveModelId: chosen?.identifier ?? null,
      displayName: chosen
        ? `${chosen.resource.name} · ${chosen.resource.source.name}`
        : local.displayName,
      available: Boolean(chosen)
    };
  }

  async saveDefault(actor: CatalogActor, identifier: string, store: ModelCatalogStore) {
    const model = await this.resolve(
      { tenantId: actor.tenantId, userId: actor.userId! },
      identifier
    );
    await store.savePreference({
      tenantId: actor.tenantId,
      userId: actor.userId!,
      modelScope: 'personal',
      defaultModelId: identifier,
      defaultModelName: model.resource.name
    });
  }
}
