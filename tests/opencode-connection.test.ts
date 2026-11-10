import { ensureTestLocalOwner } from './helpers/local-owner.js';
import { mkdtemp, realpath, rm, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { afterEach, expect, it, vi } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { Context } from '@keeco/cordis';
import {
  IsolatedStdioHost,
  probePlatformIsolation,
  STDIO_PROFILE_ID,
  STDIO_PROFILE_VERSION
} from '@keeco/agent-runtime';
import { acpChildOfIsolatedProcess } from '@keeco/protocol-acp';
import { SqliteDatabase } from '@keeco/storage/local';
import {
  OpenCodeConnection,
  createOpenCodeCordisPlugin,
  desktopOpenCodeConfig,
  OPENCODE_RUN_CAPABILITY,
  openExternalAgentStore,
  type OpenCodeConnectionConfig,
  type OpenCodeHostFactory
} from '@keeco/plugins/builtin/external-agents';

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});
const isolated = it.skipIf(!probePlatformIsolation().osIsolation);
async function world(mode = '') {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'keeco-opencode-test-')));
  cleanup.push(() => rm(root, { recursive: true, force: true }));
  const db = await SqliteDatabase.open(join(root, 'isolated.sqlite'));
  cleanup.push(() => db.close());
  const owner = await ensureTestLocalOwner(db);
  const all = await openExternalAgentStore(db),
    store = all.forProvider('opencode');
  const launches: Parameters<OpenCodeHostFactory>[0][] = [];
  const factory: OpenCodeHostFactory = async (input) => {
    launches.push(input);
    // This test peer also runs under the real OS host; never labels a direct
    // subprocess "os-isolated" to bypass the ACP admission contract.
    const host = new IsolatedStdioHost();
    return {
      host: {
        isolation: 'os-isolated',
        async spawn({ principal, connectionId }) {
          return acpChildOfIsolatedProcess(
            await host.spawn({
              executable: process.execPath,
              args: [
                fileURLToPath(new URL('./fixtures/opencode-host/server.mjs', import.meta.url))
              ],
              profile: { id: STDIO_PROFILE_ID, version: STDIO_PROFILE_VERSION, network: 'none' },
              principal: {
                tenantId: principal.tenantId,
                workspaceId: principal.workspaceId,
                subject: principal.id,
                connectionId
              },
              workspace: { root: input.cwd },
              allowedEnv: { FIXTURE_MODE: mode },
              signal: input.signal
            })
          );
        }
      },
      async verify() {
        if (mode === 'bad-auth') throw new Error('external_agent_internal_auth_required');
      },
      async close() {
        await host.close();
        if (mode === 'cleanup') throw new Error('unconfirmed cleanup');
      }
    };
  };
  const config: OpenCodeConnectionConfig = {
    executable: process.execPath,
    home: join(root, 'profile'),
    workspaceRoot: join(root, 'work'),
    model: 'test/model',
    writable: false,
    timeoutMs: 10_000,
    egressHosts: []
  };
  const connection = new OpenCodeConnection(config, all, factory);
  cleanup.push(() => connection.close());
  const controller = new AbortController();
  const input = {
    ownerId: owner.ownerId,
    sessionId: newEntityId(),
    runId: newEntityId(),
    callId: 'task-1',
    executionScope: { tenantId: newEntityId(), workspaceId: newEntityId() },
    prompt: 'Explicit context',
    authorize: vi.fn(async () => {}),
    signal: controller.signal
  };
  return { root, all, store, config, connection, factory, launches, input, controller };
}

it('discovers a local executable without starting it, and accepts explicit disable', async () => {
  const w = await world();
  await symlink(process.execPath, join(w.root, 'opencode'));
  expect(await desktopOpenCodeConfig(undefined, w.root, w.root)).toMatchObject({
    writable: false,
    egressHosts: []
  });
  expect(await desktopOpenCodeConfig(null, w.root, w.root)).toBeNull();
  expect(await w.connection.status()).toMatchObject({ protocol: 'acp-v1', installed: true });
  expect(w.launches).toHaveLength(0);
});

isolated('uses ACP, deduplicates, and resumes only its owned external session', async () => {
  const w = await world();
  expect(await w.connection.run(w.input)).toMatchObject({
    state: 'completed',
    output: 'result: Explicit context',
    memoryWrite: 'not-performed'
  });
  expect((await w.connection.run(w.input)).duplicate).toBe(true);
  expect(w.launches).toHaveLength(1);
  expect(await w.connection.run({ ...w.input, callId: 'task-2' })).toMatchObject({
    state: 'completed',
    output: 'result: Explicit context'
  });
  expect((await w.store.find(w.input.runId, 'task-2'))?.threadId).toBe('external-opencode-session');
  await expect(w.connection.run({ ...w.input, prompt: 'different' })).rejects.toThrow(
    'call_conflict'
  );
});

