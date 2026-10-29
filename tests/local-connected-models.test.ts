import { expect, it, vi } from 'vitest';
import { MemoryBudgetReservations, QuotaGuard, InMemoryRateWindow } from '@keeco/quota';
import { newEntityId } from '@keeco/ids';
import { modelSemanticDigest, type ModelClient, type ModelAuthority } from '@keeco/agent-runtime';
import { InMemoryModelCatalogStore } from '@keeco/model-gateway';
import { LocalConnectedModels } from '../apps/api/src/local-connected-models.js';
import type { AccountConnection } from '@keeco/identity';
import { connectedAuthoringModels } from '../apps/api/src/local-authoring-models.js';

function world(
  sourceKind: 'organization' | 'personal' = 'organization',
  budgetProtocol?: string,
  reasoningReplayProtocol?: string
) {
  const principal = { tenantId: 'personal-tenant', userId: 'local-user' };
  let connection: AccountConnection = {
    id: 'connection',
    localAccountId: 'local-account',
    accountId: 'remote-account',
    deviceId: 'device',
    baseUrl: 'https://enterprise.example',
    targetScope: 'scope',
    state: 'connected'
  };
  const calls: { action: string; body: Record<string, unknown> }[] = [];
  let revoked = false;
  let onConversation = () => {};
  let conversationResponse: (() => Response) | undefined;
  const fetchImpl: typeof fetch = vi.fn(async (url, options) => {
    const action = String(url).split('/').at(-1)!;
    const body = JSON.parse(String(options?.body));
    calls.push({ action, body });
    if (revoked) return new Response('{}', { status: 401 });
    if (action === 'catalog')
      return Response.json({
        accountId: 'remote-account',
        models: [
          {
            id: 'model',
            modelId: 'glm',
            name: 'Enterprise model',
            i18n: { defaultLocale: 'en', translations: { 'zh-CN': { name: '企业模型' } } },
            providerName: 'Provider',
            providerId: 'actual-provider',
            preferred: true,
            contextLength: 40,
            maxOutputTokens: 20,
            ...(budgetProtocol ? { inferenceBudgetProtocol: budgetProtocol } : {}),
            ...(reasoningReplayProtocol ? { reasoningReplayProtocol } : {}),
            source: { id: 'enterprise', name: 'Test enterprise', kind: sourceKind }
          }
        ]
      });
    onConversation();
    if (conversationResponse) return conversationResponse();
    return Response.json({
      response: {
        content: 'blue',
        toolCalls: [],
        usage: { promptTokens: 10, completionTokens: 1, totalTokens: 11 }
      }
    });
  });
  const service = new LocalConnectedModels({
    actor: async () => ({ ...principal, accountId: 'local-account' }),
    links: {
      list: async () => [connection],
      finish: async () => {
        connection = { ...connection, state: 'revoked' };
      }
    },
    credentials: {
      outboundCredentialOf: async () => ({
        kind: 'ok',
        targetScope: 'scope',
        deviceKey: 'private-device-key',
        generation: 1,
        expiresAt: null,
        baseUrl: connection.baseUrl + '/',
        targetTenantId: 'enterprise',
        learnedAt: 0,
        updatedAt: 0
      })
    },
    fetchImpl
  });
  const local: ModelClient = {
    id: 'local',
    generate: vi.fn(async () => ({ content: 'local', toolCalls: [] }))
  };
  const localAuthority: ModelAuthority = {
    defaultIdentifier: async () => null,
    resolveAuthorized: vi.fn()
  };
  return {
    principal,
    service,
    calls,
    local,
    localAuthority,
    fetchImpl,
    respond: (response: () => Response) => {
      conversationResponse = response;
    },
    revoke: () => {
      revoked = true;
    },
    reconnect: () => {
      connection = { ...connection, deviceId: 'new-device' };
    },
    suspendDuringCall: () => {
      onConversation = () => {
        connection = { ...connection, state: 'revocation_pending' };
      };
    }
  };
}
async function requestOf(w: ReturnType<typeof world>) {
  const identifier = (await w.service.list(w.principal))[0]!.identifier;
  const authority = w.service.authority(w.localAuthority, new InMemoryModelCatalogStore());
  const model = await authority.resolveAuthorized(w.principal, identifier);
  return {
    transcript: [
      { role: 'user' as const, content: 'My word is blue' },
      { role: 'assistant' as const, content: 'Noted' },
      { role: 'user' as const, content: 'Repeat my word' }
    ],
    tools: [],
    invocation: {
      tool: null,
      runId: 'run',
      callId: 'call',
      attemptId: 'attempt',
      generation: 1,
      bindingDigest: 'binding',
      principal: {
        tenantId: w.principal.tenantId,
        workspaceId: 'local',
        subjectId: w.principal.userId,
        subjectKind: 'user' as const,
        source: 'trusted-local' as const
      },
      modelIdentifier: identifier,
      modelCatalogId: null,
      modelSemanticDigest: modelSemanticDigest({ identifier, ...model }),
      agentReleaseId: null
    }
  };
}

