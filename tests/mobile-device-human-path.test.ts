// Real isolated SQLite owners, installation/declarations/policies and resource leases.
// The native protocol fixture is NOT Binder, device, model or performance validation.
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomBytes } from 'node:crypto';
import { expect, it } from 'vitest';
import { SqliteDatabase } from '@keeco/storage';
import { SqliteRunStore } from '@keeco/agent-runtime';
import { newEntityId } from '@keeco/ids';
import { ensureTestLocalOwner } from './helpers/local-owner.js';
import { CapabilityPermissions } from '../packages/execution-plane/src/capability-permissions-core.js';
import { SqliteCapabilityPermissionStorage } from '../packages/execution-plane/src/capability-permissions-sqlite.js';
import { SystemCapabilityCatalog } from '../packages/execution-plane/src/system-capability-catalog.js';
import {
  openTrustedDeviceExecution,
  deviceCapabilityDefinitions
} from '../apps/mobile/host/trusted-device-execution-entries.js';
import { openTrustedDeviceApplication } from '../apps/mobile/host/trusted-device-application.js';
import {
  deviceExecutionRequestSchema,
  type DeviceExecutionRequest
} from '../apps/mobile/src/trusted-device-execution.js';

async function fixture(readOnly = false) {
  const root = await mkdtemp(join(tmpdir(), 'keeco-device-human-'));
  const db = await SqliteDatabase.open(join(root, 'owner.sqlite'));
  const local = await ensureTestLocalOwner(db);
  let owner = {
    ...local,
    accountLinks: [],
    scope: { userId: local.userId, tenantId: local.tenantId, status: 'active' as const }
  };
  const runs = await SqliteRunStore.open(db);
  const catalog = new SystemCapabilityCatalog();
  catalog.register(deviceCapabilityDefinitions);
  const permissions = new CapabilityPermissions(
    await SqliteCapabilityPermissionStorage.open(db, runs),
    catalog.list
  );
  let sink = (_raw: string) => {},
    sequence = 0,
    incarnation = 'protocol-fixture-1';
  const requests: DeviceExecutionRequest[] = [];
  const queryRequests: unknown[] = [];
  let osReady = true;
  let corruptOpen = false;
  let beforeReply: (() => Promise<void>) | undefined;
  const options: Parameters<typeof openTrustedDeviceExecution>[0] = {
    // Only the mobile driver's actual contract. No Node AsyncLocalStorage/commit helpers.
    driver: {
      path: db.path,
      beforeClose: db.beforeClose.bind(db),
      query: db.query.bind(db),
      transaction: db.transaction.bind(db),
      coordinate: db.coordinate.bind(db),
      migrate: db.migrate.bind(db),
      close: async () => {}
    },
    runs,
    permissions,
    resolve: async () => owner,
    active: () => true,
    randomToken: () => randomBytes(32).toString('base64url'),
    validateObservation: async () => {},
    facility: {
      describe: () =>
        JSON.stringify({
          abi: 1,
          backend: 'shizuku-shell',
          readQueries: readOnly && osReady,
          incarnation,
          capabilities: {
            protocolVersion: { major: 1, minor: 0 },
            providerId: 'android-device',
            providerVersion: '1.0.0',
            surfaceKinds: ['mobile-screen'],
            observationModes: ['image'],
            actions: ['activate'],
            executionModes: ['foreground'],
            backgroundActions: [],
            viewTransports: ['native-frame'],
            fileTransfer: { upload: false, download: false },
            inputModalities: ['touch'],
            platform: { os: 'android', arch: 'arm64' },
            permissionStates: [],
            available: !readOnly
          }
        }),
      control: () =>
        JSON.stringify({
          state: osReady ? 'ready' : 'revoked',
          incarnation,
          readQueries: osReady,
          stopConfirmed: false
        }),
      subscribe: (listener) => {
        sink = listener;
        return () => {};
      },
      cancel: () => {},
      submit: (raw) => {
        if (JSON.parse(raw).operation === 'query') {
          const request = JSON.parse(raw);
          queryRequests.push(request);
          const handle = ++sequence;
          queueMicrotask(async () => {
            await beforeReply?.();
            sink(
              JSON.stringify({
                kind: 'result',
                handle,
                incarnation: request.incarnation,
                value:
                  request.query.kind === 'system-info'
                    ? { kind: 'system-info', sdk: 36, release: '16', securityPatch: '2026-10-01' }
                    : {
                        kind: 'package-info',
                        packages: request.query.packages.map((packageName: string) => ({
                          packageName,
                          found: false
                        }))
                      }
              })
            );
          });
          return handle;
        }
        const request = deviceExecutionRequestSchema.parse(JSON.parse(raw));
        requests.push(request);
        const handle = ++sequence;
        queueMicrotask(async () => {
          await beforeReply?.();
          let value: unknown;
          if (request.operation === 'open')
            value = { binding: corruptOpen ? {} : request.binding, handleRef: 'primary' };
          else if (request.operation === 'close')
            value = {
              resourceId: request.binding.resourceId,
              activationId: request.binding.activationId,
              reason: request.reason,
              cleanedUp: true,
              leftovers: []
            };
          else if (request.operation === 'human-act')
            value = {
              operationId: request.envelope.operationId,
              execution: 'completed',
              effect: 'possible',
              verification: 'not_checked',
              attachmentIds: []
            };
          else if (request.operation === 'human-observe')
            value = {
              observationId: newEntityId(),
              resourceId: request.binding.resourceId,
              activationId: request.binding.activationId,
              generation: request.binding.generation,
              capturedAt: new Date().toISOString(),
              revision: 1,
              targetRef: 'screen',
              truncated: false,
              parts: [
                {
                  mode: 'image',
                  attachmentRef: newEntityId(),
                  frameRef: 'frame-1',
                  mimeType: 'image/png',
                  byteSize: 100,
                  widthPx: 100,
                  heightPx: 100,
                  transform: {
                    transformRevision: 1,
                    origin: { x: 0, y: 0 },
                    scale: 1,
                    rotation: '0',
                    capturedWidthPx: 100,
                    capturedHeightPx: 100,
                    logicalWidth: 100,
                    logicalHeight: 100
                  }
                }
              ]
            };
          sink(JSON.stringify({ kind: 'result', incarnation, handle, value }));
        });
        return handle;
      }
    }
  };
  const host = await openTrustedDeviceExecution(options);
  return {
    host,
    db,
    owner,
    permissions,
    requests,
    queryRequests,
    revokeOs: () => {
      osReady = false;
    },
    corruptOpen: () => {
      corruptOpen = true;
    },
    catalog,
    reopenApplication: async () =>
      openTrustedDeviceApplication({
        ...options,
        permissions: new CapabilityPermissions(
          await SqliteCapabilityPermissionStorage.open(db, runs),
          catalog.list
        )
      }),
    call: (name: string, args: unknown = null) =>
      host.entries.get(`device.execution.${name}`)!(args),
    beforeReply: (f: () => Promise<void>) => {
      beforeReply = f;
    },
    restart: () => {
      incarnation = 'protocol-fixture-2';
    },
    changeOwner: () => {
      owner = { ...owner, ownerId: newEntityId() };
    },
    async close() {
      beforeReply = undefined;
      await host.close();
      await db.close();
      await rm(root, { recursive: true, force: true });
    }
  };
}

