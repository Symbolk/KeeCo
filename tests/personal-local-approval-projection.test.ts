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
      { admissionRuns: true }
    );
    const boot = await host.accounts.localDefault({
      ip: '127.0.0.1',
      userAgent: 'isolated-approval'
    });
    const headers = {
      host: '127.0.0.1',
      origin: 'http://127.0.0.1',
      cookie: `isolated_approval_projection=${boot.login.token}`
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
          id: 'files.read',
          configured: false,
          defaultAllowed: false,
          enabled: false
        })
      ])
    );

    const db = host.runtime.context.sqliteDatabase;
    const fileCapability = capabilityResponse
      .json()
      .capabilities.find((entry: { id: string }) => entry.id === 'files.read');
    const setMode = (mode: string, revision: number) =>
      host!.app.inject({
        method: 'POST',
        url: '/api/v1/account/capability-settings/mode',
        headers,
        payload: {
          capability: fileCapability.id,
          definitionDigest: fileCapability.definitionDigest,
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
      updated.json().capabilities.find((entry: { id: string }) => entry.id === 'files.read')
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
          "SELECT mode,revision FROM account_capability_setting_events WHERE capability='files.read' ORDER BY revision"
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
      tenantId: me.tenantId,
      workspaceId: 'default',
      ownerType: 'human',
      ownerId: me.id,
      title: 'Temporary approval',
      now: new Date()
    });
    await host.runs!.store.submitRun({
      runId,
      taskId: newEntityId(),
      tenantId: me.tenantId,
      workspaceId: 'default',
      authority: 'isolated-test',
      idempotencyKey: runId,
      idempotencyDigest: runId,
      prompt: 'Read selected file',
      tools: [],
      budget: { maxCalls: 10, maxAttemptsPerCall: 1, runDeadlineMs: 60000 },
      binding: null,
      principal: {
        tenantId: me.tenantId,
        workspaceId: 'default',
        subject: { kind: 'user', id: me.id },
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
    await sessions.setMainRun({ tenantId: me.tenantId }, sessionId, runId);
    await new SqliteRunToolApprovalPort(db).recordPendingApproval({
      runId,
      runtimeSessionId: sessionId,
      callId,
      toolName: 'files.read',
      argumentsDigest: 'a'.repeat(64),
      argumentsJson: '{"id":"selected-file"}',
      reason: 'delegation-required',
      writerFence: 'isolated-projection',
      expiresAt: new Date(Date.now() + 60000)
    });
    const permissions = new CapabilityPermissions(
      await SqliteCapabilityPermissionStorage.open(db, host.runs!.store),
      () => [fileCapability]
    );
    const policy = createRunToolApprovalPolicy(
      host.runs!.store,
      createSessionApprovalPolicy({ createdInSession: async () => false }),
      permissions
    );
    const input = {
      runId,
      tenantId: me.tenantId,
      capabilityId: 'files.read',
      toolName: 'files.read',
      arguments: { id: 'selected-file' },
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
        updatedBy: me.id,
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
        updatedBy: me.id,
        updatedAt: new Date().toISOString()
      }),
      runId
    ]);
    expect(await policy(input)).toMatchObject({
      kind: 'ask',
      approvalReason: 'delegation-required'
    });
    const liveRun = (await host.runs!.store.getRun(runId))!;
    const offer = (await permissions.offer(liveRun, 'files.read', input.arguments))!;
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
    expect(await policy({ ...input, arguments: { id: 'another-file' } })).toMatchObject({
      kind: 'allow'
    });
    // Mode revision invalidates task consent; the next call must ask again.
    await db.query('UPDATE agent_runs SET approval_policy=? WHERE id=?', [
      JSON.stringify({
        mode: 'always_ask',
        revision: 3,
        updatedBy: me.id,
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
            tool: 'files.read',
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
      toolName: 'files.read',
      argumentsDigest: 'b'.repeat(64),
      argumentsJson: '{}',
      reason: 'delegation',
      writerFence: 'isolated',
      expiresAt: new Date(Date.now() + 60000)
    });
    const current = (await host.runs!.store.getRun(runId))!;
    const longOffer = (await permissions.offer(current, 'files.read', {}))!;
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
    expect((await permissions.contexts(me.id, 'files.read')).mode).toBe('unset');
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
      () => [fileCapability]
    );
    expect(
      await reopened.allows(
        me.id,
        (await reopened.offer(current, 'files.read', {}))!,
        { ...current, id: newEntityId() },
        {}
      )
    ).toBe(true);
    expect((await setMode('unset', 6)).statusCode).toBe(200);
    await port.recordPendingApproval({
      runId,
      runtimeSessionId: sessionId,
      callId: 'refused-call',
      toolName: 'files.read',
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
    expect(await reopened.offer(current, 'files.read', {})).toBeNull();
    expect((await setMode('unset', 7)).statusCode).toBe(200);
    expect(await reopened.offer(current, 'files.read', {})).not.toBeNull();
    const child = {
      ...current,
      id: newEntityId(),
      parentRunId: runId,
      approvalPolicy: { ...current.approvalPolicy!, mode: 'full_access' as const, revision: 1 }
    };
    const childOffer = (await reopened.offer(child, 'files.read', {}))!;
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
    // Replay an upgrade in this disposable database, including installation inventory.
    const accountId = (
      await db.query('SELECT id FROM identity_accounts WHERE owner_user_id=?', [me.id])
    ).rows[0]!.id;
    if (typeof accountId !== 'string') throw new Error('Fixture account was not persisted');
    await db.query(
      "DELETE FROM keeco_schema_versions WHERE domain='capability-native-executor-snapshot'"
    );
    await db.query(
      `INSERT INTO legacy_account_capability_settings(account_id,capability,enabled,revision,mode,updated_at)
      VALUES(?,'files.read',1,1,'allow',?)`,
      [accountId, new Date().toISOString()]
    );
    const installed = [{ key: `agent:${newEntityId()}`, name: 'Existing installation' }];
    const upgrade = await SqliteCapabilityPermissionStorage.open(
      db,
      host.runs!.store,
      async () => installed
    );
    await upgrade.migrateNativeExecutors();
    const authority = new CapabilityPermissions(upgrade, () => [fileCapability]);
    expect((await authority.contexts(me.id, 'files.read', installed[0]!.key)).mode).toBe('allow');
    expect(
      (await authority.snapshot(me.id, installed[0]!.key)).capabilities.find(
        (c) => c.id === 'files.read'
      )?.migratedFrom
    ).toBe('account:agents');
    installed.push({ key: `agent:${newEntityId()}`, name: 'New installation' });
    await upgrade.migrateNativeExecutors();
    expect((await authority.contexts(me.id, 'files.read', installed[1]!.key)).mode).toBe('unset');
    expect((await authority.contexts(me.id, 'files.read', 'external:codex')).mode).toBe('unset');
  } finally {
    await host?.close();
    await rm(root, { recursive: true, force: true });
  }
});