isolated('denies ACP permission escalation even when the peer offers only allow', async () => {
  const w = await world('permission');
  expect(await w.connection.run(w.input)).toMatchObject({ output: 'permission denied' });
});

isolated(
  'honors an explicit provider and exact input, deduplicating repeated orchestration calls',
  async () => {
    const w = await world();
    const run = {
      id: w.input.runId,
      tenantId: w.input.executionScope.tenantId,
      workspaceId: w.input.executionScope.workspaceId,
      status: 'running',
      binding: {
        closureDigest: 'test',
        tools: [{ capability: OPENCODE_RUN_CAPABILITY, capabilityVersion: '1.0.0' }]
      },
      input: {
        prompt: w.input.prompt,
        principal: {
          tenantId: w.input.executionScope.tenantId,
          subject: { kind: 'user', id: w.input.ownerId }
        },
        sessionContext: { sessionId: w.input.sessionId, externalAgent: 'opencode' }
      }
    } as unknown as import('@keeco/agent-runtime').RunRecord;
    const context = new Context();
    const fiber = context.plugin(
      createOpenCodeCordisPlugin({
        config: w.config,
        store: w.all,
        factory: w.factory,
        runs: { getRun: async () => run, revalidateSessionRun: async () => ({ ok: true }) },
        authority: { authorize: async () => w.input.ownerId }
      })
    );
    await fiber;
    cleanup.push(() => fiber.dispose());
    const tool = context.openCodeConnection.tools.find(
      (item) => item.id === OPENCODE_RUN_CAPABILITY
    )!;
    await expect(
      tool.run({ prompt: 'private history added by the model' }, run, w.input.signal, {
        callId: 'bad'
      })
    ).rejects.toThrow('selection_mismatch');
    expect(w.launches).toHaveLength(0);
    expect(
      await tool.run({ prompt: w.input.prompt }, run, w.input.signal, { callId: 'first' })
    ).toMatchObject({ state: 'completed' });
    expect(
      await tool.run({ prompt: w.input.prompt }, run, w.input.signal, { callId: 'second' })
    ).toMatchObject({ duplicate: true });
    expect(w.launches).toHaveLength(1);
  }
);

isolated('separates account profiles and refuses a profile symlink before launching', async () => {
  const w = await world();
  await w.connection.run(w.input);
  const otherAccount = newEntityId();
  await w.connection.run({
    ...w.input,
    ownerId: otherAccount,
    sessionId: newEntityId(),
    runId: newEntityId()
  });
  expect(w.launches.map((launch) => launch.home)).toEqual([
    join(w.config.home, w.input.ownerId),
    join(w.config.home, otherAccount)
  ]);
  expect(await w.connection.status(otherAccount)).toMatchObject({
    profileDirectory: join(w.config.home, otherAccount)
  });
  const linkedAccount = newEntityId();
  await symlink(join(w.config.home, otherAccount), join(w.config.home, linkedAccount));
  await expect(
    w.connection.run({ ...w.input, ownerId: linkedAccount, runId: newEntityId() })
  ).rejects.toThrow('profile_symlink_refused');
  expect(w.launches).toHaveLength(2);
});

isolated(
  'records a confirmed ACP cancelled response rather than treating a cancel notification as completion',
  async () => {
    const w = await world('cancel');
    const job = w.connection.run(w.input);
    await vi.waitFor(async () =>
      expect((await w.store.find(w.input.runId, w.input.callId))?.state).toBe('dispatched')
    );
    w.controller.abort();
    expect(await job).toMatchObject({ state: 'interrupted' });
    expect((await w.store.find(w.input.runId, w.input.callId))?.state).toBe('interrupted');
  }
);

isolated.each(['bad-version', 'bad-auth'])('refuses %s before dispatch', async (mode) => {
  const w = await world(mode);
  await expect(w.connection.run(w.input)).rejects.toThrow('external_agent_');
  expect((await w.store.find(w.input.runId, w.input.callId))?.state).toBe('failed');
});

isolated.each(['crash', 'malformed', 'huge', 'cleanup'])(
  'keeps %s outcomes unknown and never resends',
  async (mode) => {
    const w = await world(mode);
    await expect(w.connection.run(w.input)).rejects.toMatchObject({ code: 'EXTERNAL_UNKNOWN' });
    expect((await w.store.find(w.input.runId, w.input.callId))?.state).toBe('unknown');
    const count = w.launches.length;
    await expect(w.connection.run({ ...w.input, callId: 'next' })).rejects.toMatchObject({
      code: 'EXTERNAL_UNKNOWN'
    });
    expect(await w.connection.reconcile(w.input)).toMatchObject({
      checked: 0,
      unresolved: 1,
      retried: false
    });
    expect(w.launches).toHaveLength(count);
  }
);