it('prepares the original installed application and runs a direct human action without creating a Run', async () => {
  const f = await fixture();
  try {
    const opened = (await f.call('open', { appRef: 'org.example.test' })) as { resourceId: string };
    expect(opened.resourceId).toBeTruthy();
    const observation = (await f.call('observe', {
      resourceId: opened.resourceId,
      request: { modes: ['image'] }
    })) as { observationId: string };
    const action = {
      kind: 'activate',
      target: { observationId: observation.observationId, targetRef: 'screen', revision: 1 }
    };
    const args = { resourceId: opened.resourceId, requestKey: 'tap-one', action };
    expect(await f.call('act', args)).toMatchObject({
      receipt: { execution: 'completed', effect: 'possible', verification: 'not_checked' }
    });
    await expect(f.call('act', args)).rejects.toThrow('already_submitted');
    expect((await f.db.query('SELECT id FROM agent_runs')).rows).toHaveLength(0);
    expect((await f.db.query('SELECT id FROM store_installations')).rows).toHaveLength(1);
    expect(f.requests.find((r) => r.operation === 'human-act')).not.toHaveProperty(
      'envelope.runId'
    );
    expect(await f.call('close', { resourceId: opened.resourceId })).toMatchObject({
      status: 'closed'
    });
  } finally {
    await f.close();
  }
});

