import { describe, expect, it } from 'vitest';
import { newEntityId } from '@keeco/ids';
import type { ExecutionCommand } from '@keeco/contracts';
import type { CallRecord, ExecutionBinding, RunRecord, RunStore } from '@keeco/agent-runtime';
import type { InvocationContext } from '@keeco/agent-protocol';
import { COMPUTER_TOOL_WHITELIST, type ComputerToolContext } from '@keeco/plugins/builtin/computer';
import {
  ActiveBrowserResources,
  ComputerToolTarget,
  computerCapabilityIds,
  computerNativeToolSpecs,
  createComputerToolInvoker,
  type InteractionIdentityDirectory
} from '../../apps/api/src/interaction-compose.js';

/**
 * WP08 composition adapters — the production glue the API composition root
 * mounts for the computer family: whitelist projection (native tool specs +
 * capability ids), the native invoke path (ledger facts, pointer routing,
 * durable session↔resource association) and the sealed-dispatch
 * ExecutionTarget for legacy-ledger session runs. Mirrors the browser
 * invoker's cases in compose-adapters.test.ts; every refusal path asserts
 * the fail-closed boundary, not just the happy path.
 */

// ---- fixtures (same discipline as compose-adapters.test.ts: legacy user
// ids and authoritative account ids are DELIBERATELY distinct id spaces) ----

function fakeAccountDirectory(world: {
  accounts?: Record<string, { userId: string; tenantId: string }>;
  users?: Record<string, string>;
}): InteractionIdentityDirectory {
  const accounts = world.accounts ?? {};
  const users = world.users ?? {};
  return {
    kind: 'account',
    async subjectOfAuthentication() {
      return null;
    },
    async subjectOfUser(userId) {
      const accountId = users[userId];
      return accountId && accounts[accountId] ? accountId : null;
    },
    async ownerContextOfSubject(accountId) {
      return accounts[accountId] ?? null;
    }
  };
}

const principalOf = (userId: string) => ({
  tenantId: 'tenant-a',
  workspaceId: 'workspace-a',
  subject: { kind: 'user' as const, id: userId },
  source: 'http-session' as const,
  delegatedBy: null
});

const sessionContextOf = (sessionId: string) => ({
  sessionId,
  policyRevision: 7,
  digest: 'd',
  sourceInputSeq: 1,
  sections: []
});

const directoryOf = (userIds: string[]) => {
  const users: Record<string, string> = {};
  const accounts: Record<string, { userId: string; tenantId: string }> = {};
  for (const userId of userIds) {
    const accountId = `acct-${userId}`;
    users[userId] = accountId;
    accounts[accountId] = { userId, tenantId: 'tenant-a' };
  }
  return fakeAccountDirectory({ accounts, users });
};

function runRecord(overrides: {
  binding?: ExecutionBinding | null;
  principal?: RunRecord['input']['principal'];
  sessionContext?: RunRecord['input']['sessionContext'];
  status?: RunRecord['status'] | undefined;
}): RunRecord {
  const binding = (
    overrides.binding === undefined ? { bindingId: 'binding-1' } : overrides.binding
  ) as ExecutionBinding;
  return {
    id: newEntityId(),
    tenantId: 'tenant-a',
    workspaceId: 'workspace-a',
    idempotencyKey: 'key',
    idempotencyDigest: 'digest',
    binding,
    authority: 'harness',
    status: overrides.status ?? 'running',
    input: {
      ...(overrides.principal === undefined ? {} : { principal: overrides.principal }),
      ...(overrides.sessionContext === undefined
        ? {}
        : { sessionContext: overrides.sessionContext }),
      prompt: 'use the computer',
      tools: []
    },
    output: null,
    failure: null,
    budget: { maxCalls: 10, maxAttemptsPerCall: null, runDeadlineMs: null },
    usage: { callsCreated: 0, attemptsCreated: 0 },
    leaseGeneration: 1,
    barrier: { active: false, reason: null, targetCheckpointId: null },
    driverState: null,
    driverVersion: 0,
    createdAt: new Date('2026-10-16T00:00:00Z'),
    updatedAt: new Date('2026-10-16T00:01:00Z')
  } as unknown as RunRecord;
}

