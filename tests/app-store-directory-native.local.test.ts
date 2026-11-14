import { hostPluginBinding } from './helpers/host-plugin.js';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { configSchema } from '@keeco/config';
import { newEntityId, isEntityId } from '@keeco/ids';
import { SqliteAuthorityCeilingSource } from '@keeco/identity';
import {
  SqliteRunStore,
  PgMirroringSessionLedgerQueries,
  buildExecutionBinding
} from '@keeco/agent-runtime';
import { SqliteRunLedgerPort } from '@keeco/plugin-platform';
import { NativeAgentTools, CapabilityPermissions } from '@keeco/execution-plane';
import { createRunToolApprovalPolicyCore } from '../packages/execution-plane/src/harness/approval-core.js';
import { startPersonalLocal } from '../apps/api/src/local-entry.js';

// Real host, original native tools/approval/declaration authorities and SQLite ledger.
// Dispatch is driven explicitly; no model or automatic Harness execution is claimed.
it('enforces native contact CRUD permissions and retains original contacts across host restart', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-directory-native-'));
  const key = randomBytes(32);
  const config = configSchema.parse({
    identity: {
      mode: 'local-default',
      localOrigin: 'http://127.0.0.1',
      cookieName: 'isolated_directory_native'
    },
    personal: { dataRoot: join(root, 'data') },
    artifacts: { directory: join(root, 'attachments') },
    runtime: { workspaceId: 'personal' },
    logging: { level: 'silent' }
  });
  const options = {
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
  let native: NativeAgentTools;
  let permissions: CapabilityPermissions;
  const start = async () => {
    const natives = new Set<NativeAgentTools>();
    const authorities = new Set<CapabilityPermissions>();
    const register = NativeAgentTools.prototype.registerCapabilities;
    const attach = CapabilityPermissions.prototype.attachApplications;
    const captureNative = vi
      .spyOn(NativeAgentTools.prototype, 'registerCapabilities')
      .mockImplementation(function (this: NativeAgentTools, ...args) {
        natives.add(this);
        return register.apply(this, args);
      });
    const capturePermissions = vi
      .spyOn(CapabilityPermissions.prototype, 'attachApplications')
      .mockImplementation(function (this: CapabilityPermissions, ...args) {
        authorities.add(this);
        return attach.apply(this, args);
      });
    try {
      host = await startPersonalLocal(config, options);
    } finally {
      captureNative.mockRestore();
      capturePermissions.mockRestore();
    }
    expect(natives.size).toBe(1);
    expect(authorities.size).toBe(1);
    native = [...natives][0]!;
    permissions = [...authorities][0]!;
    await expect.poll(async () => !!(await hostPluginBinding(host!, 'directory'))).toBe(true);
  };
  try {
    await start();
    const boot = await host!.owners.bootstrap({ ip: '127.0.0.1', userAgent: 'isolated' });
    const owner = boot.owner;
    const headers = {
      host: '127.0.0.1',
      origin: 'http://127.0.0.1',
      cookie: `isolated_directory_native=${boot.token}`
    };
    const get = (url: string) => host!.app.inject({ url, headers });
    const post = (url: string, payload: object) =>
      host!.app.inject({ method: 'POST', url, headers, payload });
    const directory = await hostPluginBinding(host!, 'directory');
    const endpoint = `/api/v1/plugins/installations/${directory.installationId}/permissions`;
    const set = async (capability: string, mode: 'allow' | 'deny') => {
      const current = (await get(endpoint))
        .json()
        .capabilities.find((row: { id: string }) => row.id === capability);
      const result = await post(`${endpoint}/mode`, {
        capability,
        mode,
        revision: current.settingsRevision,
        definitionDigest: current.definitionDigest
      });
      expect(result.statusCode, result.body).toBe(200);
    };
    const capabilities = [
      'directory.read',
      'directory.create',
      'directory.update',
      'directory.delete'
    ];
    const openRun = async () => {
      const db = host!.runtime.context.sqliteDatabase;
      const sessions = host!.runtime.context.personalLocalSessions;
      const store = await SqliteRunStore.open(db, {
        sessions: new PgMirroringSessionLedgerQueries(db)
      });
      const ledger = new SqliteRunLedgerPort(db);
      const proof = await (
        await SqliteAuthorityCeilingSource.open(db)
      ).ceiling({
        subject: { kind: 'local-owner', ownerId: owner.ownerId },
        workspaceId: 'personal'
      });
      if (!proof.ok || !proof.facts.localOwnerAuthentication)
        throw new Error('owner proof missing');
      const principal = {
        tenantId: owner.tenantId,
        workspaceId: 'personal',
        subject: { kind: 'user' as const, id: owner.userId },
        source: 'trusted-local' as const,
        delegatedBy: null,
        localOwnerAuthentication: proof.facts.localOwnerAuthentication
      };
      const budget = { maxCalls: 40, maxAttemptsPerCall: 2, runDeadlineMs: 60_000 };
      const component = await hostPluginBinding(host!, 'directory');
      const binding = buildExecutionBinding({
        principal,
        agent: null,
        model: null,
        skills: [],
        budget,
        tools: capabilities.map((capability) => ({
          capability,
          capabilityVersion: '1.0.0',
          plugin: null,
          component,
          operations: []
        })),
        targetRequirements: { networkPolicy: null, deploymentTarget: null, sandboxProvider: null },
        compilerVersion: 'execution-binding-compiler/v1'
      });
      const draft = await sessions.admission.createDraft(
        owner.tenantId,
        owner.userId,
        60000,
        new Date()
      );
      const accepted = await sessions.admission.accept({
        tenantId: owner.tenantId,
        workspaceId: 'personal',
        actor: { type: 'human', id: owner.userId },
        submissionToken: draft.submissionToken,
        payloadDigest: draft.submissionToken,
        kind: 'queue',
        content: { text: 'Manage my personal contacts' },
        now: new Date()
      });
      if (accepted.outcome !== 'accepted')
        throw new Error(`session admission: ${accepted.outcome}`);
      const runId = newEntityId(),
        runtimeSessionId = newEntityId();
      await store.submitRun({
        runId,
        taskId: newEntityId(),
        tenantId: owner.tenantId,
        workspaceId: 'personal',
        authority: 'isolated',
        idempotencyKey: runId,
        idempotencyDigest: runId,
        prompt: '',
        tools: capabilities,
        budget,
        binding,
        principal,
        history: null,
        executionKind: 'harness',
        approvalMode: 'full_access',
        now: new Date(),
        sessionAdmission: {
          sessionId: accepted.sessionId,
          inputId: accepted.inputId,
          stopEpoch: 0,
          role: 'root'
        },
        sessionContext: {
          sessionId: accepted.sessionId,
          sourceInputSeq: 1,
          answeringInputSeq: accepted.inputSeq,
          policyRevision: 0,
          digest: 'directory-native',
          sections: []
        }
      });
      expect(
        (
          await ledger.claimQueuedRun({
            runId,
            runtimeSessionId,
            tenantId: owner.tenantId,
            workspaceId: 'personal',
            conversationId: newEntityId(),
            publicationId: 'isolated',
            generationId: 'isolated',
            createdAt: new Date().toISOString()
          })
        ).claimed
      ).toBe(true);
      const ownership = (await ledger.resolveRunForSession(runtimeSessionId))!;
      const run = (await store.getRun(runId))!;
      const receipts: Array<() => Promise<unknown>> = [];
      const prepare = async (capability: string, raw: Record<string, unknown>, callId: string) => {
        const definition = permissions.definition(capability, run)!;
        if (!('schema' in definition) || !('sideEffect' in definition))
          throw new Error('tool definition missing');
        const args = raw;
        const reference = {
          kind: 'native-tool-preparation' as const,
          runId,
          runtimeSessionId,
          writerFence: ownership.writerFence,
          callId: `tool:${callId}`,
          generation: run.leaseGeneration,
          bindingDigest: binding.closureDigest
        };
        const approval = createRunToolApprovalPolicyCore(
          store,
          { waiver: async () => null },
          permissions
        );
        expect(
          await approval({
            preparation: reference,
            runId,
            tenantId: owner.tenantId,
            callId,
            capabilityId: capability,
            toolName: capability,
            toolSchema: definition.schema,
            arguments: args,
            sideEffect: definition.sideEffect,
            signal: new AbortController().signal
          })
        ).toMatchObject({ kind: 'allow' });
        const dispatch = { ...reference, kind: 'native-tool' as const, attemptId: newEntityId() };
        expect(
          await ledger.beginDispatch({
            ownership,
            callId: dispatch.callId,
            attemptId: dispatch.attemptId,
            providerOrTool: capability,
            kind: 'tool',
            intent: {
              executionPin: { capability },
              arguments: args,
              sideEffect: definition.sideEffect,
              schemaDigest: `sha256:${createHash('sha256').update(JSON.stringify(definition.schema)).digest('hex')}`
            }
          })
        ).toMatchObject({ state: 'new' });
        let receipt: Parameters<SqliteRunLedgerPort['recordReceipt']>[1] | undefined;
        receipts.push(async () => {
          if (!receipt) throw new Error('unobserved native operation');
          return ledger.recordReceipt(
            {
              runId,
              callId: dispatch.callId,
              attemptId: dispatch.attemptId,
              providerOrTool: capability,
              kind: 'tool',
              writerFence: ownership.writerFence
            },
            receipt
          );
        });
        return {
          invoke: async () => {
            try {
              const value = await native.invokeTool(capability, args, run, undefined, {
                callId,
                native: dispatch
              });
              receipt = {
                outcome: 'succeeded',
                result: {
                  isError: false,
                  value,
                  content: [{ type: 'text', text: JSON.stringify(value) }]
                }
              };
              return value;
            } catch (error) {
              receipt = {
                outcome: 'failed',
                result: {
                  isError: true,
                  content: [
                    { type: 'text', text: error instanceof Error ? error.message : String(error) }
                  ]
                }
              };
              throw error;
            }
          },
          forged: () =>
            native.invokeTool(capability, args, run, undefined, {
              callId,
              native: { ...dispatch, writerFence: 'foreign' }
            })
        };
      };
      return {
        prepare,
        run,
        finish: async () => {
          for (const record of receipts) await record();
          return ledger.settleBridgedRun(run.id, {
            output: 'Contact operations finished',
            writerFence: ownership.writerFence
          });
        }
      };
    };
    const accountsBefore = (
      await host!.runtime.context.sqliteDatabase.query('SELECT id FROM identity_accounts')
    ).rows;
    let execution = await openRun();
    const create = await execution.prepare(
      'directory.create',
      { name: '林一', email: 'lin@example.com', phone: '+86 10000', notes: '个人联系人' },
      'create'
    );
    await expect(create.forged()).rejects.toThrow();
    await set('directory.create', 'deny');
    await expect(create.invoke()).rejects.toThrow(
      /capability_permission_denied|application_call_declaration_required/
    );
    expect((await get('/api/v1/personal-contacts')).json().contacts).toEqual([]);
    await set('directory.create', 'allow');
    const created = await create.invoke();
    const contact = created.contact as {
      id: string;
      revision: number;
      name: string;
      createdAt: string;
    };
    expect(isEntityId(contact.id)).toBe(true);
    expect(contact).not.toHaveProperty('accountId');
    expect((await create.invoke()).contact).toEqual(contact);
    const read = await execution.prepare('directory.read', { query: '' }, 'read');
    expect((await read.invoke()).contacts).toEqual([contact]);
    await set('directory.read', 'deny');
    await expect(read.invoke()).rejects.toThrow(
      /capability_permission_denied|application_call_declaration_required/
    );
    await set('directory.read', 'allow');
    expect((await read.invoke()).contacts).toEqual([contact]);
    const update = await execution.prepare(
      'directory.update',
      {
        id: contact.id,
        name: '林二',
        email: 'new@example.com',
        phone: '+86 20000',
        notes: '修改后',
        expectedRevision: 1
      },
      'update'
    );
    await set('directory.update', 'deny');
    await expect(update.invoke()).rejects.toThrow(
      /capability_permission_denied|application_call_declaration_required/
    );
    expect((await read.invoke()).contacts).toEqual([contact]);
    expect((await execution.finish()).settled).toBe(true);
    const originalNative = native!;
    await host!.close();
    host = undefined;
    await start();
    expect((await host!.owners.current())?.ownerId).toBe(owner.ownerId);
    await expect(originalNative.invokeTool('directory.read', {}, execution.run)).rejects.toThrow(
      'native_tool_owner_closed'
    );
    expect((await get('/api/v1/personal-contacts')).json().contacts).toEqual([contact]);
    expect(
      (await get(endpoint))
        .json()
        .capabilities.find((row: { id: string }) => row.id === 'directory.update').mode
    ).toBe('deny');
    await set('directory.update', 'allow');
    execution = await openRun();
    const resumedUpdate = await execution.prepare(
      'directory.update',
      {
        id: contact.id,
        name: '林二',
        email: 'new@example.com',
        phone: '+86 20000',
        notes: '修改后',
        expectedRevision: 1
      },
      'update'
    );
    const updated = (await resumedUpdate.invoke()).contact;
    expect(updated).toMatchObject({
      id: contact.id,
      name: '林二',
      revision: 2,
      createdAt: contact.createdAt
    });
    expect((await resumedUpdate.invoke()).contact).toEqual(updated);
    const remove = await execution.prepare(
      'directory.delete',
      { id: contact.id, expectedRevision: 2 },
      'remove'
    );
    await set('directory.delete', 'deny');
    await expect(remove.invoke()).rejects.toThrow(
      /capability_permission_denied|application_call_declaration_required/
    );
    expect((await get('/api/v1/personal-contacts')).json().contacts).toEqual([updated]);
    await set('directory.delete', 'allow');
    const removed = await remove.invoke();
    expect(removed).toEqual({ id: contact.id, deleted: true, revision: 3 });
    expect(await remove.invoke()).toEqual(removed);
    expect((await get('/api/v1/personal-contacts')).json().contacts).toEqual([]);
    const stale = await execution.prepare(
      'directory.update',
      { id: contact.id, name: '不能复活', email: '', phone: '', notes: '', expectedRevision: 3 },
      'stale-update'
    );
    await expect(stale.invoke()).rejects.toThrow();
    expect(
      (await host!.runtime.context.sqliteDatabase.query('SELECT id FROM identity_accounts')).rows
    ).toEqual(accountsBefore);
    expect((await execution.finish()).settled).toBe(true);
  } finally {
    await host?.close();
    await rm(root, { recursive: true, force: true });
  }
}, 60000);