it('blocks a changed application policy at publication while retaining cleanup', async () => {
  const f = await fixture();
  try {
    const opened = (await f.call('open', { appRef: 'org.example.test' })) as { resourceId: string };
    f.beforeReply(async () => {
      await f.permissions.setEnabled(
        f.owner.userId,
        'computer.observe',
        false,
        0,
        f.permissions.applicationPolicyKey('computer.observe')
      );
    });
    await expect(
      f.call('observe', { resourceId: opened.resourceId, request: { modes: ['image'] } })
    ).rejects.toThrow('权限已关闭');
    expect(f.requests.filter((r) => r.operation === 'human-observe')).toHaveLength(1);
  } finally {
    await f.close();
  }
});

it('rejects injected authority fields, native restarts and changed owners', async () => {
  const f = await fixture();
  try {
    await expect(
      f.call('open', { appRef: 'org.example.test', runId: newEntityId() })
    ).rejects.toThrow();
    await f.call('open', { appRef: 'org.example.test' });
    f.restart();
    expect(await f.call('describe')).toMatchObject({ available: false });
    f.changeOwner();
    await expect(f.call('open', { appRef: 'org.example.test' })).rejects.toThrow(
      'authority_changed'
    );
  } finally {
    await f.close();
  }
});

it('binds mobile application declarations to the real native-call writer and installed revision', async () => {
  const f = await fixture();
  try {
    await f.call('describe');
    const { SqliteAuthorityCeilingSource } = await import('@keeco/identity');
    const { buildExecutionBinding } = await import('@keeco/agent-runtime');
    const { SqliteRunLedgerPort } = await import('@keeco/plugin-platform');
    const proof = await (
      await SqliteAuthorityCeilingSource.open(f.db)
    ).ceiling({
      subject: { kind: 'local-owner', ownerId: f.owner.ownerId },
      workspaceId: 'personal'
    });
    if (!proof.ok) throw new Error('proof unavailable');
    const principal = {
      tenantId: f.owner.tenantId,
      workspaceId: 'personal',
      subject: { kind: 'user' as const, id: f.owner.userId },
      source: 'trusted-local' as const,
      delegatedBy: null,
      localOwnerAuthentication: proof.facts.localOwnerAuthentication!
    };
    const budget = { maxCalls: 10, maxAttemptsPerCall: 1, runDeadlineMs: 60_000 };
    const capability = 'computer.open';
    const binding = buildExecutionBinding({
      principal,
      agent: null,
      model: null,
      skills: [],
      budget,
      tools: [{ capability, capabilityVersion: '1.0.0', plugin: null, operations: [] }],
      targetRequirements: { networkPolicy: null, deploymentTarget: null, sandboxProvider: null },
      compilerVersion: 'execution-binding-compiler/v1'
    });
    const runs = await SqliteRunStore.open(f.db),
      runId = newEntityId();
    await runs.submitRun({
      runId,
      taskId: newEntityId(),
      tenantId: f.owner.tenantId,
      workspaceId: 'personal',
      authority: 'isolated',
      idempotencyKey: runId,
      idempotencyDigest: runId,
      prompt: '',
      tools: [capability],
      budget,
      binding,
      principal,
      history: null,
      executionKind: 'harness',
      approvalMode: 'full_access',
      now: new Date()
    });
    const ledger = new SqliteRunLedgerPort(f.db),
      runtimeSessionId = newEntityId();
    expect(
      (
        await ledger.claimQueuedRun({
          runId,
          runtimeSessionId,
          tenantId: f.owner.tenantId,
          workspaceId: 'personal',
          conversationId: newEntityId(),
          publicationId: 'isolated',
          generationId: 'isolated',
          createdAt: new Date().toISOString()
        })
      ).claimed
    ).toBe(true);
    const ownership = (await ledger.resolveRunForSession(runtimeSessionId))!;
    const run = (await runs.getRun(runId))!;
    const reference = {
      kind: 'native-tool-preparation' as const,
      runId,
      runtimeSessionId,
      writerFence: ownership.writerFence,
      callId: 'tool:device-open',
      generation: run.leaseGeneration,
      bindingDigest: binding.closureDigest
    };
    const definition = f.catalog.list().find((entry) => entry.id === capability)!;
    const args = { appRef: 'org.example.test' },
      offer = (await f.permissions.offer(run, capability, args))!;
    const declarations = f.host.application.declarations;
    await expect(
      declarations.declare({ ...reference, writerFence: 'wrong' }, run, definition, args, offer)
    ).rejects.toThrow();
    await declarations.declare(reference, run, definition, args, offer);
    expect(await declarations.matches(run, capability, args, offer, reference.callId)).toBe(true);
    expect(
      await declarations.matches(
        run,
        capability,
        { appRef: 'org.other.app' },
        offer,
        reference.callId
      )
    ).toBe(false);
    const scope = await f.host.application.current();
    const actor = { kind: 'local-owner' as const, id: f.owner.ownerId };
    const installation = (await f.host.application.installations.get(actor, scope.installationId))!;
    const item = (await f.host.application.catalog.getItem(actor, installation.itemId))!;
    await f.host.application.catalog.revokeVersion(
      actor,
      item.id,
      scope.versionId,
      item.head.revision
    );
    await expect(f.host.application.current()).rejects.toThrow('not_admitted');
    await expect(
      declarations.matches(run, capability, args, offer, reference.callId)
    ).rejects.toThrow('not_admitted');
  } finally {
    await f.close();
  }
});

