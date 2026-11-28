import { expect, it, vi } from 'vitest';
import { StandardPluginError, type StandardPluginService } from '@keeco/plugin-platform';
import { createMemoryServerHost, type MemoryServerHost } from '../host/server.js';
import { linkeeMemOffer } from '../host/offer.js';
import { MemoryStartError } from '../public.js';

const owner = { ownerId: 'owner', tenantId: 'tenant', userId: 'user' };
const actor = { tenantId: owner.tenantId, subjectKind: 'user' as const, subjectId: owner.userId };

/** A host whose engine and listener start at once; each piece can be replaced for one case. */
function memoryHost(overrides: Partial<MemoryServerHost> = {}) {
  const state = { enabled: false, listening: false, revision: 1 };
  const view = async (key: string) => ({
    key,
    revision: state.revision,
    enabled: state.enabled,
    active: state.enabled,
    available: true,
    phase: 'idle' as const,
    commandKey: null,
    status: state.enabled ? ('enabled' as const) : ('disabled' as const)
  });
  const change: MemoryServerHost['controls']['change'] = vi.fn(async (key, _expected, next) => {
    state.enabled = next;
    state.revision += 1;
    return view(key);
  });
  const restoreFailed = vi.fn();
  const host = createMemoryServerHost({
    currentOwner: async () => owner,
    coordinate: (_key, run) => run(),
    target: {
      restore: vi.fn(),
      select: vi.fn(),
      resolve: vi.fn(),
      clientStatus: vi.fn(),
      selected: () => undefined,
      clientOnly: () => false,
      setServing: vi.fn()
    },
    controls: { view, change },
    listener: {
      status: () => ({ listening: state.listening, failed: false }),
      start: async () => {
        state.listening = true;
      },
      releaseMemoryListener: async () => {
        state.listening = false;
      },
      restoreMemoryGrants: vi.fn()
    },
    hosted: {
      start: vi.fn(),
      origin: () => undefined,
      status: async () => undefined,
      stop: vi.fn()
    },
    scan: vi.fn(),
    existingClient: vi.fn(),
    availableComponents: vi.fn(),
    connect: vi.fn(),
    engineAvailable: () => state.enabled,
    restoreFailed,
    ...overrides
  });
  return { host, state, change, restoreFailed };
}
type Hosted = NonNullable<MemoryServerHost['hosted']>;
const hostedThat = (start: Hosted['start']): Hosted => ({
  start,
  origin: () => undefined,
  status: async () => undefined,
  stop: vi.fn()
});

it.each([false, true])(
  'preserves the prior memory state when the hosted process fails (already enabled: %s)',
  async (alreadyEnabled) => {
    let revision = 1;
    let enabled = alreadyEnabled;
    let listening = alreadyEnabled;
    const target = {
      installation: 'client',
      tenant: owner.tenantId,
      subject: owner.userId,
      url: 'http://127.0.0.1:8123/mcp',
      requires_auth: 1,
      client_installation: 'peer',
      serve_local: Number(alreadyEnabled)
    };
    const view = async (key: string) => ({
      key,
      revision,
      enabled,
      active: enabled,
      available: true,
      phase: 'idle' as const,
      commandKey: null,
      status: enabled ? ('enabled' as const) : ('disabled' as const)
    });
    const change: MemoryServerHost['controls']['change'] = vi.fn(
      async (key, expected, next, _command, _owner, authorize) => {
        expect(expected).toBe(revision);
        expect(await authorize?.()).toBe(true);
        enabled = next;
        revision += 1;
        return view(key);
      }
    );
    const restoreFailed = vi.fn();
    const host = createMemoryServerHost({
      currentOwner: async () => owner,
      coordinate: (_key, run) => run(),
      target: {
        restore: vi.fn(),
        select: vi.fn(),
        resolve: vi.fn(),
        clientStatus: vi.fn(),
        selected: () => target,
        clientOnly: () => !target.serve_local,
        setServing: async (_actor, serving) => {
          target.serve_local = Number(serving);
        }
      },
      controls: { view, change },
      listener: {
        status: () => ({ listening, failed: false }),
        start: async () => {
          listening = true;
        },
        releaseMemoryListener: async () => {
          listening = false;
        },
        restoreMemoryGrants: vi.fn()
      },
      hosted: {
        start: async () => {
          throw new Error('hosted_engine_start_failed');
        },
        origin: () => undefined,
        status: async () => undefined,
        stop: vi.fn()
      },
      scan: vi.fn(),
      existingClient: vi.fn(),
      availableComponents: vi.fn(),
      connect: vi.fn(),
      engineAvailable: () => enabled,
      restoreFailed
    });

    await expect(host.start(actor, 'client', undefined, 'server')).rejects.toThrow(
      'hosted_engine_start_failed'
    );
    expect(enabled).toBe(alreadyEnabled);
    expect(listening).toBe(alreadyEnabled);
    expect(target.serve_local).toBe(Number(alreadyEnabled));
    expect(change).toHaveBeenCalledTimes(alreadyEnabled ? 0 : 2);
    expect(restoreFailed).not.toHaveBeenCalled();
  }
);

