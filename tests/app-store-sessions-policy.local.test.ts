import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { configSchema } from '@keeco/config';
import { startPersonalLocal } from '../apps/api/src/local-entry.js';

// Task8 §4: the four Sessions application permissions must gate the real
// HTTP surface of the original Session authority — no ready-only shell.
// Every deny below is asserted against the live saved policy through the
// original routes; allowed paths prove the original behavior is untouched.
const DENIED = { status: 403, code: 'session_application_denied', message: '此会话权限已关闭。' };

it('enforces the four sessions application permissions on the original HTTP routes', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-sessions-policy-')),
    key = randomBytes(32);
  const config = configSchema.parse({
    identity: {
      mode: 'local-default',
      localOrigin: 'http://127.0.0.1',
      cookieName: 'isolated_sessions_policy'
    },
    personal: { dataRoot: join(root, 'data') },
    artifacts: { directory: join(root, 'attachments') },
    logging: { level: 'silent' }
  });
  const options = {
    hostProfile: 'desktop' as const,
    admissionRuns: true,
    userTerminalHome: join(root, 'home'),
    hostKey: {
      id: 'isolated',
      state: async () => 'available' as const,
      current: async () => ({ keyId: 'isolated', key }),
      historical: async () => null,
      close: async () => {}
    }
  };
  let host: Awaited<ReturnType<typeof startPersonalLocal>> | undefined;
  try {
    host = await startPersonalLocal(config, options);
    const boot = await host.owners.bootstrap({ ip: '127.0.0.1', userAgent: 'isolated' });
    const headers = {
      host: '127.0.0.1',
      origin: 'http://127.0.0.1',
      cookie: `isolated_sessions_policy=${boot.token}`
    };
    const get = (url: string) => host!.app.inject({ url, headers });
    const post = (url: string, payload: object) =>
      host!.app.inject({ method: 'POST', url, headers, payload });
    const patch = (url: string, payload: object) =>
      host!.app.inject({ method: 'PATCH', url, headers, payload });

    // ---- application policy handle -------------------------------------------------
    const rows = (await get('/api/v1/app-store/items?category=builtin-app')).json();
    const sessions = rows.find((r: { item: { name: string } }) => r.item.name === '会话与消息');
    expect(sessions, 'builtin sessions item is listed').toBeTruthy();
    const permissionPath = `/api/v1/app-store/items/${sessions.item.id}/permissions`;
    const settings = async () =>
      (
        (await get(permissionPath)).json() as {
          capabilities: {
            id: string;
            mode: string;
            settingsRevision: number;
            definitionDigest: string;
          }[];
        }
      ).capabilities;
    const setMode = async (capability: string, mode: string) => {
      const row = (await settings()).find((c) => c.id === capability)!;
      const result = await post(`${permissionPath}/mode`, {
        capability,
        mode,
        revision: row.settingsRevision,
        definitionDigest: row.definitionDigest
      });
      expect(result.statusCode, result.body).toBe(200);
    };
    const bodyOf = (response: { body: unknown }) =>
      typeof response.body === 'string' ? JSON.parse(response.body) : response.body;
    const expectDenied = async (response: { statusCode: number; body: unknown }) => {
      expect(response.statusCode).toBe(DENIED.status);
      expect(bodyOf(response)).toMatchObject({
        error: { code: DENIED.code, message: DENIED.message }
      });
    };

    // ---- baseline: one real session through the management create path -------------
    // (The isolated host has no model configured, so first-input submission is
    // honestly refused by model admission — the permission matrix below asserts
    // the application guard, which fires before that admission.)
    const project = await post('/api/v1/projects', {
      name: '会话权限验收项目',
      commandKey: 'session-policy-project'
    });
    expect(project.statusCode, project.body).toBe(200);
    const projectId = project.json().project.id as string;
    const created = await post('/api/v1/sessions', {
      commandKey: 'policy-matrix-baseline',
      projectId,
      title: '权限验收基线会话'
    });
    expect(created.statusCode, created.body).toBe(201);
    const sessionId = created.json().sessionId as string;
    expect(sessionId).toBeTruthy();
    const projectSessions = await get(`/api/v1/projects/${projectId}/sessions`);
    expect(projectSessions.statusCode).toBe(200);
    expect(projectSessions.json().sessions.map((entry: { id: string }) => entry.id)).toEqual([
      sessionId
    ]);
    const projectQuery = { queries: [{ projectIds: [projectId] }] };
    const projectPages = await post('/api/v1/projects/session-pages', projectQuery);
    expect(projectPages.statusCode).toBe(200);
    expect(projectPages.json().pages[0].sessions.map((entry: { id: string }) => entry.id)).toEqual([
      sessionId
    ]);
    const database = () => host!.runtime.context.sqliteDatabase;
    const count = async (table: string) =>
      ((await database().query(`SELECT COUNT(*) AS n FROM ${table}`)).rows[0] as { n: number }).n;

    // ---- sessions.read gates every content-bearing read surface --------------------
    await setMode('sessions.read', 'deny');
    await expectDenied(await get('/api/v1/sessions'));
    await expectDenied(await get(`/api/v1/sessions/${sessionId}`));
    await expectDenied(await get(`/api/v1/sessions/${sessionId}/events`));
    await expectDenied(await get(`/api/v1/sessions/${sessionId}/events?stream=1`));
    await expectDenied(await get(`/api/v1/sessions/${sessionId}/items`));
    await expectDenied(await get('/api/v1/session-attention'));
    await expectDenied(await get(`/api/v1/sessions/${sessionId}/plan-review`));
    await expectDenied(await get(`/api/v1/sessions/${sessionId}/fork-origin`));
    await expectDenied(await get('/api/v1/session-aliases/collaboration/not-an-id'));
    await expectDenied(
      await post(`/api/v1/sessions/${sessionId}/recovery`, {
        inputSeq: 1,
        expectedRevision: 0,
        expectedControlRevision: 0,
        expectedPolicyRevision: 0,
        expectedEventHead: 0
      })
    );
    await setMode('sessions.read', 'allow');
    expect((await get('/api/v1/sessions')).statusCode).toBe(200);
    expect((await get(`/api/v1/sessions/${sessionId}`)).statusCode).toBe(200);

    // ---- alias family keeps its ORIGINAL authority (resolver recovery) ------
    // The legacy alias route family is covered by the same original
    // authority-facts resolver as the other Session routes; with the
    // permission allowed its answers are the original ones again.
    const tenantId = (
      (await database().query('SELECT tenant_id AS t FROM sessions LIMIT 1')).rows[0] as {
        t: string;
      }
    ).t;
    // A migration-shaped owned alias resolves to the current session.
    await database().query(
      'INSERT INTO session_aliases (tenant_id, source_kind, source_id, session_id, created_at) VALUES (?,?,?,?,?)',
      [tenantId, 'collaboration', 'legacy-owned-1', sessionId, Date.now()]
    );
    const resolved = await get('/api/v1/session-aliases/collaboration/legacy-owned-1');
    expect(resolved.statusCode, resolved.body).toBe(200);
    expect(resolved.json()).toEqual({ sessionId });
    // Unknown alias is the original not-found, not an authority failure.
    const unknown = await get('/api/v1/session-aliases/collaboration/never-seen');
    expect(unknown.statusCode).toBe(404);
    expect(unknown.json().error?.code).toBe('session_not_found');
    // Invalid source kind keeps the original validation refusal.
    const invalid = await get('/api/v1/session-aliases/bogus/legacy-owned-1');
    expect(invalid.statusCode).toBe(400);
    expect(invalid.json().error?.code).toBe('invalid_alias');
    // Another tenant's alias never resolves (original isolation).
    await database().query(
      'INSERT INTO session_aliases (tenant_id, source_kind, source_id, session_id, created_at) VALUES (?,?,?,?,?)',
      ['00000000-0000-0000-0000-000000000000', 'collaboration', 'foreign-1', sessionId, Date.now()]
    );
    const foreign = await get('/api/v1/session-aliases/collaboration/foreign-1');
    expect(foreign.statusCode).toBe(404);
    expect(foreign.json().error?.code).toBe('session_not_found');
    // Deny still fences the alias disclosure, and allow restores it.
    await setMode('sessions.read', 'deny');
    await expectDenied(await get(`/api/v1/projects/${projectId}/sessions`));
    await expectDenied(await post('/api/v1/projects/session-pages', projectQuery));
    expect((await get(`/api/v1/projects/${projectId}`)).statusCode).toBe(200);
    await expectDenied(await get('/api/v1/session-aliases/collaboration/legacy-owned-1'));
    await setMode('sessions.read', 'allow');
    expect((await get('/api/v1/session-aliases/collaboration/legacy-owned-1')).statusCode).toBe(
      200
    );
    const restoredProjectPages = await post('/api/v1/projects/session-pages', projectQuery);
    expect(restoredProjectPages.statusCode).toBe(200);
    expect(
      restoredProjectPages.json().pages[0].sessions.map((entry: { id: string }) => entry.id)
    ).toEqual([sessionId]);

    // ---- sessions.create: management create and first-input create ------------------
    await setMode('sessions.create', 'deny');
    await expectDenied(
      await post('/api/v1/sessions', { commandKey: 'policy-deny-create', title: '不应创建' })
    );
    // Draft allocation is the owner-scoped recovery primitive (D5): still works.
    const draft2 = await post('/api/v1/session-drafts', {});
    expect(draft2.statusCode, draft2.body).toBe(201);
    await expectDenied(
      await post('/api/v1/session-inputs', {
        submissionToken: draft2.json().submissionToken,
        kind: 'advance',
        text: '不应在拒绝建会时通过首条输入建会。'
      })
    );
    expect(await count('sessions')).toBe(1);
    // An input into the EXISTING session is send, not create: under
    // create-deny (send still allowed) the honest original result is the
    // missing-model admission refusal — exactly that, and no execution.
    const runsBefore = await count('agent_runs');
    expect(runsBefore).toBe(0);
    const draft3 = await post('/api/v1/session-drafts', {});
    const existing = await post('/api/v1/session-inputs', {
      submissionToken: draft3.json().submissionToken,
      sessionId,
      kind: 'advance',
      text: '既有会话内的输入只需要发送权限。'
    });
    expect(existing.statusCode, existing.body).toBe(422);
    expect(bodyOf(existing)).toMatchObject({
      error: { code: 'model_admission_refused', message: 'model_unavailable' }
    });
    expect(await count('agent_runs')).toBe(0);
    await setMode('sessions.create', 'allow');
    expect(await count('sessions')).toBe(1);

    // ---- sessions.send: submits and continue; stop keeps its own authority (D3) -----
    const detail = (await get(`/api/v1/sessions/${sessionId}`)).json();
    const controlRevision = detail.session.controlRevision as number;
    await setMode('sessions.send', 'deny');
    const draft4 = await post('/api/v1/session-drafts', {});
    await expectDenied(
      await post('/api/v1/session-inputs', {
        submissionToken: draft4.json().submissionToken,
        sessionId,
        kind: 'advance',
        text: '拒绝发送时不得提交。'
      })
    );
    // Own submission token stays a read-only result surface (D5): this draft
    // was allocated but never consumed, so the honest answer is pending.
    const status = await get(`/api/v1/session-submissions/${draft2.json().submissionToken}`);
    expect(status.statusCode, status.body).toBe(200);
    expect(status.json().status).toBe('pending');
    // stop is NOT gated by send: revoking send must not trap the conversation.
    const stop = await post(`/api/v1/sessions/${sessionId}/controls`, {
      action: 'stop',
      controlToken: `stop-owner-policy-${sessionId}-${controlRevision}`,
      expectedControlRevision: controlRevision
    });
    expect(stop.statusCode, stop.body).toBe(202);
    expect(stop.json().ok).toBe(true);
    expect(['stopped', 'stopping', 'target_settled']).toContain(stop.json().outcome);
    const stoppedRevision = stop.json().controlRevision as number;
    // Nor by read+send together: the emergency exit keeps its own authority
    // even when every content permission is off. The current control
    // revision comes from the previous ORIGINAL stop receipt, so no
    // protected read is needed — this is an actual successful stop, not a
    // not-denied proxy.
    await setMode('sessions.read', 'deny');
    const stopAllDenied = await post(`/api/v1/sessions/${sessionId}/controls`, {
      action: 'stop',
      controlToken: `stop-owner-policy2-${sessionId}-${stoppedRevision}`,
      expectedControlRevision: stoppedRevision
    });
    expect(stopAllDenied.statusCode, stopAllDenied.body).toBe(202);
    expect(stopAllDenied.json().ok).toBe(true);
    expect(['stopped', 'stopping', 'target_settled']).toContain(stopAllDenied.json().outcome);
    const fullyDeniedRevision = stopAllDenied.json().controlRevision as number;
    // continue stays new visible work: denied even after a successful stop.
    await expectDenied(
      await post(`/api/v1/sessions/${sessionId}/controls`, {
        action: 'continue',
        controlToken: `continue-owner-policy-${sessionId}-${fullyDeniedRevision}`,
        expectedControlRevision: fullyDeniedRevision
      })
    );
    // Separate CAS fact: a STALE revision still gets the ORIGINAL
    // concurrency fence (409, not the application denial) — the request
    // reached the original control authority, not the application guard.
    const staleStop = await post(`/api/v1/sessions/${sessionId}/controls`, {
      action: 'stop',
      controlToken: `stop-owner-policy3-${sessionId}-${stoppedRevision}`,
      expectedControlRevision: stoppedRevision
    });
    expect(staleStop.statusCode).toBe(409);
    expect(staleStop.json().error?.code).toBe('control_revision_conflict');
    expect(staleStop.json().error?.code).not.toBe(DENIED.code);
    expect(staleStop.json().error?.controlRevision).toBe(fullyDeniedRevision);
    expect(Object.keys(staleStop.json().error).sort()).toEqual([
      'code',
      'controlRevision',
      'message',
      'requestId'
    ]);
    // Retry is a new explicit cancellation, retaining the original target scope.
    const recoveredStop = await post(`/api/v1/sessions/${sessionId}/controls`, {
      action: 'stop',
      scope: 'run',
      controlToken: `stop-recovered-${sessionId}-${fullyDeniedRevision}`,
      expectedControlRevision: staleStop.json().error.controlRevision
    });
    expect(recoveredStop.statusCode, recoveredStop.body).toBe(202);
    await expectDenied(await get(`/api/v1/sessions/${sessionId}`));
    await setMode('sessions.read', 'allow');
    // continue is new visible work: gated by send once read is restored.
    await setMode('sessions.send', 'deny');
    await expectDenied(
      await post(`/api/v1/sessions/${sessionId}/controls`, {
        action: 'continue',
        controlToken: `continue-owner-policy2-${sessionId}-${fullyDeniedRevision}`,
        expectedControlRevision: fullyDeniedRevision
      })
    );
    await setMode('sessions.send', 'allow');

    // ---- sessions.manage: rename and archive ----------------------------------------
    await setMode('sessions.manage', 'deny');
    await expectDenied(
      await patch(`/api/v1/sessions/${sessionId}`, {
        title: '不应重命名',
        expectedRevision: detail.session.revision
      })
    );
    await expectDenied(
      await patch(`/api/v1/sessions/${sessionId}`, {
        archive: true,
        expectedRevision: detail.session.revision
      })
    );
    await setMode('sessions.manage', 'allow');
    const renamed = await patch(`/api/v1/sessions/${sessionId}`, {
      title: '权限验收会话',
      expectedRevision: detail.session.revision
    });
    expect(renamed.statusCode, renamed.body).toBe(200);
    expect(renamed.json().title).toBe('权限验收会话');

    // Deny never manufactured sessions: exactly the one created while allowed.
    expect(await count('sessions')).toBe(1);
  } finally {
    // Root removal must happen even when close() itself fails; original errors propagate.
    try {
      await host?.close();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }
}, 120_000);