it('refuses a second physical display open before any native side effect', async () => {
  const f = await fixture();
  try {
    await f.call('open', { appRef: 'org.example.first' });
    await expect(f.call('open', { appRef: 'org.example.second' })).rejects.toThrow();
    expect(f.requests.filter((request) => request.operation === 'open')).toHaveLength(1);
  } finally {
    await f.close();
  }
});

it('keeps the installed version usable after publication withdrawal and host recreation', async () => {
  const f = await fixture();
  try {
    await f.call('describe');
    const expected = await f.host.application.current();
    const actor = { kind: 'local-owner' as const, id: f.owner.ownerId };
    const installation = (await f.host.application.installations.get(
      actor,
      expected.installationId
    ))!;
    const item = (await f.host.application.catalog.getItem(actor, installation.itemId))!;
    await f.host.application.catalog.withdraw(actor, item.id, item.head.revision);
    const reopened = await f.reopenApplication();
    expect(await reopened.current()).toEqual(expected);
  } finally {
    await f.close();
  }
});

it('revalidates after suspension and requires a new explicit operation on resume', async () => {
  const f = await fixture();
  try {
    const first = (await f.call('open', { appRef: 'org.example.test' })) as { resourceId: string };
    await f.host.suspend();
    expect(f.requests.at(-1)?.operation).toBe('close');
    await f.host.resume();
    expect(f.requests.filter((request) => request.operation === 'open')).toHaveLength(1);
    const next = (await f.call('open', { appRef: 'org.example.test' })) as { resourceId: string };
    expect(next.resourceId).not.toBe(first.resourceId);
  } finally {
    await f.close();
  }
});

