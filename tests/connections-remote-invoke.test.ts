import { describe, expect, it, vi } from 'vitest';
import {
  createHttpRemoteConnectionIndex,
  createHttpRemoteInvokeChannel,
  EnterpriseOriginCache,
  remoteCallAuthority,
  type RemoteCloudTarget
} from '@keeco/connections';

const okTarget: RemoteCloudTarget = {
  linkId: 'link-1',
  origin: 'https://cloud.example/',
  credential: { kind: 'ok', deviceKey: 'device-key-1' }
};

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' }
  });
}

const decision = {
  effect: 'allow',
  decisionId: 'decision-1',
  policyVersion: '1',
  expiresAt: null,
  obligations: []
};
const connectionView = {
  connectionId: 'conn-1',
  providerId: 'github',
  appId: null,
  externalAccountId: null,
  authMethod: 'oauth-pkce',
  grantedScopes: [],
  enabledOperations: [],
  status: 'active',
  credentialRevision: 1,
  expiresAt: null
};

describe('device-side remote invoke channel (§7.5)', () => {
  it('refuses to call the cloud without a pairing or credential — never sends a keyless request', async () => {
    const fetchImpl = vi.fn();
    const unpaired: RemoteCloudTarget = { linkId: null, origin: null, credential: null };
    const noCredential: RemoteCloudTarget = {
      linkId: 'link-1',
      origin: 'https://cloud.example',
      credential: null
    };
    const unavailable: RemoteCloudTarget = {
      linkId: 'link-1',
      origin: 'https://cloud.example',
      credential: { kind: 'unavailable', reason: '已撤销' }
    };
    const channel = createHttpRemoteInvokeChannel({
      targetFor: async () => unpaired,
      fetchImpl: fetchImpl as unknown as typeof fetch
    });
    await expect(channel.invoke(invokeInput())).rejects.toMatchObject({
      code: 'connection_required'
    });
    const noKey = createHttpRemoteInvokeChannel({
      targetFor: async () => noCredential,
      fetchImpl: fetchImpl as unknown as typeof fetch
    });
    await expect(noKey.invoke(invokeInput())).rejects.toMatchObject({
      code: 'authorization_offline'
    });
    const offline = createHttpRemoteInvokeChannel({
      targetFor: async () => unavailable,
      fetchImpl: fetchImpl as unknown as typeof fetch
    });
    await expect(offline.invoke(invokeInput())).rejects.toMatchObject({
      code: 'authorization_offline'
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('calls the cloud with the device credential and returns the decision verbatim', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      jsonResponse({
        outcome: 'succeeded',
        output: { items: [] },
        connection: connectionView,
        decision
      })
    );
    const channel = createHttpRemoteInvokeChannel({
      targetFor: async () => okTarget,
      fetchImpl: fetchImpl as unknown as typeof fetch
    });
    const result = await channel.invoke({ ...invokeInput(), operationVersion: '1.2.0' });
    expect(result.connection.connectionId).toBe('conn-1');
    expect(result.decision.decisionId).toBe('decision-1');
    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://cloud.example/api/v1/connections/remote/invoke');
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer device-key-1');
    expect(JSON.parse(String(init.body))).toEqual({
      connectorId: 'github-repos',
      connectionId: 'conn-1',
      operationId: 'repos.list',
      operationVersion: '1.2.0',
      input: { perPage: 10 }
    });
  });

  it.each([
    ['connection_required', 'connection_required'],
    ['connection_scope', 'connection_required'],
    ['unauthenticated', 'connection_forbidden'],
    ['connection_forbidden', 'connection_forbidden'],
    ['authorization_refused', 'authorization_offline'],
    ['authorization_offline', 'authorization_offline'],
    ['connector_operation_updated', 'connector_operation_updated'],
    ['connector_invocation_failed', 'connector_invocation_failed']
  ])('maps cloud error %s to the honest local code %s', async (cloudCode, localCode) => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      jsonResponse({ error: { code: cloudCode, message: '云端消息' } }, 403)
    );
    const channel = createHttpRemoteInvokeChannel({
      targetFor: async () => okTarget,
      fetchImpl: fetchImpl as unknown as typeof fetch
    });
    await expect(channel.invoke(invokeInput())).rejects.toMatchObject({ code: localCode });
  });

  it('reports network failure as offline and rejects incomplete success payloads', async () => {
    const unreachable = createHttpRemoteInvokeChannel({
      targetFor: async () => okTarget,
      fetchImpl: vi.fn(async () => {
        throw new Error('ENETUNREACH');
      }) as unknown as typeof fetch
    });
    await expect(unreachable.invoke(invokeInput())).rejects.toMatchObject({
      code: 'authorization_offline'
    });

    const incomplete = createHttpRemoteInvokeChannel({
      targetFor: async () => okTarget,
      fetchImpl: vi.fn(async () =>
        jsonResponse({ outcome: 'succeeded', output: {} })
      ) as unknown as typeof fetch
    });
    await expect(incomplete.invoke(invokeInput())).rejects.toMatchObject({
      code: 'connector_invocation_failed'
    });
  });

  it('aborts with the caller signal so session cancellation reaches the cloud call', async () => {
    const fetchImpl = vi.fn(
      (_url: string, init: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          if (init.signal?.aborted) {
            reject(new DOMException('Aborted', 'AbortError'));
            return;
          }
          init.signal?.addEventListener('abort', () =>
            reject(new DOMException('Aborted', 'AbortError'))
          );
        })
    );
    const channel = createHttpRemoteInvokeChannel({
      targetFor: async () => okTarget,
      fetchImpl: fetchImpl as unknown as typeof fetch
    });
    const controller = new AbortController();
    const pending = channel.invoke(invokeInput({ signal: controller.signal }));
    controller.abort();
    await expect(pending).rejects.toMatchObject({ code: 'connector_invocation_failed' });
  });
});

