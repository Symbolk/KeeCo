// Original Session/ledger authorization protocol. No model calls.
import { expect, it, vi } from 'vitest';
import { newEntityId } from '@keeco/ids';
import {
  sessionToolEvidence,
  type ExecutionPrincipal,
  type RunRecord,
  type RunToolEvidence
} from '@keeco/agent-runtime';
import { SessionEvidenceReader } from '@keeco/execution-plane';
import {
  createDataHistorySourceAuthorizer,
  createDataMaintenanceSourceAuthorizer,
  type DataHistorySourceConsumer,
  type DataMaintenanceSourceConsumer
} from '../apps/api/src/local-data-history-source.js';
import type { SessionMaintenanceSourceRequest } from '@keeco/execution-plane';
import { evidenceFixture } from './fixtures/session-evidence.js';
import type { DataSourceOperationResolver } from '../apps/api/src/local-data-model-sources.js';

async function world(
  native = false,
  capability = 'data.read',
  resolveOperation?: DataSourceOperationResolver<RunRecord>
) {
  const f = await evidenceFixture();
  bindPrincipal(f.run, {
    ...f.run.input.principal!,
    localOwnerAuthentication: {
      kind: 'local-owner',
      ownerId: newEntityId(),
      deviceId: newEntityId(),
      proof: { kind: 'loopback', channel: 'trusted-host', verifiedAt: new Date(0).toISOString() }
    }
  });
  const source = {
    resource: { kind: 'keeco' as const, owner: 'document', entityId: newEntityId() },
    revision: '1',
    digest: `sha256:${'a'.repeat(64)}`,
    readMode: 'immutable' as const
  };
  const args = { generationId: newEntityId() };
  const value = { version: source, text: 'Original protected Data' };
  const receipt = {
    callId: f.trace.callId,
    tool: capability,
    arguments: {
      content: JSON.stringify(args),
      encoding: native ? 'stored-json' : 'recorded-json'
    },
    result: { content: JSON.stringify(value), encoding: 'stored-json' }
  } satisfies RunToolEvidence;
  const trace = {
    ...f.trace,
    tool: capability,
    invocation: { id: receipt.callId, name: receipt.tool, arguments: receipt.arguments!.content },
    result: native
      ? { isError: false, value, content: [{ type: 'text', text: JSON.stringify(value) }] }
      : value
  };
  const section = { ...f.section, text: JSON.stringify({ traceReference: f.fold.itemId, trace }) };
  f.run.input.sessionContext!.sections = [section];
  f.getCall.mockResolvedValue(trace);
  await f.store.foldItemEvent(f.scope, 'session', {
    ...f.fold,
    throughSeq: 1,
    payload: { ...f.fold.payload, tool: capability }
  });
  const sourceRun = {
    ...structuredClone(f.run),
    id: 'previous',
    status: 'succeeded' as RunRecord['status'],
    binding: {
      ...structuredClone(f.run.binding!),
      tools: [{ capability, capabilityVersion: '1', plugin: null, operations: ['data.read'] }]
    }
  };
  const runs = {
    getRun: vi.fn(async (id: string) => (id === sourceRun.id ? structuredClone(sourceRun) : null)),
    readToolEvidence: vi.fn(async (runId: string, callId: string) =>
      runId === sourceRun.id && callId === receipt.callId ? structuredClone(receipt) : null
    )
  };
  const consume = vi.fn<DataHistorySourceConsumer>(async () => {});
  const authorize = createDataHistorySourceAuthorizer({
    runs,
    consume,
    ...(resolveOperation ? { resolveOperation } : {})
  });
  const reader = new SessionEvidenceReader({
    store: f.store,
    messages: f.messages,
    authorizeSources: authorize
  });
  const entry = sessionToolEvidence([section])[0]!;
  const read = (signal?: AbortSignal) =>
    reader.readMany(f.run, [{ reference: entry.reference, digest: entry.digest }], signal);
  return {
    ...f,
    source,
    sourceRun,
    receipt,
    args,
    trace,
    section,
    runs,
    consume,
    authorize,
    reader,
    entry,
    read
  };
}

function bindPrincipal(run: RunRecord, principal: ExecutionPrincipal) {
  run.input.principal = principal;
  run.binding = { ...run.binding!, principal: structuredClone(principal) };
}

