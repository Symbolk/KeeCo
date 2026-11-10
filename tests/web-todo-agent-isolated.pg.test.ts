import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import { Context } from '@keeco/cordis';
import { newEntityId } from '@keeco/ids';
import { PgAppStoreCatalog } from '@keeco/app-store';
import { PgRunToolApprovalPort } from '@keeco/plugin-platform';
import {
  buildExecutionBinding,
  type ExecutionPrincipal,
  type BoundTool
} from '@keeco/agent-runtime';
import {
  composeExecutionWorker,
  webTodoRuntime,
  type NativeAgentTools
} from '@keeco/execution-plane';
import { pgTransaction } from '@keeco/storage';
import type { NativeToolDispatchReference } from '@keeco/contracts';
import { cloudCredentialWorld } from './helpers/cloud-credentials.js';

it('binds an account Todo to the installed Web host and consumes the original native approvals on an independent Worker', async () => {
  const w = await cloudCredentialWorld();
  let worker: Awaited<ReturnType<typeof composeExecutionWorker>> | undefined;
  try {
    const post = (url: string, payload: object, cookie = '') =>
      w.app.inject({
        method: 'POST',
        url,
        payload,
        headers: { cookie, host: 'localhost', origin: 'http://localhost' }
      });
    const signup = await post('/api/v1/auth/register', {
      email: 'agent@todos.example.test',
      password: 'Isolated-Account-Todo-2026'
    });
    expect(signup.statusCode, signup.body).toBe(201);
    const cookie = w.cookieOf(signup);
    const identity = (
      await w.pool.query<{ id: string; owner_user_id: string; tenant_id: string; session: string }>(
        `SELECT a.id,a.owner_user_id,u.tenant_id,s.id AS session FROM identity_accounts a JOIN identity_users u ON u.id=a.owner_user_id
     JOIN identity_account_sessions s ON s.account_id=a.id JOIN identity_account_credentials c ON c.account_id=a.id WHERE c.email=$1`,
        ['agent@todos.example.test']
      )
    ).rows[0]!;
    const principal: ExecutionPrincipal = {
      source: 'http-session',
      delegatedBy: null,
      subject: { kind: 'user', id: identity.owner_user_id },
      tenantId: identity.tenant_id,
      workspaceId: 'default',
      accountAuthentication: {
        kind: 'account-session',
        accountId: identity.id,
        sessionId: identity.session
      }
    };
    const installations = webTodoRuntime(w.pool, w.runtime.harness.capabilityCatalog.list, () =>
      w.runtime.context.get('personalTodos')
    ).installations;
    const create: BoundTool = {
      capability: 'todos.create',
      capabilityVersion: '1.0.0',
      plugin: null,
      operations: ['todos.create']
    };
    const read: BoundTool = { ...create, capability: 'todos.read', operations: ['todos.read'] };
    expect(await installations.bindings.resolve(principal, create)).toBeNull();
    // Ordinary authenticated startup prepares the built-in; the user never installs it.
    const visible = () =>
      w.app.inject({ method: 'GET', url: '/api/v1/personal-todos', headers: { cookie } });
    const firstViews = await Promise.all(Array.from({ length: 4 }, visible));
    for (const firstView of firstViews) expect(firstView.statusCode, firstView.body).toBe(200);
    await expect
      .poll(async () => (await installations.bindings.resolve(principal, create))?.length)
      .toBe(1);
    const sources = (await installations.bindings.resolve(principal, create))!;
    expect(await installations.bindings.resolve(principal, read)).toEqual(sources);
    const pin = sources[0]!;
    const bound = [create, read].map((tool) => ({ ...tool, applicationSources: sources }));
    const binding = buildExecutionBinding({
      principal,
      agent: null,
      model: null,
      tools: bound,
      skills: [],
      budget: { maxCalls: 10, maxAttemptsPerCall: 1, runDeadlineMs: 600000 },
      targetRequirements: { networkPolicy: null, deploymentTarget: null, sandboxProvider: null },
      compilerVersion: 'execution-binding-compiler/v1'
    });
    const store = w.runStore;
    if (!store) throw new Error('Missing API RunStore');
    const input = {
      runId: newEntityId(),
      taskId: newEntityId(),
      tenantId: principal.tenantId,
      workspaceId: principal.workspaceId,
      authority: 'test',
      idempotencyKey: newEntityId(),
      idempotencyDigest: 'isolated-account-todos',
      prompt: 'Test native ledger authorization',
      tools: bound.map((t) => t.capability),
      executionKind: 'harness' as const,
      principal,
      history: null,
      now: new Date(),
      budget: binding.budget,
      binding
    };
    const authority = w.runtime.context.executionBinding;
    await expect(
      authority.withBindingCommitGuard(
        binding,
        async () => {
          await store.submitRun(input);
          expect(await store.getRun(input.runId)).not.toBeNull();
          throw Error('late denial');
        },
        { newAdmission: true }
      )
    ).rejects.toThrow('late denial');
    expect(await store.getRun(input.runId)).toBeNull();
    await authority.withBindingCommitGuard(binding, () => store.submitRun(input), {
      newAdmission: true
    });
    await w.pool.query("UPDATE agent_runs SET status='running' WHERE id=$1", [input.runId]);
    const run = (await store.getRun(input.runId))!;
    let workerTarget: NativeAgentTools | undefined;
    worker = await composeExecutionWorker({
      context: new Context(),
      config: { ...w.config, artifacts: null },
      capabilityCatalog: w.runtime.harness.capabilityCatalog.list,
      mountCapability: async (scope, registration) => {
        const fiber = scope.plugin(registration.plugin, registration.config);
        await fiber;
        if (registration.name === '@keeco/execution-plane/native-tools')
          workerTarget = scope.nativeAgentTools.target;
        return fiber;
      }
    });
    if (!workerTarget) throw Error('Independent worker has no native tool owner');
    const resources = workerTarget;
    const runtimeSessionId = newEntityId(),
      writerFence = newEntityId();
    await w.pool.query(
      `INSERT INTO agent_session_mappings(tenant_id,conversation_id,run_id,runtime_session_id,publication_id,generation_id,writer_fence,lease_expires_at,created_at,updated_at)
      VALUES($1,$2,$3,$4,$5,$6,$7,now()+interval '3 minutes',now(),now())`,
      [
        principal.tenantId,
        newEntityId(),
        run.id,
        runtimeSessionId,
        newEntityId(),
        newEntityId(),
        writerFence
      ]
    );
    const approvals = new PgRunToolApprovalPort(w.pool);
    const dispatch = async (capability: string, args: Record<string, unknown>) => {
      const callId = newEntityId(),
        ref: NativeToolDispatchReference = {
          kind: 'native-tool',
          runId: run.id,
          callId: 'tool:' + callId,
          attemptId: newEntityId(),
          runtimeSessionId,
          writerFence,
          bindingDigest: binding.closureDigest,
          generation: run.leaseGeneration
        };
      const def = w.runtime.harness.capabilityCatalog
        .list(capability)
        .find((v) => v.id === capability)!;
      const intent = {
        executionPin: binding.tools.find((t) => t.capability === capability),
        arguments: args,
        sideEffect: def.sideEffect,
        schemaDigest:
          'sha256:' + createHash('sha256').update(JSON.stringify(def.schema)).digest('hex')
      };
      await w.pool.query(
        `INSERT INTO agent_call_correlations(run_id,call_id,attempt_id,kind,provider_or_tool,dispatch_state,intent,writer_fence) values($1,$2,$3,'tool',$4,'in-flight',$5,$6)`,
        [run.id, ref.callId, ref.attemptId, capability, intent, writerFence]
      );
      return {
        invoke: (target = resources, actual = args) =>
          target.invokeTool(capability, actual, run, undefined, { callId, native: ref }),
        approve: async () => {
          const digest = createHash('sha256').update(JSON.stringify(args)).digest('hex');
          await approvals.recordPendingApproval({
            runId: run.id,
            runtimeSessionId,
            callId,
            toolName: capability,
            argumentsDigest: digest,
            argumentsJson: JSON.stringify(args),
            reason: 'test requested approval',
            writerFence,
            expiresAt: new Date(Date.now() + 60000)
          });
          expect(
            (
              await approvals.decideApproval({
                runId: run.id,
                callId,
                requestDigest: digest,
                decision: 'approved',
                decidedBy: principal.subject.id,
                now: new Date()
              })
            ).outcome
          ).toBe('decided');
        }
      };
    };
    const open = () =>
      post('/api/v1/app-store/installations/' + pin.installationId + '/open', {}, cookie);
    expect((await open()).json()).toEqual({ path: '/?homeView=todos' });
    const first = await dispatch('todos.create', { title: 'Approved worker todo' });
    await expect(first.invoke()).rejects.toThrow();
    const itemPath = '/api/v1/app-store/items/' + pin.itemId + '/permissions';
    const setMode = async (capability: string, mode: 'allow' | 'deny') => {
      const response = await w.app.inject({ method: 'GET', url: itemPath, headers: { cookie } });
      const row = response.json().capabilities.find((r: { id: string }) => r.id === capability);
      const changed = await post(
        itemPath + '/mode',
        {
          capability,
          mode,
          revision: row.settingsRevision,
          definitionDigest: row.definitionDigest
        },
        cookie
      );
      expect(changed.statusCode, changed.body).toBe(200);
    };
    await setMode('todos.create', 'allow');
    await expect(first.invoke()).rejects.toThrow();
    await first.approve();
    await expect(first.invoke(resources, { title: 'Changed after approval' })).rejects.toThrow();
    const appOwner = { kind: 'account' as const, id: identity.id };
    const catalog = w.runtime.context.appStore.catalog;
    const item = (await catalog.getItem(appOwner, pin.itemId))!;
    const withdrawn = await catalog.withdraw(appOwner, pin.itemId, item.head.revision);
    const retries = await Promise.all(Array.from({ length: 5 }, () => first.invoke()));
    for (const retry of retries)
      expect(retry).toMatchObject({ todo: { title: 'Approved worker todo' } });
    expect((await visible()).json().todos).toHaveLength(1);
    const list = await dispatch('todos.read', {});
    await list.approve();
    // A second native owner on the API consumes the same sealed call and domain.
    expect(await list.invoke(w.runtime.context.nativeAgentTools.target)).toMatchObject({
      todos: [{ title: 'Approved worker todo' }]
    });
    await setMode('todos.read', 'deny');
    await expect(list.invoke()).rejects.toThrow();
    expect((await visible()).statusCode).toBe(403);
    const second = await dispatch('todos.create', { title: 'Must not commit' });
    await second.approve();
    let delayed: Promise<unknown> | undefined;
    // Separate pool: the approved dispatch reaches the original catalog owner after
    // revocation has the version lock. Disabling the version wins this ordering.
    await pgTransaction(w.pool, async (client) => {
      const controls = new PgAppStoreCatalog(w.pool);
      await controls.revokeVersion(appOwner, pin.itemId, pin.versionId, withdrawn.head.revision);
      delayed = expect(second.invoke()).rejects.toThrow();
      await expect
        .poll(
          async () =>
            (
              await client.query(
                `SELECT EXISTS(SELECT FROM pg_stat_activity WHERE pg_backend_pid()=ANY(pg_blocking_pids(pid))) AS waiting`
              )
            ).rows[0].waiting
        )
        .toBe(true);
    });
    await delayed;
    expect((await open()).statusCode).toBeGreaterThanOrEqual(400);
    // Restore the human setting; the revoked installed revision must still stop a fresh HTTP write.
    await setMode('todos.read', 'allow');
    expect((await visible()).statusCode).toBe(409);
    expect(
      (
        await post(
          '/api/v1/personal-todos',
          { title: 'Revoked host', commandKey: 'after-revoke' },
          cookie
        )
      ).statusCode
    ).toBe(409);
    expect((await w.pool.query('SELECT title FROM personal_todos ORDER BY title')).rows).toEqual([
      { title: 'Approved worker todo' }
    ]);
    await w.restart();
    expect((await visible()).statusCode).toBe(409);
    const restarted = webTodoRuntime(w.pool, w.runtime.harness.capabilityCatalog.list, () =>
      w.runtime.context.get('personalTodos')
    ).installations;
    expect(await restarted.bindings.resolve(principal, create)).toBeNull();
    const saved = await w.runtime.context.appStore.catalog.getVersion(
      appOwner,
      pin.itemId,
      pin.versionId
    );
    expect(saved?.revokedAt).toBeTruthy();
    expect(withdrawn.head.versionId).toBeNull();
  } finally {
    await worker?.close();
    await w.close();
  }
}, 120000);