it('uses the same live connected-resource authority for background title completion', async () => {
  const w = world();
  const identifier = (await w.service.list(w.principal))[0]!.identifier;
  const input = {
    instruction: 'Name this conversation',
    prompt: '季度复盘',
    signal: new AbortController().signal
  };
  expect(await w.service.completeText(w.principal, identifier, input)).toBe('blue');
  expect(w.calls.find((call) => call.action === 'conversation')?.body).toMatchObject({
    tenantId: 'enterprise',
    resourceId: 'model',
    tools: [],
    instructions: [input.instruction],
    transcript: [{ role: 'user', content: input.prompt }]
  });
  expect(w.local.generate).not.toHaveBeenCalled();
  const count = w.calls.filter((call) => call.action === 'conversation').length;
  w.revoke();
  await expect(w.service.completeText(w.principal, identifier, input)).rejects.toThrow();
  expect(w.calls.filter((call) => call.action === 'conversation')).toHaveLength(count);
});
it('revalidates meeting access immediately before dispatch and respects cancellation', async () => {
  const w = world();
  const identifier = (await w.service.list(w.principal))[0]!.identifier;
  const abort = new AbortController();
  const input = { instruction: '', prompt: '会议整理', signal: abort.signal };
  const denied = vi.fn(async () => {
    throw new Error('meeting access revoked');
  });
  await expect(
    w.service.completeText(w.principal, identifier, {
      ...input,
      beforeDispatch: denied
    })
  ).rejects.toThrow('meeting access revoked');
  expect(denied).toHaveBeenCalledOnce();
  expect(w.calls.filter((call) => call.action === 'conversation')).toHaveLength(0);
  await expect(
    w.service.completeText(w.principal, identifier, {
      ...input,
      beforeDispatch: async () => {
        abort.abort();
      }
    })
  ).rejects.toThrow();
  expect(w.calls.filter((call) => call.action === 'conversation')).toHaveLength(0);
});
it.each(['organization', 'personal'] as const)(
  'uses the actual %s resource source for model and provider marks',
  async (kind) => {
    const w = world(kind);
    expect((await w.service.views(w.principal))[0]).toMatchObject({
      enterpriseProvided: kind === 'organization',
      modelOrigin: kind === 'organization' ? 'cloud-enterprise' : 'cloud-personal',
      modelAccessSource: kind === 'organization' ? 'enterprise' : 'account-authorized',
      providerId: 'actual-provider',
      name: 'Enterprise model',
      i18n: { defaultLocale: 'en', translations: { 'zh-CN': { name: '企业模型' } } },
      providerName: 'Provider'
    });
    const identifier = (await w.service.list(w.principal))[0]!.identifier;
    expect(
      await w.service
        .authority(w.localAuthority, new InMemoryModelCatalogStore())
        .resolveAuthorized(w.principal, identifier)
    ).toMatchObject({
      enterpriseProvided: kind === 'organization',
      modelOrigin: kind === 'organization' ? 'cloud-enterprise' : 'cloud-personal'
    });
  }
);
it('uses normal multi-turn messages, validates context before dispatch, and never sends local identity or credentials in the body', async () => {
  const w = world();
  const request = await requestOf(w);
  const guard = vi.fn(async () => {});
  expect(
    await w.service.client(w.local).generate({ ...request, beforeDispatch: guard })
  ).toMatchObject({ content: 'blue', usage: { totalTokens: 11 } });
  expect(guard).toHaveBeenCalledOnce();
  expect(w.calls.find((call) => call.action === 'conversation')!.body).toEqual({
    tenantId: 'enterprise',
    resourceId: 'model',
    transcript: request.transcript,
    tools: [],
    instructions: []
  });
  expect(w.local.generate).not.toHaveBeenCalled();
});
it('preserves local execution and rejects another local principal', async () => {
  const w = world();
  expect((await w.service.client(w.local).generate({ transcript: [], tools: [] })).content).toBe(
    'local'
  );
  await expect(w.service.list({ ...w.principal, userId: 'other' })).rejects.toThrow();
});