isolated.each(['cancel', 'revoke', 'dispose'])('stops active execution on %s', async (mode) => {
  const w = await world('hang');
  const job = w.connection.run(w.input);
  const rejected = expect(job).rejects.toMatchObject({ code: 'EXTERNAL_UNKNOWN' });
  await vi.waitFor(async () =>
    expect((await w.store.find(w.input.runId, w.input.callId))?.state).toBe('dispatched')
  );
  if (mode === 'cancel') w.controller.abort();
  if (mode === 'revoke') w.input.authorize.mockRejectedValue(new Error('revoked'));
  if (mode === 'dispose') await w.connection.close();
  await rejected;
});

isolated('bounds a hanging session/new before any prompt can be sent', async () => {
  const w = await world('hang-new');
  const connection = new OpenCodeConnection({ ...w.config, timeoutMs: 1000 }, w.all, w.factory);
  cleanup.push(() => connection.close());
  await expect(connection.run(w.input)).rejects.toThrow();
  expect((await w.store.find(w.input.runId, w.input.callId))?.state).toBe('failed');
});

isolated('does not substitute a new session when loadSession was not negotiated', async () => {
  const w = await world('no-load');
  await w.connection.run(w.input);
  await expect(w.connection.run({ ...w.input, callId: 'next' })).rejects.toThrow(
    'external_agent_acp_connection_failed'
  );
  expect((await w.store.find(w.input.runId, 'next'))?.state).toBe('failed');
});

isolated('keeps another provider unknown record out of its admission and results', async () => {
  const w = await world();
  await w.all.insert({
    id: newEntityId(),
    ...w.input,
    callId: 'codex',
    digest: 'codex',
    binding: 'codex',
    state: 'unknown',
    threadId: null,
    turnId: null,
    output: null
  });
  expect(await w.connection.run(w.input)).toMatchObject({ state: 'completed' });
  expect(await w.all.find(w.input.runId, w.input.callId)).toBeNull();
});

it('requires an explicit model and trusted execution scope before starting', async () => {
  const w = await world();
  const connection = new OpenCodeConnection({ ...w.config, model: undefined }, w.all, w.factory);
  cleanup.push(() => connection.close());
  await expect(connection.run(w.input)).rejects.toThrow('model_configuration_required');
  await expect(w.connection.run({ ...w.input, executionScope: undefined })).rejects.toThrow(
    'identity_required'
  );
  expect(w.launches).toHaveLength(0);
  expect(
    () => new OpenCodeConnection({ ...w.config, egressHosts: ['https://host/path'] }, w.all)
  ).toThrow('egress_origins_required');
});

it('uses the shared Cordis authorization and lifecycle gates', async () => {
  const w = await world();
  const context = new Context();
  const fiber = context.plugin(
    createOpenCodeCordisPlugin({
      config: w.config,
      resolveConfig: async () => w.config,
      store: w.all,
      factory: w.factory,
      runs: { getRun: async () => null },
      authority: { authorize: async () => w.input.ownerId }
    })
  );
  await fiber;
  const tools = context.openCodeConnection.tools;
  const tool = tools.find((item) => item.id === OPENCODE_RUN_CAPABILITY)!;
  expect(tool.schema.safeParse({ prompt: 'task', executable: '/arbitrary' }).success).toBe(false);
  const run = {
    id: w.input.runId,
    workspaceId: newEntityId(),
    input: {
      principal: { tenantId: newEntityId(), subject: { kind: 'user', id: w.input.ownerId } },
      sessionContext: { sessionId: w.input.sessionId }
    }
  } as unknown as import('@keeco/agent-runtime').RunRecord;
  await expect(
    tool.run({ prompt: 'task' }, run, w.input.signal, { callId: 'call' })
  ).rejects.toThrow('authorization_revoked');
  expect(w.launches).toHaveLength(0);
  await fiber.dispose();
  expect(tools.every((item) => item.lifecycle?.active === false)).toBe(true);
});

isolated(
  'publishes ACP updates before completion and restores stable item identities',
  async () => {
    const w = await world('presentation');
    const snapshots: Array<{ value: { kind: string; status: string } }> = [];
    const result = await w.connection.run({
      ...w.input,
      present: async (x) => {
        snapshots.push(x);
      }
    });
    expect(result.output).toBe(`result: ${w.input.prompt}`);
    expect(snapshots.some((x) => x.value.kind === 'tool' && x.value.status === 'running')).toBe(
      true
    );
    const saved = await w.store.activities(w.input.sessionId);
    expect(saved).toHaveLength(5);
    expect(saved.filter((item) => item.value.kind === 'turn')).toMatchObject([
      { value: { status: 'succeeded' } }
    ]);
    expect(saved.find((x) => x.value.kind === 'plan')?.value.status).toBe('succeeded');
    expect(saved.filter((x) => x.value.phase === 'final_answer')).toHaveLength(1);
    expect(JSON.stringify(saved)).not.toContain('unrelated output');
    expect((await w.store.activities(w.input.sessionId)).map((x) => x.id)).toEqual(
      saved.map((x) => x.id)
    );
    expect(await w.all.forProvider('claude-code').activities(w.input.sessionId)).toEqual([]);
  }
);
