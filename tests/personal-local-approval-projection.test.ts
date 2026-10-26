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
    for (const [revision, mode] of ['allow', 'deny', 'ask'].entries()) {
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
      mode: 'ask',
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
      { mode: 'ask', revision: 3 }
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
      reason: 'Allow this read',
      writerFence: 'isolated-projection',
      expiresAt: new Date(Date.now() + 60000)
    });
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
              requestDigest: 'a'.repeat(64)
            })
          })
        })
      ])
    );
  } finally {
    await host?.close();
    await rm(root, { recursive: true, force: true });
  }
});