it.each([undefined, 'assistant-reasoning-v1'])(
  'negotiates assistant reasoning replay with the peer (%s)',
  async (protocol) => {
    const w = world('organization', undefined, protocol);
    const base = await requestOf(w);
    const reasoning = 'Exact provider continuity\n  😀';
    const transcript = base.transcript.map((message) =>
      message.role === 'assistant' ? { ...message, reasoning } : message
    );
    w.respond(() =>
      Response.json({
        response: { content: 'visible', reasoning: 'next private block', toolCalls: [] }
      })
    );
    const response = await w.service.client(w.local).generate({ ...base, transcript });
    expect(response).toMatchObject({ content: 'visible', reasoning: 'next private block' });
    const sent = (
      w.calls.find((call) => call.action === 'conversation')!.body.transcript as Record<
        string,
        unknown
      >[]
    )[1]!;
    expect(sent.content).toBe('Noted');
    if (protocol) expect(sent.reasoning).toBe(reasoning);
    else expect(sent).not.toHaveProperty('reasoning'); // Explicit old-peer compatibility.
    expect(transcript[1]).toHaveProperty('reasoning', reasoning);
  }
);
it.each(['remote', 'reconnect', 'in-flight', 'context'] as const)(
  'refuses %s revocation/drift without fallback',
  async (kind) => {
    const w = world();
    const request = await requestOf(w);
    if (kind === 'remote') w.revoke();
    if (kind === 'reconnect') w.reconnect();
    if (kind === 'in-flight') w.suspendDuringCall();
    await expect(
      w.service.client(w.local).generate({
        ...request,
        ...(kind === 'context'
          ? {
              beforeDispatch: async () => {
                throw Error('context revoked');
              }
            }
          : {})
      })
    ).rejects.toThrow();
    expect(w.calls.filter((call) => call.action === 'conversation')).toHaveLength(
      kind === 'in-flight' ? 1 : 0
    );
    expect(w.local.generate).not.toHaveBeenCalled();
  }
);
it('never replaces an explicitly saved or configured local default with an enterprise model', async () => {
  const w = world();
  const store = new InMemoryModelCatalogStore();
  const authority = w.service.authority(w.localAuthority, store);
  expect(await authority.defaultIdentifier(w.principal)).toContain('connected/');
  await store.setCatalogDefault(
    w.principal.tenantId,
    'unavailable-local-model',
    w.principal.userId
  );
  expect(await authority.defaultIdentifier(w.principal)).toBeNull();
  const explicit = w.service.authority(
    { ...w.localAuthority, defaultIdentifier: async () => 'saved-local-model' },
    store
  );
  expect(await explicit.defaultIdentifier(w.principal)).toBe('saved-local-model');
});

it('negotiates streaming without changing conversation input and delivers previews before the final response', async () => {
  const w = world();
  const request = await requestOf(w);
  let body!: ReadableStreamDefaultController<Uint8Array>;
  const encoder = new TextEncoder();
  w.respond(
    () =>
      new Response(
        new ReadableStream({
          start(controller) {
            body = controller;
          }
        }),
        {
          headers: { 'content-type': 'application/x-ndjson' }
        }
      )
  );
  const delta = vi.fn();
  const running = w.service.client(w.local).generate({ ...request, stream: true, onDelta: delta });
  await vi.waitFor(() => expect(body).toBeDefined());
  body.enqueue(
    encoder.encode(JSON.stringify({ type: 'delta', delta: { reasoning: '正在分析资料' } }) + '\n')
  );
  await vi.waitFor(() => expect(delta).toHaveBeenCalledWith({ reasoning: '正在分析资料' }));
  body.enqueue(
    encoder.encode(
      JSON.stringify({
        type: 'result',
        data: { response: { content: '分析结果', toolCalls: [] } }
      }) + '\n'
    )
  );
  body.close();
  expect((await running).content).toBe('分析结果');
  const last = vi.mocked(w.fetchImpl).mock.calls.at(-1)!;
  expect(last[1]?.headers).toMatchObject({ accept: 'application/x-ndjson' });
  expect(w.calls.at(-1)!.body).not.toHaveProperty('stream');
});

it.each([false, true])(
  'preserves provider authentication failures without revoking the device (stream=%s)',
  async (stream) => {
    const w = world();
    const request = await requestOf(w);
    w.respond(() =>
      stream
        ? new Response(
            JSON.stringify({ type: 'error', code: 'provider_authentication_failed' }) + '\n',
            {
              headers: { 'content-type': 'application/x-ndjson' }
            }
          )
        : Response.json({ error: { code: 'provider_authentication_failed' } }, { status: 502 })
    );
    await expect(w.service.client(w.local).generate({ ...request, stream })).rejects.toMatchObject({
      code: 'provider_authentication_failed',
      message: 'provider_authentication_failed'
    });
    expect(await w.service.list(w.principal)).toHaveLength(1);
    expect(w.local.generate).not.toHaveBeenCalled();
  }
);

