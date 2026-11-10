import { afterEach, expect, it, vi } from 'vitest';
import { Context } from '@keeco/cordis';
import { EgressService, type ProviderDefinition } from '@keeco/connections';
import type { OperationManifest } from '@keeco/contracts';

// Protocol/authority tests: the host transport is controlled; no model or third-party call.
const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
  vi.unstubAllGlobals();
});
const operation: OperationManifest = {
  id: 'post',
  title: 'Send',
  version: '2.0.0',
  effect: 'external-unknown',
  requiredScopes: ['http.request'],
  dataClasses: ['external-write'],
  resourceType: 'http.service',
  inputSchema: {},
  timeoutMs: 1000
};
function fixture(
  options: {
    prepare?: (request: Request) => Promise<{ send(request: Request): Promise<Response> }>;
    credential?: () => Promise<unknown>;
    audit?: (outcome: string) => void;
  } = {}
) {
  const context = new Context();
  cleanup.push(() => context.fiber.dispose());
  const sent: Request[] = [];
  const events: string[] = [];
  const rawFetch = vi.fn(async () => {
    throw new Error('Host transport must own this request');
  });
  vi.stubGlobal('fetch', rawFetch);
  const provider = {
    id: 'http-request',
    title: 'HTTP',
    appTypes: [],
    clientTypes: [],
    authMethods: ['secret-input'],
    applicationRequired: false,
    scopes: {},
    endpoints: { origins: [] },
    redirectPolicy: 'manual',
    hooks: {
      connectionOrigins(credential: unknown) {
        return [(credential as { audience: string }).audience];
      }
    },
    transport: {
      prepare:
        options.prepare ??
        (async (request: Request) => {
          expect(request.headers.has('authorization')).toBe(false);
          events.push('prepare');
          return {
            send: async (authorized: Request) => {
              events.push('send');
              sent.push(authorized);
              return new Response('{}');
            }
          };
        })
    }
  } as ProviderDefinition;
  const egress = new EgressService(context, {
    auditRequired: true,
    auditSink: (event) => {
      events.push(event.outcome);
      options.audit?.(event.outcome);
    }
  });
  const bound = egress.bind({
    tenantId: 'isolated',
    connectionId: 'isolated-connection',
    provider,
    operation,
    call: { runId: 'isolated-run', callId: 'isolated-call' },
    obligations: [],
    credential: {
      read:
        options.credential ??
        (async () => {
          events.push('credential');
          return { audience: 'https://service.example', token: 'private-token' };
        })
    },
    markEffectStarted: () => {
      events.push('effect');
    }
  });
  return { bound, sent, events, rawFetch, egress };
}

it('checks the connection origin and prepares transport before final authorization, injection and sending', async () => {
  const f = fixture();
  const response = await f.bound('https://service.example/path', { method: 'POST', body: '{}' });
  expect(response.status).toBe(200);
  expect(f.events).toEqual([
    'credential',
    'prepare',
    'prepared',
    'credential',
    'effect',
    'send',
    'response'
  ]);
  expect(f.sent[0]!.headers.get('authorization')).toBe('Bearer private-token');
  expect(f.rawFetch).not.toHaveBeenCalled();
  expect(JSON.stringify(f.egress.auditLog())).not.toContain('private-token');
});

it('refuses an origin outside the connection before transport preparation or effect marking', async () => {
  const prepare = vi.fn();
  const f = fixture({ prepare });
  await expect(f.bound('https://other.example/path', { method: 'POST' })).rejects.toMatchObject({
    code: 'egress_origin_refused'
  });
  expect(prepare).not.toHaveBeenCalled();
  expect(f.events).not.toContain('effect');
  expect(f.egress.auditLog()).toEqual([
    expect.objectContaining({ outcome: 'refused', reason: 'origin_not_declared' })
  ]);
});

it('revalidates revocation after asynchronous transport preparation and never sends the old token', async () => {
  let revoked = false;
  const failure = new Error('connection_revoked');
  const send = vi.fn();
  const f = fixture({
    credential: async () => {
      if (revoked) throw failure;
      return { audience: 'https://service.example', token: 'old-token' };
    },
    prepare: async () => {
      revoked = true;
      return { send };
    }
  });
  await expect(f.bound('https://service.example', { method: 'POST' })).rejects.toBe(failure);
  expect(send).not.toHaveBeenCalled();
  expect(f.events).not.toContain('effect');
});

it('refuses an audience changed while preparing instead of injecting the new token into the old target', async () => {
  let audience = 'https://service.example';
  const send = vi.fn();
  const f = fixture({
    credential: async () => ({ audience, token: 'new-token' }),
    prepare: async () => {
      audience = 'https://other.example';
      return { send };
    }
  });
  await expect(f.bound('https://service.example', { method: 'POST' })).rejects.toMatchObject({
    code: 'egress_origin_refused'
  });
  expect(send).not.toHaveBeenCalled();
  expect(f.events).not.toContain('effect');
  expect(f.egress.auditLog().map((event) => event.outcome)).toEqual(['prepared', 'refused']);
});

it('aborts pending preparation promptly and a late preparation result cannot send', async () => {
  let release!: (value: { send(request: Request): Promise<Response> }) => void;
  const send = vi.fn();
  const prepare = vi.fn(
    () =>
      new Promise<{ send(request: Request): Promise<Response> }>((resolve) => {
        release = resolve;
      })
  );
  const f = fixture({ prepare });
  const pending = f.bound('https://service.example', { method: 'POST' });
  const outcome = pending.catch((error: unknown) => error);
  await vi.waitFor(() => expect(prepare).toHaveBeenCalledOnce(), { timeout: 200 });
  f.bound.close!();
  await expect(outcome).resolves.toMatchObject({ code: 'egress_request_failed' });
  release({ send });
  await f.bound.settle!();
  expect(send).not.toHaveBeenCalled();
  expect(f.events).not.toContain('effect');
});

it('returns manual redirects without sending another request', async () => {
  const send = vi.fn(
    async () => new Response(null, { status: 307, headers: { location: '/next' } })
  );
  const f = fixture({ prepare: async () => ({ send }) });
  expect((await f.bound('https://service.example', { method: 'POST' })).status).toBe(307);
  expect(send).toHaveBeenCalledOnce();
  expect(f.rawFetch).not.toHaveBeenCalled();
});