// ---- whitelist projection ----

describe('computerNativeToolSpecs / computerCapabilityIds', () => {
  it('projects the whole whitelist with the side-effect vocabulary mapping', () => {
    const specs = computerNativeToolSpecs();
    expect(specs.map((spec) => spec.id)).toEqual(COMPUTER_TOOL_WHITELIST.map((tool) => tool.id));
    const reads = new Set(
      COMPUTER_TOOL_WHITELIST.filter((tool) => tool.sideEffect === 'read').map((tool) => tool.id)
    );
    expect(reads.has('computer.observe')).toBe(true);
    for (const spec of specs)
      expect(spec.sideEffect).toBe(reads.has(spec.id) ? 'none' : 'external-unknown');
    for (const spec of specs) {
      expect(spec.description.length).toBeGreaterThan(0);
      expect(spec.schema).toBeTruthy();
    }
  });

  it('capability ids are the whitelist ids in order — the session-face mirror', () => {
    expect(computerCapabilityIds).toEqual(COMPUTER_TOOL_WHITELIST.map((tool) => tool.id));
    expect(computerCapabilityIds).toContain('computer.open');
    expect(computerCapabilityIds).toContain('computer.close');
  });
});

// ---- native invoke path ----

describe('createComputerToolInvoker', () => {
  it('derives scope/run context from the ledger run and maintains its OWN pointer', async () => {
    const active = new ActiveBrowserResources();
    const seen: Array<{ id: string; context: ComputerToolContext }> = [];
    const invoke = async (id: string, _args: unknown, context: ComputerToolContext) => {
      seen.push({ id, context });
      if (id === 'computer.open')
        return { opened: true, resourceId: 'res-9', observation: null, capabilities: null };
      if (id === 'computer.close') return { stop: null, close: { closed: true, leftovers: [] } };
      return { ok: true };
    };
    const invoker = createComputerToolInvoker({
      invoke,
      activeResources: active,
      directory: directoryOf(['user-9']),
      keecoGrant: async () => 'granted'
    });
    const run = runRecord({ principal: principalOf('user-9') });

    await expect(invoker('computer.observe', {}, run)).rejects.toThrow(
      /computer_resource_required/
    );

    await invoker('computer.open', { appRef: 'com.apple.calculator' }, run);
    expect(seen.at(-1)?.context).toMatchObject({
      scope: { tenantId: 'tenant-a', workspaceId: 'workspace-a' },
      run: {
        runId: run.id,
        subjectId: 'acct-user-9',
        policyRevision: 'run-authority:harness',
        grantRef: `run:${run.id}`
      }
    });
    expect(seen.at(-1)?.context.resourceId).toBeUndefined();

    await invoker('computer.act', {}, run);
    expect(seen.at(-1)?.context.resourceId).toBe('res-9');

    await invoker('computer.close', { reason: 'done' }, run);
    await expect(invoker('computer.observe', {}, run)).rejects.toThrow(
      /computer_resource_required/
    );
  });

  it('refuses a run with no execution principal (fail closed)', async () => {
    const invoker = createComputerToolInvoker({
      invoke: async () => ({}) as Record<string, unknown>,
      activeResources: new ActiveBrowserResources(),
      directory: directoryOf([])
    });
    await expect(invoker('computer.open', {}, runRecord({}))).rejects.toThrow(
      /computer_run_principal_required/
    );
  });

  it('persists the session↔resource association at computer.open; best-effort, session runs only', async () => {
    const recorded: Array<{ sessionId: string; resourceId: string; ownerSubjectId: string }> = [];
    let failRecording = false;
    const invoke = async (id: string, args: unknown) => {
      if (id !== 'computer.open') return { ok: true };
      if ((args as { refuse?: boolean }).refuse === true)
        return {
          opened: false,
          error: { code: 'capability_unavailable', message: 'no', recovery: 'reconfigure' }
        };
      return { opened: true, resourceId: 'res-1', observation: null, capabilities: null };
    };
    const invoker = createComputerToolInvoker({
      invoke,
      activeResources: new ActiveBrowserResources(),
      directory: directoryOf(['user-9']),
      keecoGrant: async () => 'granted',
      recordSessionResource: async (input) => {
        if (failRecording) throw new Error('index down');
        recorded.push(input);
      }
    });

    // No session context (trusted-local run) → no association to persist.
    const bare = runRecord({ principal: principalOf('user-9') });
    await invoker('computer.open', {}, bare);
    expect(recorded).toEqual([]);

    // Session run → one association with the AUTHORITATIVE account id.
    const sessioned = runRecord({
      principal: principalOf('user-9'),
      sessionContext: sessionContextOf('s-1')
    });
    await invoker('computer.open', {}, sessioned);
    expect(recorded).toEqual([
      { sessionId: 's-1', resourceId: 'res-1', ownerSubjectId: 'acct-user-9' }
    ]);

    // A refused open associates nothing.
    const refused = await invoker(
      'computer.open',
      { refuse: true },
      runRecord({ principal: principalOf('user-9'), sessionContext: sessionContextOf('s-2') })
    );
    expect((refused as { opened: boolean }).opened).toBe(false);
    expect(recorded).toHaveLength(1);

    // An index write failure never fails the already-open resource.
    failRecording = true;
    const stillOpened = await invoker(
      'computer.open',
      {},
      runRecord({ principal: principalOf('user-9'), sessionContext: sessionContextOf('s-3') })
    );
    expect((stillOpened as { opened: boolean }).opened).toBe(true);
    expect(recorded).toHaveLength(1);
  });

  it('does not call the driver after KeeCo authorization is denied or revoked', async () => {
    const seen: string[] = [];
    const invoke = async (id: string) => {
      seen.push(id);
      return { opened: true, resourceId: 'res-1' };
    };
    for (const grant of ['denied', 'revoked', 'unset', 'unknown'] as const) {
      const invoker = createComputerToolInvoker({
        invoke,
        activeResources: new ActiveBrowserResources(),
        directory: directoryOf(['user-9']),
        keecoGrant: async () => grant
      });
      await expect(
        invoker('computer.open', {}, runRecord({ principal: principalOf('user-9') }))
      ).rejects.toThrow(/keeco_authorization_/);
      await expect(
        invoker('computer.act', {}, runRecord({ principal: principalOf('user-9') }))
      ).rejects.toThrow(/keeco_authorization_/);
    }
    const missing = createComputerToolInvoker({
      invoke,
      activeResources: new ActiveBrowserResources(),
      directory: directoryOf(['user-9'])
    });
    await expect(
      missing('computer.observe', {}, runRecord({ principal: principalOf('user-9') }))
    ).rejects.toThrow('keeco_authorization_required');
    expect(seen).toEqual([]);
  });
});