it('keeps an actively progressing stream alive beyond the old absolute three-minute limit', async () => {
  vi.useFakeTimers();
  try {
    const w = world();
    const request = await requestOf(w);
    let body!: ReadableStreamDefaultController<Uint8Array>;
    w.respond(
      () =>
        new Response(
          new ReadableStream({
            start(controller) {
              body = controller;
            }
          }),
          {
            headers: { 'content-type': 'application/x-ndjson' }
          }
        )
    );
    const delta = vi.fn();
    const running = w.service
      .client(w.local)
      .generate({ ...request, stream: true, onDelta: delta });
    await vi.advanceTimersByTimeAsync(0);
    expect(body).toBeDefined();
    await vi.advanceTimersByTimeAsync(170_000);
    body.enqueue(
      new TextEncoder().encode(
        JSON.stringify({ type: 'delta', delta: { reasoning: '正在分析' } }) + '\n'
      )
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(delta).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(170_000);
    body.enqueue(
      new TextEncoder().encode(
        JSON.stringify({
          type: 'result',
          data: { response: { content: '已完成', toolCalls: [] } }
        }) + '\n'
      )
    );
    body.close();
    expect((await running).content).toBe('已完成');
  } finally {
    vi.useRealTimers();
  }
});

it('reserves and settles connected Goal calls against the local lifetime budget', async () => {
  const w = world('organization', 'single-inference-v1');
  const request = await requestOf(w);
  const reservations = new MemoryBudgetReservations();
  const exhausted = vi.fn(async () => {});
  const goalId = newEntityId();
  const client = w.service.client(w.local, {
    quotaGuard: new QuotaGuard({ reservations, forTenant: () => new InMemoryRateWindow() }),
    usageMeter: null,
    traceSink: null,
    goalBudget: async () => ({ tenantId: w.principal.tenantId, goalId, maxTokens: 75, exhausted })
  });
  await client.generate(request);
  await client.generate(request);
  await expect(client.generate(request)).rejects.toMatchObject({
    code: 'goal_token_budget_exhausted'
  });
  const wires = w.calls.filter((call) => call.action === 'conversation');
  expect(wires).toHaveLength(2);
  expect(wires[0]!.body.inferenceBudget).toEqual({
    protocol: 'single-inference-v1',
    maxInputTokens: 40,
    maxOutputTokens: 20,
    inputAccounting: 'capacity-reservation'
  });
  expect(exhausted).toHaveBeenCalledOnce();
  expect(w.local.generate).not.toHaveBeenCalled();
  expect(await reservations.pending()).toEqual([]);
});

it.each([undefined, 'unsupported-v2'])(
  'refuses limited Goals on an unnegotiated connection (%s)',
  async (protocol) => {
    const w = world('organization', protocol);
    const request = await requestOf(w);
    const reservations = new MemoryBudgetReservations();
    const client = w.service.client(w.local, {
      quotaGuard: new QuotaGuard({ reservations, forTenant: () => new InMemoryRateWindow() }),
      usageMeter: null,
      traceSink: null,
      goalBudget: async () => ({
        tenantId: w.principal.tenantId,
        goalId: newEntityId(),
        maxTokens: 100
      })
    });
    await expect(client.generate(request)).rejects.toMatchObject({
      code: 'goal_token_budget_unverifiable'
    });
    expect(w.calls.filter((call) => call.action === 'conversation')).toHaveLength(0);
    expect(await reservations.pending()).toEqual([]);
  }
);

it('retains the connected-call reservation when the response is missing', async () => {
  const w = world('organization', 'single-inference-v1');
  const request = await requestOf(w);
  const reservations = new MemoryBudgetReservations();
  const goalId = newEntityId();
  const client = w.service.client(w.local, {
    quotaGuard: new QuotaGuard({ reservations, forTenant: () => new InMemoryRateWindow() }),
    usageMeter: null,
    traceSink: null,
    goalBudget: async () => ({ tenantId: w.principal.tenantId, goalId, maxTokens: 100 })
  });
  w.respond(() =>
    Response.json({ error: { code: 'provider_service_unavailable' } }, { status: 502 })
  );
  await expect(client.generate(request)).rejects.toThrow();
  await expect(client.generate(request)).rejects.toMatchObject({
    code: 'goal_token_budget_exhausted'
  });
  expect(w.calls.filter((call) => call.action === 'conversation')).toHaveLength(1);
  expect((await reservations.pending()).map((item) => item.amount)).toEqual([60]);
});

it('does not treat a local context count as a remote provider token bound', async () => {
  const w = world('organization', 'single-inference-v1');
  const request = await requestOf(w);
  const reservations = new MemoryBudgetReservations();
  const goalId = newEntityId();
  const client = w.service.client(w.local, {
    quotaGuard: new QuotaGuard({ reservations, forTenant: () => new InMemoryRateWindow() }),
    usageMeter: null,
    traceSink: null,
    goalBudget: async () => ({ tenantId: w.principal.tenantId, goalId, maxTokens: 59 })
  });
  const contextBudget = { count: { precision: 'exact', upperBound: 1 } } as unknown as NonNullable<
    import('@keeco/agent-runtime').ModelGenerateRequest['contextBudget']
  >;
  await expect(client.generate({ ...request, contextBudget })).rejects.toMatchObject({
    code: 'goal_token_budget_exhausted'
  });
  expect(w.calls.filter((call) => call.action === 'conversation')).toHaveLength(0);
  expect(await reservations.pending()).toEqual([]);
});

it('charges Skill test inference to its retained Goal origin without bypassing the shared limit', async () => {
  const w = world('organization', 'single-inference-v1');
  const request = await requestOf(w);
  const reservations = new MemoryBudgetReservations();
  const goalId = newEntityId();
  const adapter = connectedAuthoringModels(w.service, {
    quotaGuard: new QuotaGuard({ reservations, forTenant: () => new InMemoryRateWindow() }),
    usageMeter: null,
    traceSink: null,
    goalBudget: async () => ({ tenantId: w.principal.tenantId, goalId, maxTokens: 75 })
  });
  const local = vi.fn(async () => ({ modelFingerprint: 'local' }));
  const call = adapter.wrap(local);
  const input = {
    ...w.principal,
    modelOrigin: request.invocation,
    modelIdentifier: request.invocation.modelIdentifier,
    expectedModelFingerprint: request.invocation.modelSemanticDigest,
    generate: { transcript: request.transcript, tools: [], stream: false }
  };
  expect((await call(input)).content).toBe('blue');
  await call(input);
  await expect(call(input)).rejects.toMatchObject({ code: 'goal_token_budget_exhausted' });
  expect(w.calls.filter((row) => row.action === 'conversation')).toHaveLength(2);
  expect(local).not.toHaveBeenCalled();
  expect(await reservations.pending()).toEqual([]);
});

it('refuses missing or foreign Skill origins, changed fingerprints and mutated inference limits before dispatch', async () => {
  const w = world('organization', 'single-inference-v1');
  const request = await requestOf(w);
  const call = connectedAuthoringModels(w.service, undefined).wrap(async () => ({
    modelFingerprint: 'local'
  }));
  const input = {
    ...w.principal,
    modelIdentifier: request.invocation.modelIdentifier,
    expectedModelFingerprint: request.invocation.modelSemanticDigest,
    generate: { transcript: request.transcript, tools: [], stream: false }
  };
  await expect(call(input)).rejects.toThrow('creator_model_origin_required');
  await expect(
    call({
      ...input,
      modelOrigin: {
        ...request.invocation,
        principal: {
          ...request.invocation.principal,
          subjectId: 'someone-else'
        }
      }
    })
  ).rejects.toThrow('creator_model_origin_required');
  await expect(
    call({ ...input, modelOrigin: request.invocation, expectedModelFingerprint: 'changed' })
  ).rejects.toThrow('creator_model_changed');
  await expect(
    call({
      ...input,
      modelOrigin: request.invocation,
      generate: {
        ...input.generate,
        callBudget: {
          maxInputTokens: 40,
          maxOutputTokens: 20,
          inputAccounting: 'capacity-reservation'
        },
        beforeDispatch: async (current) => {
          delete current.callBudget;
        }
      }
    })
  ).rejects.toThrow('creator_model_budget_changed');
  expect(w.calls.filter((row) => row.action === 'conversation')).toHaveLength(0);
  const actor = { ...w.principal, sessionId: 'session' };
  const adapter = connectedAuthoringModels(w.service, undefined);
  w.calls.splice(0);
  const listed = await adapter.models.list(actor);
  expect(w.calls.filter((row) => row.action === 'catalog')).toHaveLength(1);
  expect(listed[0]!.revisionDigest).toBe(
    (await adapter.models.capture(actor, listed[0]!.id)).revisionDigest
  );
});
