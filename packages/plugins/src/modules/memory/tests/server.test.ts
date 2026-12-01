import { expect, it, vi } from 'vitest';
import { StandardPluginError, type StandardPluginService } from '@keeco/plugin-platform';
import { createMemoryServerHost, type MemoryServerHost } from '../host/server.js';
import { linkeeMemOffer } from '../host/offer.js';
import { MemoryStartError } from '../public.js';

const owner = { ownerId: 'owner', tenantId: 'tenant', userId: 'user' };
const actor = { tenantId: owner.tenantId, subjectKind: 'user' as const, subjectId: owner.userId };

/** A host whose engine and listener start at once; each piece can be replaced for one case. */
function memoryHost(overrides: Partial<MemoryServerHost> = {}) {
  const state: { coreActive: boolean; listening: boolean; serving?: boolean } = {
    coreActive: false,
    listening: false
  };
  const serverControl: MemoryServerHost['target']['serverControl'] = {
    read: async () =>
      state.serving === undefined ? undefined : { enabled: state.serving, revision: 0 },
    initialize: vi.fn(async (_owner, enabled) => {
      state.serving ??= enabled;
    }),
    set: vi.fn(async (_owner, enabled) => {
      state.serving = enabled;
    }),
    sharingGuard: vi.fn()
  };
  const legacyCoreActive = vi.fn(async () => state.coreActive);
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
      serverControl
    },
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
    available: () => true,
    legacyCoreActive,
    restoreFailed,
    ...overrides
  });
  return { host, state, serverControl, legacyCoreActive, restoreFailed };
}
type Hosted = MemoryServerHost['hosted'];
const hostedThat = (start: Hosted['start']): Hosted => ({
  start,
  origin: () => undefined,
  status: async () => undefined,
  stop: vi.fn()
});

it.each([false, true])(
  'preserves the prior server state when a start fails (serving=%s)',
  async (serving) => {
    const { host, state, serverControl, legacyCoreActive, restoreFailed } = memoryHost({
      hosted: hostedThat(async () => {
        throw new Error('hosted_engine_start_failed');
      })
    });
    Object.assign(state, { serving, listening: serving });

    await expect(host.start(actor, 'client', undefined, 'server')).rejects.toThrow(
      'hosted_engine_start_failed'
    );
    expect(state).toMatchObject({ serving, listening: serving });
    expect(serverControl.set).not.toHaveBeenCalled();
    expect(legacyCoreActive).not.toHaveBeenCalled();
    expect(restoreFailed).not.toHaveBeenCalled();
  }
);

it('starts and stops the server without consulting plugin activation', async () => {
  const { host, state, legacyCoreActive } = memoryHost({
    hosted: {
      ...hostedThat(vi.fn()),
      status: async () => ({ libraryId: 'hosted', engineOrigin: 'http://127.0.0.1:51873' })
    }
  });
  await host.start(actor, 'core', undefined, 'server');
  expect(await host.status(actor)).toMatchObject({ state: 'running' });
  expect(state).toMatchObject({ serving: true, coreActive: false });
  state.coreActive = true;
  await host.stop(actor);
  expect(await host.status(actor)).toEqual({ state: 'stopped' });
  expect(state).toMatchObject({ serving: false, coreActive: true });
  expect(legacyCoreActive).not.toHaveBeenCalled();
});

it('reports where a start is while it runs and keeps the cause where it stopped', async () => {
  let stop!: (error: unknown) => void;
  const { host, state, serverControl, restoreFailed } = memoryHost({
    hosted: hostedThat(async (_actor, _owner, onStage) => {
      onStage('environment');
      await new Promise<void>((_resolve, reject) => {
        stop = reject;
      });
    })
  });
  const start = host.start(actor, 'core', undefined, 'server');
  await vi.waitFor(() => expect(stop).toBeTypeOf('function'));
  expect(state).toMatchObject({ listening: true });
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
  expect(state).toMatchObject({ listening: false });
  expect(await host.status(actor)).toMatchObject({
    state: 'stopped',
    activity: {
      stage: 'launch',
      failure: {
        code: 'process_failed',
        stage: 'launch',
        detail: "ModuleNotFoundError: No module named 'linkeemem'"
      }
    }
  });
  expect(serverControl.set).not.toHaveBeenCalled();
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

it.each([true, false])('keeps the cause of a resume (legacy server state=%s)', async (legacy) => {
  const { host, state, legacyCoreActive, restoreFailed } = memoryHost({
    hosted: hostedThat(async () => {
      throw new MemoryStartError('host_unavailable', 'environment');
    })
  });
  state.coreActive = legacy;
  if (!legacy) state.serving = true;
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
  expect(legacyCoreActive).toHaveBeenCalledTimes(legacy ? 1 : 0);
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
  state.serving = true;
  // The engine has an origin of its own. It is the server of the hosted library and must not
  // take the place of the listener's address, which is the one clients are given.
  expect(await host.status(actor)).toEqual({
    state: 'running',
    origin: 'http://127.0.0.1:62616',
    libraryId: 'hosted',
    engineOrigin: 'http://127.0.0.1:51873'
  });
});
