import { expect, it } from 'vitest';
import { Context } from '@keeco/cordis';
import {
  ConnectionInvokeError,
  ConnectorInvokeError,
  EgressError,
  EgressService,
  type AuthorizedFetch
} from '@keeco/connections';
import { feishuProviderDefinition } from '../packages/plugins/src/modules/connectors/feishu/provider.js';
import {
  readFeishuTenant,
  readFeishuGrantedScopes,
  readFeishuPublishedApplication
} from '../packages/plugins/src/modules/connectors/feishu/app-facts.js';

const clientId = 'cli_selected';
const tenantScope = 'tenant:tenant:readonly';
const manageScope = 'application:application:self_manage';
const origin = 'https://open.feishu.cn';
const appUrl = origin + '/open-apis/application/v6/applications/me?lang=zh_cn';
const versionUrl =
  origin + '/open-apis/application/v6/applications/me/app_versions/oav_online?lang=zh_cn';
const tenant = () =>
  Response.json({
    code: 0,
    data: {
      tenant: {
        tenant_key: 'external-tenant',
        name: 'Actual tenant',
        display_id: 'F100',
        avatar: { private: 'omitted' },
        domain: 'not-selected'
      }
    }
  });
const app = (overrides = {}) =>
  Response.json({
    code: 0,
    data: {
      app: {
        app_id: clientId,
        status: 0,
        scene_type: 0,
        online_version_id: 'oav_online',
        unaudit_version_id: 'oav_pending',
        creator_id: 'not-selected',
        ...overrides
      }
    }
  });
const version = (overrides = {}) =>
  Response.json({
    code: 0,
    data: {
      app_version: {
        app_id: clientId,
        version_id: 'oav_online',
        version: '1.2.3',
        status: 1,
        publish_time: '1793500000',
        scopes: [
          { scope: 'task:task:read', token_types: ['user', 'tenant'], description: 'omitted' }
        ],
        events: ['not-selected'],
        ...overrides
      }
    }
  });
function fixture(
  respond: (request: Request) => Response | Promise<Response>,
  grantedScopes: string[] = [tenantScope, manageScope]
) {
  const controller = new AbortController();
  const requests: Request[] = [];
  const fetch: AuthorizedFetch = Object.assign(
    async (url: string | URL | Request, init?: RequestInit) => {
      const request = new Request(url, init);
      requests.push(request);
      return respond(request);
    },
    { boundOrigins: [origin] }
  );
  return {
    input: { fetch, clientId, grantedScopes, signal: controller.signal },
    controller,
    requests
  };
}

it('reads only selected tenant facts with the injected credential capability', async () => {
  const f = fixture(tenant);
  const result = await readFeishuTenant(f.input);
  expect(result).toEqual({
    clientId,
    tenantKey: 'external-tenant',
    name: 'Actual tenant',
    displayId: 'F100'
  });
  expect(f.requests[0]!.url).toBe(origin + '/open-apis/tenant/v2/tenant/query');
  expect(f.requests[0]!.method).toBe('GET');
  expect(f.requests[0]!.headers.has('authorization')).toBe(false);
});

it('keeps platform scope observations separate from the exact token grants', async () => {
  const f = fixture(
    () =>
      Response.json({
        code: 0,
        data: {
          scopes: [
            { scope_name: 'task:task:read', grant_status: 1 },
            { scope_name: 'approval:approval:readonly', grant_status: 1 },
            { scope_name: 'calendar:calendar:read', grant_status: 2 }
          ]
        }
      }),
    ['task:task:read']
  );
  expect(await readFeishuGrantedScopes(f.input)).toEqual({
    clientId,
    tokenGrantedScopes: ['task:task:read'],
    scopeStatuses: [
      { scopeName: 'task:task:read', grantStatus: 1 },
      { scopeName: 'approval:approval:readonly', grantStatus: 1 },
      { scopeName: 'calendar:calendar:read', grantStatus: 2 }
    ]
  });
  expect(f.requests[0]!.url).toBe(origin + '/open-apis/application/v6/scopes');
  const empty = fixture(() => Response.json({ code: 0, data: { scopes: [] } }), []);
  expect(await readFeishuGrantedScopes(empty.input)).toMatchObject({
    tokenGrantedScopes: [],
    scopeStatuses: []
  });
});