it('reports where a start is while it runs and keeps the cause where it stopped', async () => {
  let stop!: (error: unknown) => void;
  const { host, state, change, restoreFailed } = memoryHost({
    hosted: hostedThat(async (_actor, _owner, onStage) => {
      onStage('environment');
      await new Promise<void>((_resolve, reject) => {
        stop = reject;
      });
    })
  });
  const start = host.start(actor, 'core', undefined, 'server');
  await vi.waitFor(() => expect(stop).toBeTypeOf('function'));
  expect(state).toMatchObject({ enabled: true, listening: true });
  expect(await host.status(actor)).toMatchObject({
    state: 'starting',
    activity: { stage: 'environment' }
  });
  stop(
    new MemoryStartError(
      'process_failed',
      'launch',
      "ModuleNotFoundError: No module named 'linkeemem'"
    )
  );
  await expect(start).rejects.toThrow('process_failed');
  // The prior state is back, and the status says why the start stopped.
  expect(state).toMatchObject({ enabled: false, listening: false });
  expect(await host.status(actor)).toMatchObject({
    state: 'stopped',
    reason: 'engine',
    activity: {
      stage: 'launch',
      failure: {
        code: 'process_failed',
        stage: 'launch',
        detail: "ModuleNotFoundError: No module named 'linkeemem'"
      }
    }
  });
  expect(change).toHaveBeenCalledTimes(2);
  expect(restoreFailed).not.toHaveBeenCalled();
});

it('keeps the stage and its own code for a cause from outside the start chain', async () => {
  const { host } = memoryHost({
    hosted: hostedThat(async () => {
      throw new StandardPluginError('release_failed', 'cleanup_unconfirmed');
    })
  });
  await expect(host.start(actor, 'core', undefined, 'server')).rejects.toThrow(
    'cleanup_unconfirmed'
  );
  // The hosted engine opens with its environment, so an unplaced cause is read as its own.
  expect(await host.status(actor)).toMatchObject({
    activity: {
      stage: 'environment',
      failure: {
        code: 'engine_failed',
        stage: 'environment',
        detail: 'release_failed cleanup_unconfirmed'
      }
    }
  });
});

it('reports a rollback that did not converge with its cause and the step', async () => {
  const stuck = new Error('listener busy');
  const { host, restoreFailed } = memoryHost({
    listener: {
      status: () => ({ listening: false, failed: false }),
      start: async () => undefined,
      releaseMemoryListener: vi.fn(async () => {
        throw stuck;
      }),
      restoreMemoryGrants: vi.fn()
    },
    hosted: hostedThat(async () => {
      throw new MemoryStartError('host_unavailable', 'environment');
    })
  });
  await expect(host.start(actor, 'core', undefined, 'server')).rejects.toThrow('host_unavailable');
  expect(restoreFailed).toHaveBeenCalledExactlyOnceWith(stuck, 'rollback');
});

it('keeps the cause of a resume the host attempted on its own', async () => {
  const { host, state, restoreFailed } = memoryHost({
    hosted: hostedThat(async () => {
      throw new MemoryStartError('host_unavailable', 'environment');
    })
  });
  // The previous run left the engine enabled, so the host resumes the service at boot.
  state.enabled = true;
  await host.restore({
    listInstallations: async () => [
      {
        revision: { digest: linkeeMemOffer.agentPlugin.digest },
        installation: {
          scopeKind: 'user',
          scopeId: owner.userId,
          observedState: 'active'
        }
      }
    ]
  } as unknown as StandardPluginService);
  expect(await host.status(actor)).toMatchObject({ state: 'starting' });
  await host.resumeHosted();
  expect(await host.status(actor)).toMatchObject({
    state: 'failed',
    reason: 'engine',
    activity: { stage: 'environment', failure: { code: 'host_unavailable', stage: 'environment' } }
  });
  expect(restoreFailed).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ code: 'host_unavailable' }),
    'resume'
  );
});

it('reports the address clients are given, and the origin of the engine behind it separately', async () => {
  const { host, state } = memoryHost({
    listener: {
      status: () => ({ listening: true, failed: false, origin: 'http://127.0.0.1:62616' }),
      start: vi.fn(),
      releaseMemoryListener: vi.fn(),
      restoreMemoryGrants: vi.fn()
    },
    hosted: {
      start: vi.fn(),
      origin: () => 'http://127.0.0.1:51873',
      status: async () => ({ libraryId: 'hosted', engineOrigin: 'http://127.0.0.1:51873' }),
      stop: vi.fn()
    }
  });
  state.enabled = true;
  // The engine has an origin of its own. It is the server of the hosted library and must not
  // take the place of the listener's address, which is the one clients are given.
  expect(await host.status(actor)).toEqual({
    state: 'running',
    origin: 'http://127.0.0.1:62616',
    libraryId: 'hosted',
    engineOrigin: 'http://127.0.0.1:51873'
  });
});