describe('remote connection visibility index (§7.5.1)', () => {
  it('is best-effort: failures or missing credentials yield an empty catalog without inventing rows', async () => {
    const failing = createHttpRemoteConnectionIndex({
      linkIdsFor: async () => ['link-1'],
      targetFor: async () => okTarget,
      fetchImpl: vi.fn(async () => {
        throw new Error('offline');
      }) as unknown as typeof fetch
    });
    expect(await failing.listVisible('tenant-1', 'user-1', 'github')).toEqual([]);

    const noKey = createHttpRemoteConnectionIndex({
      linkIdsFor: async () => ['link-1'],
      targetFor: async () => ({
        linkId: 'link-1',
        origin: 'https://cloud.example',
        credential: null
      }),
      fetchImpl: vi.fn() as unknown as typeof fetch
    });
    expect(await noKey.listVisible('tenant-1', 'user-1', 'github')).toEqual([]);
  });

  it('returns only references (no credentials) for entries the cloud actually returned', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      jsonResponse({
        connections: [
          { connectionId: 'conn-1', providerId: 'github', label: '企业 GitHub' },
          { connectionId: 'conn-2', providerId: 'github' },
          { providerId: 'broken-row' },
          null
        ]
      })
    );
    const index = createHttpRemoteConnectionIndex({
      linkIdsFor: async () => ['link-1'],
      targetFor: async () => okTarget,
      fetchImpl: fetchImpl as unknown as typeof fetch
    });
    const entries = await index.listVisible('tenant-1', 'user-1', 'github');
    expect(entries).toEqual([
      { linkId: 'link-1', connectionId: 'conn-1', providerId: 'github', label: '企业 GitHub' },
      { linkId: 'link-1', connectionId: 'conn-2', providerId: 'github', label: 'github' }
    ]);
    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://cloud.example/api/v1/connections/remote?providerId=github');
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer device-key-1');
  });
});

describe('enterprise origin cache (§7.5.4)', () => {
  it('keeps entries per tenant, bounded, and clears wholesale on disconnect', () => {
    const cache = new EnterpriseOriginCache(3);
    cache.store('tenant-1', 'a', 1);
    cache.store('tenant-1', 'b', 2);
    cache.store('tenant-2', 'a', 'other-tenant');
    expect(cache.lookup<number>('tenant-1', 'a')?.output).toBe(1);
    expect(cache.lookup<string>('tenant-2', 'a')?.output).toBe('other-tenant');

    // 容量边界：插入第 4 个键淘汰最旧的一个，缓存有界。
    cache.store('tenant-1', 'c', 3);
    cache.store('tenant-1', 'd', 4);
    expect(cache.lookup('tenant-1', 'a')).toBeNull();
    expect(cache.lookup<number>('tenant-1', 'd')?.output).toBe(4);
    expect(cache.lookup('tenant-2', 'a')).not.toBeNull();

    cache.clear('tenant-1');
    expect(cache.lookup('tenant-1', 'd')).toBeNull();
    expect(cache.lookup('tenant-2', 'a')).not.toBeNull();
    cache.clearAll();
    expect(cache.lookup('tenant-2', 'a')).toBeNull();
  });
});