it('keeps the same named platform scope separate for user and application identities', async () => {
  const f = fixture(
    () =>
      Response.json({
        code: 0,
        data: {
          scopes: [
            { scope_name: 'calendar:calendar:read', scope_type: 'user', grant_status: 1 },
            { scope_name: 'calendar:calendar:read', scope_type: 'tenant', grant_status: 2 }
          ]
        }
      }),
    []
  );
  expect(await readFeishuGrantedScopes(f.input)).toEqual({
    clientId,
    tokenGrantedScopes: [],
    scopeStatuses: [
      { scopeName: 'calendar:calendar:read', scopeType: 'user', grantStatus: 1 },
      { scopeName: 'calendar:calendar:read', scopeType: 'tenant', grantStatus: 2 }
    ]
  });
  const duplicate = fixture(
    () =>
      Response.json({
        code: 0,
        data: {
          scopes: [
            { scope_name: 'calendar:calendar:read', scope_type: 'user', grant_status: 1 },
            { scope_name: 'calendar:calendar:read', scope_type: 'user', grant_status: 2 }
          ]
        }
      }),
    []
  );
  await expect(readFeishuGrantedScopes(duplicate.input)).rejects.toMatchObject({
    code: 'feishu_app_facts_invalid'
  });
});

it('checks additional scopes before any request and never falls back to user-info', async () => {
  const f = fixture(() => {
    throw new Error('unexpected');
  }, []);
  await expect(readFeishuTenant(f.input)).rejects.toMatchObject({
    code: 'feishu_app_facts_scope_required'
  });
  await expect(readFeishuPublishedApplication(f.input)).rejects.toMatchObject({
    code: 'feishu_app_facts_scope_required'
  });
  expect(f.requests).toEqual([]);
});

it('reads the matched online version while retaining the actual disabled application status', async () => {
  const f = fixture((request) => (request.url === appUrl ? app() : version()));
  expect(await readFeishuPublishedApplication(f.input)).toEqual({
    clientId,
    status: 0,
    sceneType: 0,
    publishedVersion: {
      versionId: 'oav_online',
      version: '1.2.3',
      status: 1,
      publishTime: '1793500000',
      scopes: [{ scope: 'task:task:read', tokenTypes: ['user', 'tenant'] }]
    }
  });
  expect(f.requests.map((request) => request.url)).toEqual([appUrl, versionUrl]);
});

it('does not treat an unaudited version as published when online_version_id is empty', async () => {
  const f = fixture(() => app({ online_version_id: '' }));
  expect(await readFeishuPublishedApplication(f.input)).toEqual({
    clientId,
    status: 0,
    sceneType: 0,
    publishedVersion: null
  });
  expect(f.requests).toHaveLength(1);
});

it.each([
  { app_id: 'cli_other' },
  { online_version_id: '../other?lang=en_us' },
  { status: 7 },
  { scene_type: 9 },
  { online_version_id: undefined }
])(
  'rejects mismatched or malformed application metadata before fetching any version: %j',
  async (overrides) => {
    const f = fixture(() => app(overrides));
    await expect(readFeishuPublishedApplication(f.input)).rejects.toMatchObject({
      code: 'feishu_app_facts_invalid'
    });
    expect(f.requests).toHaveLength(1);
  }
);

it.each([
  { app_id: 'cli_other' },
  { version_id: 'oav_pending' },
  { status: 3 },
  { scopes: undefined },
  { publish_time: 'not-a-time' }
])('rejects an online-version response without exact matching facts: %j', async (overrides) => {
  const f = fixture((request) => (request.url === appUrl ? app() : version(overrides)));
  await expect(readFeishuPublishedApplication(f.input)).rejects.toMatchObject({
    code: 'feishu_app_facts_invalid'
  });
  expect(f.requests).toHaveLength(2);
});