async function continuationWorld(
  native = false,
  capability = 'data.read',
  resolveOperation?: DataSourceOperationResolver<RunRecord>
) {
  const w = await world(native, capability, resolveOperation);
  const principal: ExecutionPrincipal = {
    ...w.sourceRun.input.principal!,
    source: 'trusted-local',
    localOwnerAuthentication: {
      kind: 'local-owner',
      ownerId: newEntityId(),
      deviceId: newEntityId(),
      proof: { kind: 'loopback', channel: 'trusted-host', verifiedAt: new Date(0).toISOString() }
    }
  };
  bindPrincipal(w.sourceRun, principal);
  bindPrincipal(w.run, { ...principal, source: 'automation' });
  return w;
}

async function maintenanceWorld(
  native = false,
  capability = 'data.read',
  resolveOperation?: DataSourceOperationResolver<RunRecord>
) {
  const w = await continuationWorld(native, capability, resolveOperation);
  const request: SessionMaintenanceSourceRequest = {
    purpose: 'session-compaction',
    principal: structuredClone(w.run.input.principal!),
    sessionId: w.run.input.sessionContext!.sessionId,
    audience: 'members',
    snapshotDigest: 'original-session-snapshot',
    sections: structuredClone(w.run.input.sessionContext!.sections)
  };
  const consume = vi.fn<DataMaintenanceSourceConsumer>(async () => {});
  const authorize = createDataMaintenanceSourceAuthorizer({
    runs: w.runs,
    consume,
    ...(resolveOperation ? { resolveOperation } : {})
  });
  const reader = new SessionEvidenceReader({
    store: w.store,
    messages: w.messages,
    authorizeMaintenanceSources: authorize,
    authorizeSources: async () => {
      throw new Error('maintenance_must_not_borrow_a_run');
    }
  });
  return {
    ...w,
    request,
    consume,
    authorize,
    read: (signal?: AbortSignal) => reader.validateMaintenance(request, signal)
  };
}

it.each([false, true])(
  'authenticates maintenance sources without an access Run (native=%s)',
  async (native) => {
    const w = await maintenanceWorld(native);
    const original = structuredClone(w.sourceRun);
    await w.read();
    const [context, material] = w.consume.mock.calls[0]!;
    expect(context).not.toHaveProperty('accessRun');
    expect(context.request).toEqual(w.request);
    expect(context.sourceRun).toEqual(original);
    expect(material.receipt).toEqual(w.receipt);
    expect(w.sourceRun).toEqual(original);
  }
);

it.each(['history', 'maintenance'] as const)(
  'accepts a fresh authenticated timestamp for the same %s source owner',
  async (kind) => {
    const w = kind === 'history' ? await continuationWorld() : await maintenanceWorld();
    const current = 'request' in w ? w.request.principal : w.run.input.principal!;
    const principal = {
      ...current,
      localOwnerAuthentication: {
        ...current.localOwnerAuthentication!,
        proof: {
          ...current.localOwnerAuthentication!.proof,
          verifiedAt: new Date(1000).toISOString()
        }
      }
    };
    if ('request' in w) w.request.principal = principal;
    else bindPrincipal(w.run, principal);
    const original = structuredClone(w.sourceRun);
    await w.read();
    expect(w.consume).toHaveBeenCalledTimes(1);
    expect(w.sourceRun).toEqual(original);
  }
);

it.each(['history', 'maintenance'] as const)(
  'rejects absent, mismatched or invalid %s owner proofs before consuming Data',
  async (kind) => {
    for (const changed of ['both-missing', 'device', 'channel', 'source-time', 'current-time']) {
      const w = kind === 'history' ? await continuationWorld() : await maintenanceWorld();
      const current = 'request' in w ? w.request.principal : w.run.input.principal!;
      let principal = structuredClone(current);
      let source = structuredClone(w.sourceRun.input.principal!);
      if (changed === 'both-missing') {
        const { localOwnerAuthentication: _currentProof, ...currentWithoutProof } = principal;
        const { localOwnerAuthentication: _sourceProof, ...sourceWithoutProof } = source;
        principal = currentWithoutProof;
        source = sourceWithoutProof;
      }
      if (changed === 'device')
        principal = {
          ...principal,
          localOwnerAuthentication: {
            ...principal.localOwnerAuthentication!,
            deviceId: newEntityId()
          }
        };
      if (changed === 'channel')
        principal = {
          ...principal,
          localOwnerAuthentication: {
            ...principal.localOwnerAuthentication!,
            proof: { ...principal.localOwnerAuthentication!.proof, channel: 'loopback' }
          }
        };
      const invalidTime = (actor: ExecutionPrincipal): ExecutionPrincipal => ({
        ...actor,
        localOwnerAuthentication: {
          ...actor.localOwnerAuthentication!,
          proof: { ...actor.localOwnerAuthentication!.proof, verifiedAt: 'invalid' }
        }
      });
      if (changed === 'source-time') source = invalidTime(source);
      if (changed === 'current-time') principal = invalidTime(principal);
      bindPrincipal(w.sourceRun, source);
      if ('request' in w) w.request.principal = principal;
      else bindPrincipal(w.run, principal);
      await expect(w.read(), changed).rejects.toThrow();
      expect(w.consume, changed).not.toHaveBeenCalled();
    }
  }
);