it('admits direct device intent through the shared mobile bridge contract but rejects forged authority', async () => {
  const { validateMobileNativeOperationPayload } =
    await import('../packages/contracts/src/mobile-native-bridge.js');
  expect(
    validateMobileNativeOperationPayload('device.execution.open', { appRef: 'org.example.test' })
  ).toMatchObject({ ok: true });
  expect(
    validateMobileNativeOperationPayload('device.execution.open', {
      appRef: 'org.example.test',
      ownerId: newEntityId()
    })
  ).toMatchObject({ ok: false });
});

it('returns a transport-safe quarantine result when native open evidence is invalid', async () => {
  const f = await fixture();
  try {
    f.corruptOpen();
    const result = await f.call('open', { appRef: 'org.example.test' });
    expect(result).toMatchObject({ status: 'quarantined' });
    expect(() => JSON.stringify(result)).not.toThrow();
    expect(result).not.toHaveProperty('resource');
  } finally {
    await f.close();
  }
});

it('queries through the original application policy with screen operations unavailable and no Run', async () => {
  const f = await fixture(true);
  try {
    expect(await f.call('query', { kind: 'system-info' })).toMatchObject({
      kind: 'system-info',
      sdk: 36
    });
    expect(
      await f.call('query', { kind: 'package-info', packages: ['org.example.app'] })
    ).toMatchObject({ packages: [{ packageName: 'org.example.app', found: false }] });
    await expect(f.call('open', { appRef: 'org.example.app' })).rejects.toThrow();
    expect(f.requests).toHaveLength(0);
    expect((await f.db.query('SELECT count(*) AS n FROM agent_runs')).rows[0]?.n).toBe(0);
    await f.permissions.setEnabled(
      f.owner.userId,
      'computer.query',
      false,
      0,
      f.permissions.applicationPolicyKey('computer.query')
    );
    await expect(f.call('query', { kind: 'system-info' })).rejects.toThrow();
    expect(f.queryRequests).toHaveLength(2);
    expect(await f.call('disconnect', {})).toMatchObject({ stopConfirmed: false });
  } finally {
    await f.close();
  }
});

it.each(['policy', 'os', 'binder', 'owner'] as const)(
  'suppresses a query result after %s authority changes',
  async (change) => {
    const f = await fixture(true);
    try {
      f.beforeReply(async () => {
        if (change === 'policy')
          await f.permissions.setEnabled(
            f.owner.userId,
            'computer.query',
            false,
            0,
            f.permissions.applicationPolicyKey('computer.query')
          );
        if (change === 'os') f.revokeOs();
        if (change === 'binder') f.restart();
        if (change === 'owner') f.changeOwner();
      });
      await expect(f.call('query', { kind: 'system-info' })).rejects.toThrow();
      expect(f.queryRequests).toHaveLength(1);
    } finally {
      await f.close();
    }
  }
);

it('does not add computer.query to a previously fixed .1 application installation', async () => {
  const f = await fixture(true);
  try {
    const { NativeAppStoreSourceCore } =
      await import('../packages/plugins/src/composition/app-store-native-core.js');
    const { legacyDeviceApplicationDescription } =
      await import('../packages/plugins/src/composition/app-store-device-definition.js');
    const catalog = f.host.application.catalog;
    class PreviousSource extends NativeAppStoreSourceCore {
      constructor() {
        const previous = [legacyDeviceApplicationDescription()];
        super(catalog, previous, previous);
      }
    }
    const owner = { kind: 'local-owner' as const, id: f.owner.ownerId };
    const { item, version } = await new PreviousSource().initializeKey(owner, 'computer');
    const plan = await f.host.application.installations.createPlan(
      owner,
      {
        itemId: item.id,
        versionId: version.id,
        host: 'mobile',
        versionPolicy: 'fixed',
        configuration: []
      },
      { kind: 'local-device', host: 'mobile', hostId: f.owner.deviceId }
    );
    await f.host.application.installations.commit(owner, plan.id, 'previous-install');
    await expect(f.call('query', { kind: 'system-info' })).rejects.toThrow(
      'device_permission_not_declared'
    );
    expect(f.queryRequests).toHaveLength(0);
    const installed = await f.host.application.current();
    expect(installed.versionId).toBe(version.id);
  } finally {
    await f.close();
  }
});