describe('remote call authority (§7.5.3)', () => {
  it('records remote calls as cloud-referenced, not as local runs', () => {
    const first = remoteCallAuthority();
    const second = remoteCallAuthority();
    expect(first.runId).toBe('remote');
    expect(second.runId).toBe('remote');
    expect(first.callId).not.toBe(second.callId);
  });
});

function invokeInput(overrides: { signal?: AbortSignal } = {}) {
  return {
    scope: { tenantId: 'tenant-1', userId: 'user-1' },
    linkId: 'link-1',
    providerId: 'github',
    connectorId: 'github-repos',
    connectionId: 'conn-1',
    operationId: 'repos.list',
    input: { perPage: 10 },
    ...overrides
  };
}

it('refuses a replacement link even when its cloud origin is unchanged', async () => {
  const fetchImpl = vi.fn(async () =>
    jsonResponse({ outcome: 'succeeded', connection: connectionView, decision })
  );
  const channel = createHttpRemoteInvokeChannel({
    targetFor: async () => ({ ...okTarget, linkId: 'replacement-link' }),
    fetchImpl
  });
  await expect(channel.invoke(invokeInput())).rejects.toMatchObject({
    code: 'connection_forbidden'
  });
  expect(fetchImpl).not.toHaveBeenCalled();
});

it.each(['connection', 'decision'] as const)(
  'refuses a successful HTTP response with an invalid %s',
  async (field) => {
    const channel = createHttpRemoteInvokeChannel({
      targetFor: async () => okTarget,
      fetchImpl: vi.fn(async () =>
        jsonResponse({
          outcome: 'succeeded',
          connection:
            field === 'connection' ? { ...connectionView, connectionId: 'other' } : connectionView,
          decision:
            field === 'decision'
              ? { effect: 'deny', decisionId: 'deny', reason: 'revoked' }
              : decision
        })
      )
    });
    await expect(channel.invoke(invokeInput())).rejects.toMatchObject({
      code: 'connector_invocation_failed'
    });
  }
);

it('does not follow redirects with the device credential', async () => {
  const fetchImpl = vi.fn<typeof fetch>(
    async () => new Response(null, { status: 307, headers: { location: 'https://other.example' } })
  );
  const channel = createHttpRemoteInvokeChannel({ targetFor: async () => okTarget, fetchImpl });
  await expect(channel.invoke(invokeInput())).rejects.toMatchObject({
    code: 'authorization_offline'
  });
  expect(fetchImpl.mock.calls[0]?.[1]).toMatchObject({ redirect: 'manual' });
});

it('rechecks the fixed link immediately before sending and publishes no effect after revocation', async () => {
  let lookups = 0;
  const fetchImpl = vi.fn(async () =>
    jsonResponse({ outcome: 'succeeded', connection: connectionView, decision })
  );
  const mark = vi.fn();
  const channel = createHttpRemoteInvokeChannel({
    targetFor: async () =>
      ++lookups === 1 ? okTarget : { linkId: null, origin: null, credential: null },
    fetchImpl
  });
  await expect(channel.invoke({ ...invokeInput(), markEffectStarted: mark })).rejects.toMatchObject(
    { code: 'connection_required' }
  );
  expect(mark).not.toHaveBeenCalled();
  expect(fetchImpl).not.toHaveBeenCalled();
});

it('rechecks allow expiry after the final asynchronous link lookup', async () => {
  vi.useFakeTimers();
  try {
    let reads = 0;
    const expiresAt = new Date(Date.now() + 60000).toISOString();
    const channel = createHttpRemoteInvokeChannel({
      targetFor: async () => {
        if (++reads === 3) vi.setSystemTime(Date.now() + 120000);
        return okTarget;
      },
      fetchImpl: vi.fn(async () =>
        jsonResponse({
          outcome: 'succeeded',
          connection: connectionView,
          decision: { ...decision, expiresAt }
        })
      )
    });
    await expect(channel.invoke(invokeInput())).rejects.toMatchObject({
      code: 'authorization_refused'
    });
  } finally {
    vi.useRealTimers();
  }
});