it.each(['subject', 'device', 'binding', 'receipt'] as const)(
  'refuses changed maintenance %s before the original Data consumer',
  async (changed) => {
    const w = await maintenanceWorld(true);
    if (changed === 'subject') {
      const principal = {
        ...w.sourceRun.input.principal!,
        subject: { kind: 'user' as const, id: 'other' }
      };
      bindPrincipal(w.sourceRun, principal);
    }
    if (changed === 'device') {
      const principal = w.sourceRun.input.principal!;
      bindPrincipal(w.sourceRun, {
        ...principal,
        localOwnerAuthentication: {
          ...principal.localOwnerAuthentication!,
          deviceId: newEntityId()
        }
      });
    }
    if (changed === 'binding') w.sourceRun.binding!.tools = [];
    if (changed === 'receipt') w.receipt.result.content = '{}';
    await expect(w.read()).rejects.toThrow();
    expect(w.consume).not.toHaveBeenCalled();
  }
);

it('keeps maintenance source revocation and restoration on the original receipt', async () => {
  const w = await maintenanceWorld(true);
  w.consume.mockRejectedValueOnce(new Error('original_data_revoked'));
  await expect(w.read()).rejects.toThrow('original_data_revoked');
  await w.read();
  expect(w.consume.mock.calls[1]![1].receipt).toEqual(w.receipt);
});

it.each(['source-run', 'receipt', 'request', 'cancel'] as const)(
  'rechecks maintenance %s after the awaited Data consumer',
  async (changed) => {
    const w = await maintenanceWorld(true);
    const controller = new AbortController();
    w.consume.mockImplementation(async (context) => {
      if (changed === 'source-run') w.sourceRun.binding!.tools = [];
      if (changed === 'receipt') w.receipt.result.content = '{}';
      if (changed === 'request') context.request.snapshotDigest = 'changed';
      if (changed === 'cancel') controller.abort(new Error('canceled'));
    });
    await expect(w.read(controller.signal)).rejects.toThrow();
  }
);

it('refuses maintenance scope reuse after the original reader callback closes', async () => {
  const w = await maintenanceWorld();
  await w.read();
  const scope = w.consume.mock.calls[0]![0].sourceScope;
  await expect(w.authorize(w.request, [w.entry], undefined, scope)).rejects.toThrow(
    'session_maintenance_source_scope_required'
  );
  expect(w.consume).toHaveBeenCalledTimes(1);
});

it.each([false, true])(
  'permits the same owner automation continuation without rewriting original identity (native=%s)',
  async (native) => {
    const w = await continuationWorld(native);
    const original = structuredClone(w.sourceRun);
    expect(await w.read()).toEqual([w.entry]);
    const [context] = w.consume.mock.calls[0]!;
    expect(context.sourceRun.input.principal!.source).toBe('trusted-local');
    expect(context.accessRun.input.principal!.source).toBe('automation');
    expect(context.sourceRun).toEqual(original);
    expect(w.sourceRun).toEqual(original);
  }
);