it.each([
  [{ scope_name: 'scope', grant_status: 3 }],
  [
    { scope_name: 'scope', grant_status: 1 },
    { scope_name: 'scope', grant_status: 2 }
  ],
  undefined
])(
  'rejects ambiguous or missing scope facts without using requested scopes: %j',
  async (scopes) => {
    const f = fixture(() => Response.json({ code: 0, data: { scopes } }));
    await expect(readFeishuGrantedScopes(f.input)).rejects.toMatchObject({
      code: 'feishu_app_facts_invalid'
    });
  }
);

it('snapshots client and token scopes before the first await', async () => {
  let release!: (response: Response) => void;
  const pending = new Promise<Response>((resolve) => {
    release = resolve;
  });
  const f = fixture(() => pending, ['task:task:read']);
  const work = readFeishuGrantedScopes(f.input);
  f.input.clientId = 'cli_other';
  f.input.grantedScopes.push('other:scope');
  release(Response.json({ code: 0, data: { scopes: [] } }));
  expect(await work).toEqual({
    clientId,
    tokenGrantedScopes: ['task:task:read'],
    scopeStatuses: []
  });
});

it('checks cancellation before requesting and cancels a late response without reading another version', async () => {
  let release!: (response: Response) => void;
  const pending = new Promise<Response>((resolve) => {
    release = resolve;
  });
  const f = fixture(() => pending);
  const work = readFeishuPublishedApplication(f.input);
  f.controller.abort();
  let cancelled = false;
  release(
    new Response(
      new ReadableStream({
        cancel() {
          cancelled = true;
        }
      })
    )
  );
  await expect(work).rejects.toMatchObject({ name: 'AbortError' });
  expect(cancelled).toBe(true);
  expect(f.requests).toHaveLength(1);
  await expect(readFeishuTenant(f.input)).rejects.toMatchObject({ name: 'AbortError' });
  expect(f.requests).toHaveLength(1);
});

it('cancels a stalled response body promptly', async () => {
  let entered!: () => void;
  const reading = new Promise<void>((resolve) => {
    entered = resolve;
  });
  let cancelled = false;
  const f = fixture(
    () =>
      new Response(
        new ReadableStream({
          pull() {
            entered();
          },
          cancel() {
            cancelled = true;
          }
        })
      )
  );
  const work = readFeishuTenant(f.input);
  await reading;
  f.controller.abort();
  await expect(work).rejects.toMatchObject({ name: 'AbortError' });
  expect(cancelled).toBe(true);
});

it('uses one response-byte budget across both published-application requests', async () => {
  const pad = 'x'.repeat(1100 * 1024);
  const f = fixture((request) =>
    request.url === appUrl ? app({ padding: pad }) : version({ padding: pad })
  );
  await expect(readFeishuPublishedApplication(f.input)).rejects.toMatchObject({
    code: 'feishu_app_facts_invalid'
  });
  expect(f.requests).toHaveLength(2);
});

it('redacts malformed and remote failures without retrying', async () => {
  for (const respond of [
    () => new Response('PRIVATE_SECRET', { status: 403 }),
    () => Response.json({ code: 999, msg: 'PRIVATE_SECRET' }),
    () => new Response('PRIVATE_SECRET'),
    () => {
      throw new Error('PRIVATE_SECRET');
    }
  ]) {
    const f = fixture(respond);
    const error = await readFeishuTenant(f.input).catch((error: unknown) => error);
    expect(error).toBeInstanceOf(Error);
    expect(String(error)).not.toContain('PRIVATE_SECRET');
    expect(f.requests).toHaveLength(1);
  }
});

