import { bindWebTools, allowWebApplication } from './helpers/web-application-call.js';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { expect, it } from 'vitest';
import { loadConfig, configSchema } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import { newEntityId } from '@keeco/ids';
import { PgRunStore } from '@keeco/agent-runtime';
import { PgRunToolApprovalPort } from '@keeco/plugin-platform';
import {
  CapabilityPermissions,
  permissionDigest,
  createRunToolApprovalPolicy
} from '@keeco/execution-plane';
import { boundedTestDatabase, dropTestSchema } from './helpers/bounded-test-database.js';
import { buildApp } from '../apps/api/src/app.js';

it.skipIf(!existsSync(process.env.KEECO_TEST_DATABASE_CONFIG ?? '.local/test-database.yaml'))(
  'commits approval and delegation together, preserves retries, isolates executors and enforces enterprise mandatory confirmation',
  async () => {
    const loaded = await loadConfig(
      process.env.KEECO_TEST_DATABASE_CONFIG ?? '.local/test-database.yaml'
    );
    if (!loaded.database) throw new Error('Independent test database required');
    const daily = await loadConfig('config/local.yaml');
    const endpoint = (value: string) => {
      const u = new URL(value);
      return `${u.hostname.replace('localhost', '127.0.0.1')}:${u.port || 5432}${u.pathname}`;
    };
    if (daily.database)
      expect(endpoint(loaded.database.connectionString)).not.toBe(
        endpoint(daily.database.connectionString)
      );
    const schema = `permissionauthority_${newEntityId().replaceAll('-', '')}`;
    const directory = await mkdtemp(join(tmpdir(), 'keeco-permission-pg-'));
    const database = boundedTestDatabase(loaded.database, schema);
    const pool = createPool(database, () => {});
    let api: Awaited<ReturnType<typeof buildApp>> | undefined;
    try {
      await migrate(pool, resolve('migrations'), schema);
      api = await buildApp(
        configSchema.parse({
          database,
          artifacts: { directory },
          identity: { cookieName: `isolated_${schema}` },
          logging: { level: 'silent' },
          secrets: { masterKey: randomBytes(32).toString('base64') }
        })
      );
      const registered = await api.app.inject({
        method: 'POST',
        url: '/api/v1/auth/register',
        payload: { email: 'permissions@example.test', password: 'Isolated-Permission-123' }
      });
      expect(registered.statusCode, registered.body).toBe(201);
      const owner = (
        await pool.query(`SELECT u.id,u.tenant_id,m.account_id,s.id AS session_id FROM identity_users u
      JOIN identity_account_memberships m ON m.user_id=u.id JOIN identity_account_sessions s ON s.account_id=m.account_id WHERE u.email='permissions@example.test'`)
      ).rows[0];
      const auth = {
        kind: 'account-session' as const,
        accountId: owner.account_id,
        sessionId: owner.session_id
      };
      const definitions = [
        'permission.read',
        'external.codex.run',
        'organization.people.search'
      ].map((id) => ({
        id,
        capability: id,
        title: id,
        domain: id.startsWith('organization') ? '通讯录' : '文件',
        registered: true,
        sideEffect: 'none' as const,
        schema: { type: 'object' }
      }));
      const permissions = new CapabilityPermissions(pool, () => definitions);
      const principal = {
        tenantId: owner.tenant_id,
        workspaceId: 'default',
        subject: { kind: 'user' as const, id: owner.id },
        source: 'http-session' as const,
        delegatedBy: null,
        accountAuthentication: auth
      };
      const store = new PgRunStore(pool);
      const approvals = new PgRunToolApprovalPort(pool);
      const runId = newEntityId();
      await store.submitRun({
        runId,
        taskId: newEntityId(),
        tenantId: owner.tenant_id,
        workspaceId: 'default',
        authority: 'isolated-authority',
        idempotencyKey: runId,
        idempotencyDigest: runId,
        prompt: 'policy-only',
        tools: [],
        budget: { maxCalls: 10, maxAttemptsPerCall: 1, runDeadlineMs: 120000 },
        binding: null,
        principal,
        history: null,
        now: new Date(),
        approvalMode: 'on_demand'
      });
      await pool.query("UPDATE agent_runs SET status='running' WHERE id=$1", [runId]);
      const run = (await store.getRun(runId))!;
      const pending = async (callId: string) => {
        await approvals.recordPendingApproval({
          runId,
          runtimeSessionId: `session:${runId}`,
          callId,
          toolName: 'permission.read',
          argumentsDigest: 'a'.repeat(64),
          argumentsJson: '{}',
          reason: 'delegation',
          writerFence: 'isolated',
          expiresAt: new Date(Date.now() + 90000)
        });
        return (await permissions.offer((await store.getRun(runId))!, 'permission.read', {}))!;
      };
      const taskOffer = await pending('task-call');
      const task = await permissions.remember(
        run,
        'task-call',
        'a'.repeat(64),
        principal,
        permissionDigest(taskOffer),
        true
      );
      expect(
        await permissions.remember(
          run,
          'task-call',
          'a'.repeat(64),
          principal,
          permissionDigest(taskOffer),
          true
        )
      ).toEqual(task);
      expect(await permissions.allows(auth, taskOffer, run, { different: 'arguments' })).toBe(true);
      expect(await permissions.allows(auth, taskOffer, { ...run, id: newEntityId() }, {})).toBe(
        false
      );
      expect(
        await permissions.allows(
          auth,
          taskOffer,
          {
            ...run,
            binding: {
              ...run.binding,
              tools: run.binding?.tools ?? [],
              agent: { agentId: newEntityId(), installationId: newEntityId() }
            } as never
          },
          {}
        )
      ).toBe(false);
      const longOffer = await pending('long-call');
      // A real storage failure inside the transaction must leave the request pending.
      await pool.query(`CREATE FUNCTION reject_permission_event() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'isolated event failure'; END $$;
      CREATE TRIGGER reject_permission_event BEFORE INSERT ON account_capability_setting_events FOR EACH ROW EXECUTE FUNCTION reject_permission_event();`);
      await expect(
        permissions.remember(
          run,
          'long-call',
          'a'.repeat(64),
          principal,
          permissionDigest(longOffer)
        )
      ).rejects.toThrow('isolated event failure');
      expect(
        (await approvals.listApprovals(runId)).find((r) => r.callId === 'long-call')?.status
      ).toBe('pending');
      expect(
        (
          await pool.query(
            'SELECT * FROM capability_permission_decisions WHERE run_id=$1 AND call_id=$2',
            [runId, 'long-call']
          )
        ).rows
      ).toHaveLength(0);
      expect((await permissions.contexts(auth, 'permission.read')).configured).toBe(false);
      await pool.query('DROP TRIGGER reject_permission_event ON account_capability_setting_events');
      const saved = await permissions.remember(
        run,
        'long-call',
        'a'.repeat(64),
        principal,
        permissionDigest(longOffer)
      );
      expect(
        await permissions.remember(
          run,
          'long-call',
          'a'.repeat(64),
          principal,
          permissionDigest(longOffer)
        )
      ).toEqual(saved);
      expect(
        await permissions.allows(
          auth,
          (await permissions.offer(run, 'permission.read', {}))!,
          { ...run, id: newEntityId() },
          {}
        )
      ).toBe(true);
      expect((await permissions.contexts(auth, 'permission.read', 'external:codex')).mode).toBe(
        'unset'
      );
      // Revoking an older grant must not erase a later explicit setting.
      const snapshot = await permissions.snapshot(auth);
      const entry = snapshot.capabilities.find((c) => c.id === 'permission.read')!;
      await permissions.setMode(
        auth,
        {
          capability: entry.id,
          definitionDigest: entry.definitionDigest,
          revision: entry.settingsRevision
        },
        'deny'
      );
      await permissions.revoke(auth, saved.id, saved.revision);
      expect((await permissions.contexts(auth, 'permission.read')).mode).toBe('deny');
      expect(
        await permissions.offer(
          { ...run, input: { ...run.input, approvalMode: 'full_access' } },
          'permission.read',
          {}
        )
      ).toBeNull();
      const disabled = (await permissions.snapshot(auth)).capabilities.find(
        (c) => c.id === 'permission.read'
      )!;
      await permissions.setMode(
        auth,
        {
          capability: disabled.id,
          definitionDigest: disabled.definitionDigest,
          revision: disabled.settingsRevision
        },
        'unset'
      );
      await pending('refused-call');
      await permissions.reject(run, 'refused-call', 'a'.repeat(64), principal);
      expect(
        (await approvals.listApprovals(runId)).find((r) => r.callId === 'refused-call')?.status
      ).toBe('rejected');
      expect(await permissions.offer(run, 'permission.read', {})).toBeNull();
      const tenant = newEntityId(),
        member = newEntityId();
      await pool.query(
        "INSERT INTO identity_tenants(id,name,status,kind) VALUES($1,'Isolated company','active','organization')",
        [tenant]
      );
      await pool.query(
        `INSERT INTO identity_users(id,tenant_id,email,display_name,status,roles,password_hash,created_at,updated_at)
      VALUES($1,$2,'member@example.test','Isolated member','active','[]','',now(),now())`,
        [member, tenant]
      );
      await pool.query(
        'INSERT INTO identity_account_memberships(user_id,account_id,tenant_id) VALUES($1,$2,$3)',
        [member, owner.account_id, tenant]
      );
      await pool.query(
        `INSERT INTO capability_enterprise_policies(tenant_id,capability,allow_use,allow_delegation,allow_persistent,require_confirmation,updated_by)
      VALUES($1,'organization.people.search',true,true,false,true,$2)`,
        [tenant, member]
      );
      run.input.approvalMode = 'full_access';
      const policy = createRunToolApprovalPolicy(
        { getRun: async () => run },
        { waiver: async () => null },
        permissions
      );
      const args = {
        runId,
        tenantId: run.tenantId,
        capabilityId: 'organization.people.search',
        toolName: 'organization.people.search',
        arguments: {},
        sideEffect: 'none' as const,
        signal: new AbortController().signal
      };
      // An enterprise grant does not admit an unbound call. Exercise the real
      // preparation fence before the host requests the mandatory confirmation.
      const cookieHeader = registered.headers['set-cookie'];
      const cookie = (Array.isArray(cookieHeader) ? cookieHeader[0]! : String(cookieHeader)).split(
        ';'
      )[0]!;
      await allowWebApplication(pool, api.app, cookie, owner.account_id, 'directory', [
        'directory.read'
      ]);
      expect(await policy(args)).toMatchObject({
        kind: 'deny',
        reason: 'application_call_declaration_required'
      });
      await bindWebTools(pool, run, ['organization.people.search']);
      const runtimeSessionId = newEntityId(),
        writerFence = newEntityId();
      await pool.query("UPDATE agent_runs SET execution_kind='harness' WHERE id=$1", [run.id]);
      await pool.query(
        `INSERT INTO agent_session_mappings
        (run_id,runtime_session_id,tenant_id,conversation_id,publication_id,generation_id,writer_fence,lease_expires_at)
        VALUES($1,$2,$3,$4,$5,$6,$7,now()+interval '1 minute')`,
        [
          run.id,
          runtimeSessionId,
          run.tenantId,
          newEntityId(),
          newEntityId(),
          newEntityId(),
          writerFence
        ]
      );
      const prepared = {
        ...args,
        preparation: {
          kind: 'native-tool-preparation' as const,
          runId: run.id,
          callId: 'tool:people',
          runtimeSessionId,
          writerFence,
          generation: run.leaseGeneration,
          bindingDigest: run.binding!.closureDigest
        }
      };
      expect(await policy(prepared)).toMatchObject({
        kind: 'ask',
        approvalReason: 'mandatory-confirmation'
      });
      const enterprise = (await permissions.offer(run, 'organization.people.search', {}))!;
      expect(enterprise.canRemember).toBe(false);
      await pool.query(
        'UPDATE capability_enterprise_policies SET allow_delegation=false WHERE tenant_id=$1',
        [tenant]
      );
      expect(await policy(prepared)).toMatchObject({ kind: 'deny' });
    } finally {
      await api?.app.close();
      await dropTestSchema(pool, schema);
      await pool.end();
      await rm(directory, { recursive: true, force: true });
    }
  },
  90000
);
