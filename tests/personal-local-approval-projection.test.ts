import { SqliteDatabase } from '@keeco/storage';
import { SqliteRunStore } from '@keeco/agent-runtime';
import { SqliteAccountIdentityStore } from '@keeco/identity';
import { ensureTestLocalOwner } from './helpers/local-owner.js';
import { isolatedHostKey } from './helpers/isolated-host-key.js';
import {
  CapabilityPermissions,
  SqliteCapabilityPermissionStorage,
  createRunToolApprovalPolicy,
  createSessionApprovalPolicy,
  permissionDigest
} from '@keeco/execution-plane';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { configSchema } from '@keeco/config';
import { SqliteRunToolApprovalPort } from '@keeco/plugin-platform';
import { startPersonalLocal } from '../apps/api/src/local-entry.js';

it('the real local composition exposes pre-dispatch authorization in session items', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-approval-projection-'));
  let host: Awaited<ReturnType<typeof startPersonalLocal>> | undefined;
  try {
    host = await startPersonalLocal(
      configSchema.parse({
        personal: { dataRoot: join(root, 'data') },
        artifacts: { directory: join(root, 'attachments') },
        identity: {
          mode: 'local-default',
          localOrigin: 'http://127.0.0.1',
          cookieName: 'isolated_approval_projection'
        },
        logging: { level: 'silent' }
      }),
      { admissionRuns: true, hostKey: isolatedHostKey() }
    );
    const boot = await host.owners.bootstrap({
      ip: '127.0.0.1',
      userAgent: 'isolated-approval'
    });
    const headers = {
      host: '127.0.0.1',
      origin: 'http://127.0.0.1',
      cookie: `isolated_approval_projection=${boot.token}`
    };
    const identity = await host.app.inject({ url: '/api/v1/me', headers });
    expect(identity.statusCode, identity.body).toBe(200);
    const me = identity.json();
    const capabilityResponse = await host.app.inject({
      url: '/api/v1/account/capability-authorizations',
      headers
    });
    expect(capabilityResponse.statusCode).toBe(200);
    expect(capabilityResponse.json().capabilities).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'agent.capabilities',
          configured: false,
          defaultAllowed: true,
          enabled: false
        }),
        expect.objectContaining({
          id: 'session.resource.read',
          configured: false,
          defaultAllowed: false,
          enabled: false
        })
      ])
    );

    expect(
      capabilityResponse
        .json()
        .capabilities.some((entry: { id: string }) => entry.id === 'files.read')
    ).toBe(false);
    const db = host.runtime.context.sqliteDatabase;
    const resourceCapability = capabilityResponse
      .json()
      .capabilities.find((entry: { id: string }) => entry.id === 'session.resource.read');
    const setMode = (mode: string, revision: number) =>
      host!.app.inject({
        method: 'POST',
        url: '/api/v1/account/capability-settings/mode',
        headers,
        payload: {
          capability: resourceCapability.id,
          definitionDigest: resourceCapability.definitionDigest,
          mode,
          revision
        }
      });
    for (const [revision, mode] of ['allow', 'deny', 'unset'].entries()) {
      const changed = await setMode(mode, revision);
      expect(changed.statusCode, changed.body).toBe(200);
      expect(changed.json().changes[0]).toMatchObject({ mode, revision: revision + 1 });
    }
    expect((await setMode('allow', 0)).statusCode).toBe(409);
    expect((await setMode('allow', 2)).statusCode).toBe(409);
    const updated = await host.app.inject({
      url: '/api/v1/account/capability-authorizations',
      headers
    });
    expect(
      updated
        .json()
        .capabilities.find((entry: { id: string }) => entry.id === 'session.resource.read')
    ).toMatchObject({
      configured: true,
      mode: 'unset',
      enabled: false,
      settingsRevision: 3,
      authorizationContextIds: []
    });
    expect(
      (
        await db.query(
          "SELECT mode,revision FROM account_capability_setting_events WHERE capability='session.resource.read' ORDER BY revision"
        )
      ).rows
    ).toEqual([
      { mode: 'allow', revision: 1 },
      { mode: 'deny', revision: 2 },
      { mode: 'unset', revision: 3 }
    ]);
    const sessions = host.runtime.context.personalLocalSessions.store;
    const sessionId = newEntityId(),
      runId = newEntityId(),
      callId = 'approval-test-call';
    await sessions.createSession({
      sessionId,
      tenantId: me.scope.tenantId,
      workspaceId: 'default',
      ownerType: 'human',
      ownerId: me.scope.userId,
      title: 'Temporary approval',
      now: new Date()
    });
    await host.runs!.store.submitRun({
      runId,
      taskId: newEntityId(),
      tenantId: me.scope.tenantId,
      workspaceId: 'default',
      authority: 'isolated-test',
      idempotencyKey: runId,
      idempotencyDigest: runId,
      prompt: 'Read selected session resource',
      tools: [],
      budget: { maxCalls: 10, maxAttemptsPerCall: 1, runDeadlineMs: 60000 },
      binding: null,
      principal: {
        tenantId: me.scope.tenantId,
        workspaceId: 'default',
        subject: { kind: 'user', id: me.scope.userId },
        source: 'http-session',
        delegatedBy: null
      },
      history: null,
      now: new Date()
    });
    await db.query(
      "UPDATE agent_runs SET status='running', execution_kind='harness', run_role='root' WHERE id=?",
      [runId]
    );
    await sessions.setMainRun({ tenantId: me.scope.tenantId }, sessionId, runId);
    await new SqliteRunToolApprovalPort(db).recordPendingApproval({
      runId,
      runtimeSessionId: sessionId,
      callId,
      toolName: 'session.resource.read',
      argumentsDigest: 'a'.repeat(64),
      argumentsJson: '{"resourceId":"selected-resource","versionRef":"v1"}',
      reason: 'delegation-required',
      writerFence: 'isolated-projection',
      expiresAt: new Date(Date.now() + 60000)
    });
    const permissions = new CapabilityPermissions(
      await SqliteCapabilityPermissionStorage.open(db, host.runs!.store),
      () => [resourceCapability]
    );
    const policy = createRunToolApprovalPolicy(
      host.runs!.store,
      createSessionApprovalPolicy({ createdInSession: async () => false }),
      permissions
    );
    const input = {
      runId,
      tenantId: me.scope.tenantId,
      capabilityId: 'session.resource.read',
      toolName: 'session.resource.read',
      arguments: { resourceId: 'selected-resource', versionRef: 'v1' },
      sideEffect: 'none' as const,
      signal: new AbortController().signal
    };
    expect(await policy(input)).toMatchObject({
      kind: 'ask',
      approvalReason: 'delegation-required'
    });
    await db.query('UPDATE agent_runs SET approval_policy=? WHERE id=?', [
      JSON.stringify({
        mode: 'full_access',
        revision: 1,
        updatedBy: me.scope.userId,
        updatedAt: new Date().toISOString()
      }),
      runId
    ]);
    expect(await policy(input)).toMatchObject({ kind: 'allow' });
    expect((await setMode('deny', 3)).statusCode).toBe(200);
    expect(await policy(input)).toMatchObject({ kind: 'deny' });
    expect((await setMode('unset', 4)).statusCode).toBe(200);
    await db.query('UPDATE agent_runs SET approval_policy=? WHERE id=?', [
      JSON.stringify({
        mode: 'on_demand',
        revision: 2,
        updatedBy: me.scope.userId,
        updatedAt: new Date().toISOString()
      }),
      runId
    ]);
    expect(await policy(input)).toMatchObject({
      kind: 'ask',
      approvalReason: 'delegation-required'
    });
    const liveRun = (await host.runs!.store.getRun(runId))!;
    const offer = (await permissions.offer(liveRun, 'session.resource.read', input.arguments))!;
    expect(offer.canRemember).toBe(true);
    await expect(
      permissions.remember(
        liveRun,
        callId,
        'wrong',
        liveRun.input.principal!,
        permissionDigest(offer),
        true
      )
    ).rejects.toThrow();
    expect(await policy(input)).toMatchObject({ kind: 'ask' });
    const remembered = await permissions.remember(
      liveRun,
      callId,
      'a'.repeat(64),
      liveRun.input.principal!,
      permissionDigest(offer),
      true
    );
    expect(
      await permissions.remember(
        liveRun,
        callId,
        'a'.repeat(64),
        liveRun.input.principal!,
        permissionDigest(offer),
        true
      )
    ).toEqual(remembered);
    await expect(
      permissions.remember(
        liveRun,
        callId,
        'a'.repeat(64),
        liveRun.input.principal!,
        permissionDigest(offer),
        false
      )
    ).rejects.toThrow();
    expect(
      await policy({ ...input, arguments: { resourceId: 'another-resource', versionRef: 'v1' } })
    ).toMatchObject({
      kind: 'allow'
    });
    // Mode revision invalidates task consent; the next call must ask again.
    await db.query('UPDATE agent_runs SET approval_policy=? WHERE id=?', [
      JSON.stringify({
        mode: 'always_ask',
        revision: 3,
        updatedBy: me.scope.userId,
        updatedAt: new Date().toISOString()
      }),
      runId
    ]);
    expect(await policy(input)).toMatchObject({
      kind: 'ask',
      approvalReason: 'delegation-required'
    });
    // Restore a pending row to verify the real session projection below.
    await db.query(
      "UPDATE agent_run_tool_approvals SET status='pending',decided_at=NULL,decided_by=NULL WHERE run_id=? AND call_id=?",
      [runId, callId]
    );
    const response = await host.app.inject({ url: `/api/v1/sessions/${sessionId}/items`, headers });
    expect(response.statusCode, response.body).toBe(200);
    expect(response.json().items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          payload: expect.objectContaining({
            tool: 'session.resource.read',
            approval: expect.objectContaining({
              callId,
              status: 'pending',
              requestDigest: 'a'.repeat(64),
              reason: 'delegation-required'
            })
          })
        })
      ])
    );
    const port = new SqliteRunToolApprovalPort(db);
    await port.recordPendingApproval({
      runId,
      runtimeSessionId: sessionId,
      callId: 'long-permission',
      toolName: 'session.resource.read',
      argumentsDigest: 'b'.repeat(64),
      argumentsJson: '{}',
      reason: 'delegation',
      writerFence: 'isolated',
      expiresAt: new Date(Date.now() + 60000)
    });
    const current = (await host.runs!.store.getRun(runId))!;
    const longOffer = (await permissions.offer(current, 'session.resource.read', {}))!;
    await db.query(
      "CREATE TRIGGER reject_permission_event BEFORE INSERT ON account_capability_setting_events BEGIN SELECT RAISE(ABORT,'isolated event failure'); END"
    );
    await expect(
      permissions.remember(
        current,
        'long-permission',
        'b'.repeat(64),
        current.input.principal!,
        permissionDigest(longOffer)
      )
    ).rejects.toThrow();
    expect(
      (await port.listApprovals(runId)).find((row) => row.callId === 'long-permission')?.status
    ).toBe('pending');
    expect((await permissions.contexts(me.scope.userId, 'session.resource.read')).mode).toBe(
      'unset'
    );
    await db.query('DROP TRIGGER reject_permission_event');
    const saved = await permissions.remember(
      current,
      'long-permission',
      'b'.repeat(64),
      current.input.principal!,
      permissionDigest(longOffer)
    );
    expect(
      await permissions.remember(
        current,
        'long-permission',
        'b'.repeat(64),
        current.input.principal!,
        permissionDigest(longOffer)
      )
    ).toEqual(saved);
    const reopened = new CapabilityPermissions(
      await SqliteCapabilityPermissionStorage.open(db, host.runs!.store),
      () => [resourceCapability]
    );
    expect(
      await reopened.allows(
        me.scope.userId,
        (await reopened.offer(current, 'session.resource.read', {}))!,
        { ...current, id: newEntityId() },
        {}
      )
    ).toBe(true);
    expect((await setMode('unset', 6)).statusCode).toBe(200);
    await port.recordPendingApproval({
      runId,
      runtimeSessionId: sessionId,
      callId: 'refused-call',
      toolName: 'session.resource.read',
      argumentsDigest: 'c'.repeat(64),
      argumentsJson: '{}',
      reason: 'delegation-required',
      writerFence: 'isolated',
      expiresAt: new Date(Date.now() + 60000)
    });
    await permissions.reject(current, 'refused-call', 'c'.repeat(64), current.input.principal!);
    expect(
      (await port.listApprovals(runId)).find((row) => row.callId === 'refused-call')?.status
    ).toBe('rejected');
    expect(await reopened.offer(current, 'session.resource.read', {})).toBeNull();
    expect((await setMode('unset', 7)).statusCode).toBe(200);
    expect(await reopened.offer(current, 'session.resource.read', {})).not.toBeNull();
    const child = {
      ...current,
      id: newEntityId(),
      parentRunId: runId,
      approvalPolicy: { ...current.approvalPolicy!, mode: 'full_access' as const, revision: 1 }
    };
    const childOffer = (await reopened.offer(child, 'session.resource.read', {}))!;
    expect(await reopened.allowsTaskDelegation(child, childOffer)).toBe(false);
    await db.query('UPDATE agent_runs SET approval_policy=? WHERE id=?', [
      JSON.stringify({ ...current.approvalPolicy, mode: 'full_access', revision: 4 }),
      runId
    ]);
    expect(await reopened.allowsTaskDelegation(child, childOffer)).toBe(true);
    await db.query('UPDATE agent_runs SET approval_policy=? WHERE id=?', [
      JSON.stringify({ ...current.approvalPolicy, mode: 'on_demand', revision: 5 }),
      runId
    ]);
    expect(await reopened.allowsTaskDelegation(child, childOffer)).toBe(false);
    const automation = {
      ...child,
      parentRunId: null,
      input: {
        ...child.input,
        principal: { ...child.input.principal!, source: 'automation' as const }
      }
    };
    expect(await reopened.allowsTaskDelegation(automation, childOffer)).toBe(false);
    await db.query("UPDATE agent_runs SET status='cancelled',approval_policy=? WHERE id=?", [
      JSON.stringify({ ...current.approvalPolicy, mode: 'full_access', revision: 6 }),
      runId
    ]);
    expect(await reopened.allowsTaskDelegation(child, childOffer)).toBe(false);
    // The historical snapshot gets its own database. A fresh host has no legacy account.
    expect((await db.query('SELECT id FROM identity_accounts')).rows).toEqual([]);
    const historical = await SqliteDatabase.open(join(root, 'pre-owner.sqlite'));
    try {
      const legacy = await SqliteAccountIdentityStore.open(historical, {
        sessionTtlMs: 60000,
        rememberMeTtlMs: 60000
      });
      const previous = await legacy.localDefault({ ip: null, userAgent: null });
      const accountId = previous.login.principal.authentication.accountId;
      const migratedOwner = await ensureTestLocalOwner(historical);
      const historicalRuns = await SqliteRunStore.open(historical);
      await SqliteCapabilityPermissionStorage.open(historical, historicalRuns);
      await historical.query(
        `INSERT INTO legacy_account_capability_settings(account_id,capability,enabled,revision,mode,updated_at)
      VALUES(?,'session.resource.read',1,1,'allow',?)`,
        [accountId, new Date().toISOString()]
      );
      const installed = [{ key: `agent:${newEntityId()}`, name: 'Existing installation' }];
      const upgrade = await SqliteCapabilityPermissionStorage.open(
        historical,
        historicalRuns,
        async () => installed
      );
      await upgrade.migrateNativeExecutors();
      const authority = new CapabilityPermissions(upgrade, () => [resourceCapability]);
      expect(
        (await authority.contexts(migratedOwner.userId, 'session.resource.read', installed[0]!.key))
          .mode
      ).toBe('allow');
      expect(
        (await authority.snapshot(migratedOwner.userId, installed[0]!.key)).capabilities.find(
          (c) => c.id === 'session.resource.read'
        )?.migratedFrom
      ).toBe('account:agents');
      installed.push({ key: `agent:${newEntityId()}`, name: 'New installation' });
      await upgrade.migrateNativeExecutors();
      expect(
        (await authority.contexts(migratedOwner.userId, 'session.resource.read', installed[1]!.key))
          .mode
      ).toBe('unset');
      expect(
        (await authority.contexts(migratedOwner.userId, 'session.resource.read', 'external:codex'))
          .mode
      ).toBe('unset');
    } finally {
      await historical.close();
    }
    // The same native approval transaction stores a bounded PPT bundle, never a permanent switch.
    const pptPermissions = new CapabilityPermissions(
      await SqliteCapabilityPermissionStorage.open(db, host.runs!.store),
      () => host!.runtime.harness.capabilityCatalog.list()
    );
    await db.query("UPDATE agent_runs SET status='running',approval_policy=? WHERE id=?", [
      JSON.stringify({
        mode: 'on_demand',
        revision: 7,
        updatedBy: me.scope.userId,
        updatedAt: new Date().toISOString()
      }),
      runId
    ]);
    const pptRun = (await host.runs!.store.getRun(runId))!;
    pptRun.input.sessionContext = {
      sessionId,
      sourceInputSeq: 1,
      answeringInputSeq: 1
    } as NonNullable<typeof pptRun.input.sessionContext>;
    await db.query('UPDATE agent_runs SET input=? WHERE id=?', [
      JSON.stringify(pptRun.input),
      runId
    ]);
    const pptArgs = { arguments: { format: 'pptx', title: 'Isolated scope' } };
    const pptOffer = (await pptPermissions.offer(pptRun, 'office.create', pptArgs))!;
    expect(pptOffer.taskScope).toBeDefined();
    const approvalPort = new SqliteRunToolApprovalPort(db);
    await approvalPort.recordPendingApproval({
      runId,
      runtimeSessionId: sessionId,
      callId: 'ppt-create',
      toolName: 'office.create',
      argumentsDigest: 'd'.repeat(64),
      argumentsJson: JSON.stringify(pptArgs),
      reason: 'delegation-required',
      writerFence: 'isolated',
      expiresAt: new Date(Date.now() + 60000)
    });
    await expect(
      pptPermissions.remember(
        pptRun,
        'ppt-create',
        'd'.repeat(64),
        pptRun.input.principal!,
        'e'.repeat(64),
        true
      )
    ).rejects.toThrow();
    expect(
      (
        await db.query(
          "SELECT id FROM capability_task_delegations WHERE capability='office.create'"
        )
      ).rows
    ).toHaveLength(0);
    expect(
      (await approvalPort.listApprovals(runId)).find((a) => a.callId === 'ppt-create')!.status
    ).toBe('pending');
    const concurrent = await Promise.all(
      [1, 2, 3].map(() =>
        pptPermissions.remember(
          pptRun,
          'ppt-create',
          'd'.repeat(64),
          pptRun.input.principal!,
          permissionDigest(pptOffer),
          true
        )
      )
    );
    const taskSaved = concurrent[0]!;
    expect(concurrent.every((value) => value.id === taskSaved.id)).toBe(true);
    expect(
      await pptPermissions.remember(
        pptRun,
        'ppt-create',
        'd'.repeat(64),
        pptRun.input.principal!,
        permissionDigest(pptOffer),
        true
      )
    ).toEqual(taskSaved);
    const revocation = await host.app.inject({
      method: 'POST',
      url: `/api/v1/account/office-task-authorizations/${taskSaved.id}/revoke`,
      headers
    });
    expect(revocation.statusCode, revocation.body).toBe(200);
    await pptPermissions.remember(
      pptRun,
      'ppt-create',
      'd'.repeat(64),
      pptRun.input.principal!,
      permissionDigest(pptOffer),
      true
    );
    const savedScope = JSON.parse(
      String(
        (await db.query('SELECT scope FROM capability_task_delegations WHERE id=?', [taskSaved.id]))
          .rows[0]!.scope
      )
    );
    expect(savedScope.officeTask.revokedAt).toBeTruthy();
    expect(
      (await approvalPort.listApprovals(runId)).find((a) => a.callId === 'ppt-create')!.status
    ).toBe('approved');
    await expect(
      pptPermissions.assertCall(pptRun, 'office.create', pptArgs, 'ppt-create')
    ).rejects.toThrow('capability_permission_denied');
  } finally {
    await host?.close();
    await rm(root, { recursive: true, force: true });
  }
});