// ---- sealed dispatch target ----

const BINDING_DIGEST = 'sha256:abc';

function invocationOf(run: RunRecord, _overrides?: Partial<InvocationContext>): InvocationContext {
  return {
    runId: run.id,
    callId: 'call-1',
    attemptId: 'attempt-1',
    generation: 1,
    bindingDigest: BINDING_DIGEST,
    principal: {
      tenantId: run.tenantId,
      workspaceId: run.workspaceId,
      subjectId: 'user-9',
      subjectKind: 'user',
      source: 'http-session'
    },
    modelIdentifier: null,
    modelCatalogId: null,
    modelSemanticDigest: null,
    agentReleaseId: null
  } as unknown as InvocationContext;
}

function computerRun(overrides?: {
  status?: RunRecord['status'] | undefined;
  tools?: Array<{ capability: string; capabilityVersion: string }>;
  sessionContext?: RunRecord['input']['sessionContext'];
}): RunRecord {
  return runRecord({
    status: overrides?.status,
    sessionContext: overrides?.sessionContext,
    principal: principalOf('user-9'),
    binding: {
      bindingId: 'binding-1',
      closureDigest: BINDING_DIGEST,
      tools: overrides?.tools ?? [{ capability: 'computer.act', capabilityVersion: '1.0.0' }]
    } as unknown as ExecutionBinding
  });
}