it.each(['subject', 'tenant', 'workspace', 'owner', 'device', 'proof', 'missing-proof'] as const)(
  'rejects changed original %s even when its own binding is consistent',
  async (changed) => {
    const w = await continuationWorld();
    let principal = w.sourceRun.input.principal!;
    const auth = principal.localOwnerAuthentication!;
    if (changed === 'subject') principal = { ...principal, subject: { kind: 'user', id: 'other' } };
    if (changed === 'tenant') principal = { ...principal, tenantId: 'other' };
    if (changed === 'workspace') principal = { ...principal, workspaceId: 'other' };
    if (changed === 'owner')
      principal = { ...principal, localOwnerAuthentication: { ...auth, ownerId: newEntityId() } };
    if (changed === 'device')
      principal = { ...principal, localOwnerAuthentication: { ...auth, deviceId: newEntityId() } };
    if (changed === 'proof')
      principal = {
        ...principal,
        localOwnerAuthentication: { ...auth, proof: { ...auth.proof, channel: 'loopback' } }
      };
    if (changed === 'missing-proof') {
      const { localOwnerAuthentication: _proof, ...withoutProof } = principal;
      principal = withoutProof;
    }
    bindPrincipal(w.sourceRun, principal);
    await expect(w.read()).rejects.toThrow();
    expect(w.consume).not.toHaveBeenCalled();
  }
);

it.each(['original', 'current'] as const)(
  'requires the %s principal to exactly match its own binding',
  async (side) => {
    const w = await continuationWorld();
    const run = side === 'original' ? w.sourceRun : w.run;
    run.binding = {
      ...run.binding!,
      principal: { ...run.input.principal!, source: 'http-session' }
    };
    await expect(w.read()).rejects.toThrow();
    expect(w.consume).not.toHaveBeenCalled();
  }
);

it.each(['original', 'current', 'both'] as const)(
  'does not extend local history authorization to %s peer access',
  async (side) => {
    const w = await continuationWorld();
    const peerAccess = {
      pairingId: newEntityId(),
      grantId: newEntityId(),
      revision: 1,
      deviceId: newEntityId(),
      sessionId: 'session'
    };
    for (const run of side === 'both'
      ? [w.sourceRun, w.run]
      : [side === 'original' ? w.sourceRun : w.run])
      bindPrincipal(run, { ...run.input.principal!, peerAccess });
    await expect(w.read()).rejects.toThrow();
    expect(w.consume).not.toHaveBeenCalled();
  }
);

it.each([false, true])(
  'passes original Data source facts and the current reading run separately (native=%s)',
  async (native) => {
    const w = await world(native);
    expect(await w.read()).toEqual([w.entry]);
    expect(w.consume).toHaveBeenCalledTimes(1);
    const [context, material] = w.consume.mock.calls[0]!;
    expect(context.accessRun.id).toBe('current');
    expect(context.sourceRun.id).toBe('previous');
    expect(context.sourceRun.status).toBe('succeeded');
    expect(context.sourceRun.binding).toEqual(w.sourceRun.binding);
    expect(context.entry).toEqual(w.entry);
    expect(material).toMatchObject({
      tool: 'data.read',
      args: w.args,
      sources: [w.source],
      receipt: w.receipt
    });
    expect(context.sourceScope.active).toBe(false);
  }
);

it('requires the original reader scope before consulting the ledger or Data owner', async () => {
  const w = await world();
  await expect(w.authorize(w.run, [w.entry])).rejects.toThrow(
    'session_evidence_source_scope_required'
  );
  expect(w.runs.readToolEvidence).not.toHaveBeenCalled();
  expect(w.consume).not.toHaveBeenCalled();
});

it.each(['arguments', 'result', 'tool'] as const)(
  'rejects historical %s divergence before source consumption',
  async (part) => {
    const w = await world();
    if (part === 'tool') w.receipt.tool = 'data.query';
    else w.receipt[part] = { content: '{}', encoding: 'stored-json' };
    await expect(w.read()).rejects.toThrow('data_history_receipt_changed');
    expect(w.consume).not.toHaveBeenCalled();
  }
);

it.each(['tenant', 'workspace', 'session', 'principal', 'binding'] as const)(
  'refuses a different original %s before Data consumption',
  async (changed) => {
    const w = await world();
    if (changed === 'tenant') w.sourceRun.tenantId = 'other';
    if (changed === 'workspace') w.sourceRun.workspaceId = 'other';
    if (changed === 'session') w.sourceRun.input.sessionContext!.sessionId = 'other';
    if (changed === 'principal')
      w.sourceRun.input.principal = {
        ...w.sourceRun.input.principal!,
        subject: { kind: 'user', id: 'other' }
      };
    if (changed === 'binding') w.sourceRun.binding!.tools = [];
    await expect(w.read()).rejects.toThrow('data_history_origin_denied');
    expect(w.consume).not.toHaveBeenCalled();
  }
);