it.each(['success', 'revoked', 'audit-abort'] as const)(
  'uses actual gateway credentials and preserves audit priority: %s',
  async (mode) => {
    const ctx = new Context();
    const controller = new AbortController();
    const trace: string[] = [];
    const gateway = new EgressService(ctx, {
      auditRequired: true,
      auditSink(entry) {
        if (mode === 'audit-abort' && entry.outcome === 'response') {
          controller.abort();
          throw new Error('PRIVATE_AUDIT');
        }
      }
    }).bind({
      tenantId: 'isolated-tenant',
      connectionId: 'isolated-reference',
      activity: 'authentication',
      call: { runId: 'isolated-run', callId: 'isolated-call' },
      provider: {
        ...feishuProviderDefinition(),
        transport: {
          async prepare() {
            trace.push('prepare');
            return {
              async send(request) {
                trace.push('send');
                expect(request.headers.get('authorization')).toBe('Bearer isolated-token');
                return tenant();
              }
            };
          }
        }
      },
      operation: {
        id: 'inspect-app',
        title: 'Inspect app',
        version: '1',
        effect: 'none',
        dataClasses: [],
        requiredScopes: [],
        resourceType: 'feishu.app',
        inputSchema: {},
        timeoutMs: 1000
      },
      obligations: [],
      refresh: false,
      credential: {
        read: async () => {
          trace.push('authorize');
          if (mode === 'revoked') throw new Error('PRIVATE_REVOKED');
          return { token: 'isolated-token' };
        }
      },
      markEffectStarted() {
        throw new Error('read must not mark effect');
      }
    });
    try {
      const work = readFeishuTenant({
        fetch: gateway,
        clientId,
        grantedScopes: [tenantScope],
        signal: controller.signal
      });
      if (mode === 'success') {
        await expect(work).resolves.toMatchObject({ tenantKey: 'external-tenant' });
        expect(trace).toEqual(['prepare', 'authorize', 'send']);
      } else if (mode === 'audit-abort') {
        await expect(work).rejects.toMatchObject({ code: 'egress_audit_failed' });
        await expect(gateway.settle!()).rejects.toMatchObject({ code: 'egress_audit_failed' });
      } else {
        await expect(work).rejects.toThrow();
        expect(trace).not.toContain('send');
      }
    } finally {
      gateway.close!();
      await ctx.fiber.dispose();
    }
  }
);

it.each([
  {
    error: () => new ConnectionInvokeError('connection_reauth', 'PRIVATE_CREDENTIAL', 401),
    code: 'connection_reauth',
    abort: false
  },
  {
    error: () => new EgressError('egress_origin_refused', 'PRIVATE_CREDENTIAL'),
    code: 'egress_origin_refused',
    abort: false
  },
  {
    error: () => new EgressError('egress_audit_failed', 'PRIVATE_CREDENTIAL'),
    code: 'egress_audit_failed',
    abort: true
  },
  {
    error: () => new ConnectorInvokeError('upstream_private', 'PRIVATE_CREDENTIAL'),
    code: 'feishu_app_facts_unavailable',
    abort: false
  }
])('sanitizes real gateway credential errors while preserving $code', async (scenario) => {
  const ctx = new Context();
  const controller = new AbortController();
  let sends = 0;
  const gateway = new EgressService(ctx).bind({
    tenantId: 'isolated-tenant',
    connectionId: 'isolated-reference',
    activity: 'authentication',
    call: { runId: 'isolated-run', callId: 'isolated-call' },
    provider: {
      ...feishuProviderDefinition(),
      transport: {
        async prepare() {
          return {
            async send() {
              sends++;
              return tenant();
            }
          };
        }
      }
    },
    operation: {
      id: 'inspect-app',
      title: 'Inspect app',
      version: '1',
      effect: 'none',
      dataClasses: [],
      requiredScopes: [],
      resourceType: 'feishu.app',
      inputSchema: {},
      timeoutMs: 1000
    },
    obligations: [],
    refresh: false,
    onFailure: () => {
      if (scenario.abort) controller.abort();
    },
    credential: {
      read: async () => {
        throw scenario.error();
      }
    }
  });
  try {
    const error = await readFeishuTenant({
      fetch: gateway,
      clientId,
      grantedScopes: [tenantScope],
      signal: controller.signal
    }).catch((failure: unknown) => failure);
    expect(error).toMatchObject({ code: scenario.code });
    expect(String(error)).not.toContain('PRIVATE_');
    expect(JSON.stringify(error)).not.toContain('PRIVATE_');
    expect(sends).toBe(0);
    if (scenario.code === 'egress_audit_failed')
      await expect(gateway.settle!()).rejects.toMatchObject({ code: scenario.code });
    else await gateway.settle!();
  } finally {
    gateway.close!();
    await ctx.fiber.dispose();
  }
});