function storeWith(input: {
  run?: RunRecord | null;
  sessionOk?: boolean;
  calls?: CallRecord[];
}): Pick<RunStore, 'getRun' | 'revalidateSessionRun' | 'listCalls'> {
  const calls = input.calls ?? [
    {
      id: 'call-1',
      capabilityId: 'computer.act',
      generation: 1,
      status: 'dispatched',
      input: {
        toolCallId: 'reserved-1',
        invocation: 'reserved-context',
        action: { kind: 'activate', target: { targetRef: 'el:1', revision: 1 } }
      }
    } as unknown as CallRecord
  ];
  return {
    getRun: async () => input.run ?? null,
    revalidateSessionRun: async () =>
      input.sessionOk === false
        ? { ok: false, reason: 'revoked', message: 'session revoked' }
        : { ok: true },
    listCalls: async () => calls
  };
}

const commandFor = (run: RunRecord, overrides?: Record<string, unknown>): ExecutionCommand =>
  ({
    callId: 'call-1',
    attemptId: 'attempt-1',
    leaseGeneration: 1,
    capabilityId: 'computer.act',
    capabilityVersion: '1.0.0',
    input: { invocation: invocationOf(run) },
    idempotencyKey: 'key-1',
    deadlineMs: 60_000,
    authorization: {
      tenantId: 'tenant-a',
      workspaceId: 'workspace-a',
      subject: 'user-9',
      grants: []
    },
    target: { id: 'computer-tools', kind: 'local-trusted' as const },
    ...overrides
  }) as ExecutionCommand;

describe('ComputerToolTarget — declaration surface', () => {
  const target = new ComputerToolTarget({ store: storeWith({}) as RunStore, invoke: () => null });

  it('canExecute covers exactly the whitelist', () => {
    for (const tool of COMPUTER_TOOL_WHITELIST) expect(target.canExecute(tool.id)).toBe(true);
    expect(target.canExecute('browser.open')).toBe(false);
    expect(target.canExecute('model.generate')).toBe(false);
  });

  it('describeCapability projects version/side-effect and refuses to run unsealed', async () => {
    const capability = target.describeCapability('computer.observe');
    expect(capability).not.toBeNull();
    if (!capability) return;
    expect(capability.version).toBe('1.0.0');
    expect(capability.sideEffect).toBe('none');
    await expect(capability.run({})).rejects.toThrow(/sealed dispatch/);
    expect(target.describeCapability('browser.open')).toBeNull();
  });
});