it('propagates current Data source revocation and permits restoration with the original receipt', async () => {
  const w = await world(true);
  w.consume.mockRejectedValueOnce(new Error('original_data_revoked'));
  await expect(w.read()).rejects.toThrow('original_data_revoked');
  expect(await w.read()).toEqual([w.entry]);
  expect(w.consume.mock.calls[1]![1].receipt).toEqual(w.receipt);
});

it.each(['source-run', 'receipt', 'context'] as const)(
  'refuses %s mutation during original source consumption',
  async (changed) => {
    const w = await world(true);
    w.consume.mockImplementation(async (context, material) => {
      if (changed === 'source-run') w.sourceRun.binding!.tools = [];
      if (changed === 'receipt') w.receipt.result.content = '{}';
      if (changed === 'context') Object.assign(material.receipt.result, { content: '{}' });
    });
    await expect(w.read()).rejects.toThrow('data_history_source_changed');
  }
);

it('does not consume with an original Run that changed while loading its receipt', async () => {
  const w = await world(true);
  const read = w.runs.readToolEvidence.getMockImplementation()!;
  w.runs.readToolEvidence.mockImplementation(async (...args) => {
    const result = await read(...args);
    w.sourceRun.binding!.tools = [];
    return result;
  });
  await expect(w.read()).rejects.toThrow('data_history_source_changed');
  expect(w.consume).not.toHaveBeenCalled();
});

it('rejects reuse after the original source callback closes', async () => {
  const w = await world();
  await w.read();
  const scope = w.consume.mock.calls[0]![0].sourceScope;
  await expect(w.authorize(w.run, [w.entry], undefined, [], scope)).rejects.toThrow(
    'session_evidence_source_scope_required'
  );
  expect(w.consume).toHaveBeenCalledTimes(1);
});

it('preserves cancellation after the original Data consumer awaits', async () => {
  const w = await world();
  const controller = new AbortController();
  w.consume.mockImplementation(async () => {
    controller.abort(new Error('source canceled'));
  });
  await expect(w.read(controller.signal)).rejects.toThrow('source canceled');
});

it('does not treat original Run status changes as new source authority', async () => {
  const w = await world();
  w.consume.mockImplementation(async () => {
    w.sourceRun.status = 'canceled';
  });
  expect(await w.read()).toEqual([w.entry]);
});

it.each(['history', 'maintenance'] as const)(
  'keeps canonical App receipt identity during %s business source validation',
  async (kind) => {
    const capability = `app.${newEntityId()}`;
    const resolveOperation = vi.fn(async () => 'data.read' as const);
    const w =
      kind === 'history'
        ? await world(true, capability, resolveOperation)
        : await maintenanceWorld(true, capability, resolveOperation);
    await w.read();
    expect(resolveOperation).toHaveBeenCalledWith(w.sourceRun, capability);
    const [context, material] = w.consume.mock.calls[0]!;
    expect(context.sourceRun.id).toBe(w.sourceRun.id);
    expect(material.tool).toBe('data.read');
    expect(material.receipt.tool).toBe(capability);
    expect(material.receipt.callId).toBe(w.receipt.callId);
  }
);

it.each(['history', 'maintenance'] as const)(
  'refuses canonical %s without its application source resolver',
  async (kind) => {
    const capability = `app.${newEntityId()}`;
    const w =
      kind === 'history' ? await world(true, capability) : await maintenanceWorld(true, capability);
    await expect(w.read()).rejects.toThrow('data_application_source_resolver_required');
    expect(w.consume).not.toHaveBeenCalled();
  }
);

it.each(['history', 'maintenance'] as const)(
  'rechecks canonical %s operation after the source owner awaits',
  async (kind) => {
    const capability = `app.${newEntityId()}`;
    let active = true;
    const resolveOperation = async () => (active ? ('data.read' as const) : null);
    const w =
      kind === 'history'
        ? await world(true, capability, resolveOperation)
        : await maintenanceWorld(true, capability, resolveOperation);
    w.consume.mockImplementation(async () => {
      active = false;
    });
    await expect(w.read()).rejects.toThrow('data_history_source_changed');
  }
);