describe('ComputerToolTarget — sealed dispatch', () => {
  it('executes through the committed call arguments and reports the honest effect', async () => {
    const run = computerRun();
    const seen: Array<{ id: string; args: unknown; callId?: string | undefined }> = [];
    const invoker = async (
      id: string,
      args: unknown,
      _run: RunRecord,
      _s: unknown,
      dispatch?: { callId: string }
    ) => {
      seen.push({ id, args, callId: dispatch?.callId });
      return { receipt: { execution: 'completed' } };
    };
    const target = new ComputerToolTarget({
      store: storeWith({ run }) as RunStore,
      invoke: () => invoker
    });
    const receipt = await target.execute(commandFor(run));
    expect(receipt.outcome).toBe('succeeded');
    expect(receipt.attemptId).toBe('attempt-1');
    expect(receipt.effectReport).toEqual({ sideEffect: 'external-unknown', completed: true });
    // User arguments come from the COMMITTED call, reserved keys stripped.
    expect(seen).toEqual([
      {
        id: 'computer.act',
        args: { action: { kind: 'activate', target: { targetRef: 'el:1', revision: 1 } } },
        callId: 'call-1'
      }
    ]);
  });

  it('a read capability reports sideEffect none on success', async () => {
    const run = computerRun({
      tools: [{ capability: 'computer.observe', capabilityVersion: '1.0.0' }]
    });
    const target = new ComputerToolTarget({
      store: storeWith({
        run,
        calls: [
          {
            id: 'call-obs',
            capabilityId: 'computer.observe',
            generation: 1,
            status: 'dispatched',
            input: { modes: ['ax'] }
          } as unknown as CallRecord
        ]
      }) as RunStore,
      invoke: () => async () => ({ observation: null })
    });
    const receipt = await target.execute(
      commandFor(run, {
        capabilityId: 'computer.observe',
        callId: 'call-obs',
        input: { invocation: { ...invocationOf(run), callId: 'call-obs' } }
      })
    );
    expect(receipt.outcome).toBe('succeeded');
    expect(receipt.effectReport).toEqual({ sideEffect: 'none', completed: true });
  });

  it('fail-closed boundaries: unknown capability, unbound invoker, wrong version, invocation mismatch', async () => {
    const run = computerRun();
    const store = storeWith({ run }) as RunStore;
    const bound = new ComputerToolTarget({ store, invoke: () => async () => ({}) });
    const unbound = new ComputerToolTarget({ store, invoke: () => null });

    const unknown = await bound.execute(commandFor(run, { capabilityId: 'browser.open' }));
    expect(unknown.outcome).toBe('failed');
    expect(unknown.error?.code).toBe('computer_tool_unavailable');

    const notBound = await unbound.execute(commandFor(run));
    expect(notBound.outcome).toBe('failed');
    expect(notBound.error?.code).toBe('computer_tool_unavailable');

    const wrongVersion = await bound.execute(commandFor(run, { capabilityVersion: '2.0.0' }));
    expect(wrongVersion.error?.code).toBe('computer_tool_unavailable');

    // The invocation envelope must match the claimed attempt/generation/call.
    const mismatchedCall = await bound.execute(
      commandFor(run, { input: { invocation: { ...invocationOf(run), callId: 'call-other' } } })
    );
    expect(mismatchedCall.error?.code).toBe('computer_tool_invocation_invalid');
  });

  it('binding liveness: dead run, digest drift, unsealed tool, revoked session, missing call', async () => {
    const invoke = async () => ({});
    const deadRun = await new ComputerToolTarget({
      store: storeWith({ run: computerRun({ status: 'failed' }) }) as RunStore,
      invoke: () => invoke
    }).execute(commandFor(computerRun({ status: 'failed' })));
    expect(deadRun.error?.code).toBe('computer_tool_binding_invalid');

    const drifted = computerRun();
    const digestDrift = await new ComputerToolTarget({
      store: storeWith({ run: drifted }) as RunStore,
      invoke: () => invoke
    }).execute(
      commandFor(drifted, {
        input: { invocation: { ...invocationOf(drifted), bindingDigest: 'sha256:other' } }
      })
    );
    expect(digestDrift.error?.code).toBe('computer_tool_binding_invalid');

    const unsealed = computerRun({ tools: [] });
    const notInBinding = await new ComputerToolTarget({
      store: storeWith({ run: unsealed }) as RunStore,
      invoke: () => invoke
    }).execute(commandFor(unsealed));
    expect(notInBinding.error?.code).toBe('computer_tool_binding_invalid');

    const sessionRun = computerRun({ sessionContext: sessionContextOf('s-1') });
    const revoked = await new ComputerToolTarget({
      store: storeWith({ run: sessionRun, sessionOk: false }) as RunStore,
      invoke: () => invoke
    }).execute(commandFor(sessionRun));
    expect(revoked.error?.code).toBe('session_authorization_revoked');

    const missing = await new ComputerToolTarget({
      store: storeWith({ run: computerRun(), calls: [] }) as RunStore,
      invoke: () => invoke
    }).execute(commandFor(computerRun()));
    expect(missing.error?.code).toBe('computer_tool_call_invalid');
  });
});
