import { pgExecutor, pgResourceMutation, requirePgResourceResult } from '@keeco/storage';
import { memoryWriteToolSchema } from '@keeco/plugins/builtin/memory';
import { PgRunStore, revalidateSessionRun } from '@keeco/agent-runtime';
import { readResourceIdentity, type AccountAuthentication } from '@keeco/identity';
import type { Pool } from 'pg';
import {
  CoreMemory,
  openLinKeeMem,
  type CoreMemoryPort,
  memoryMaterialDigest,
  type MemoryCommandReceipt,
  type MemoryCommands,
  type MemoryWriteTarget,
  type MemoryWritePolicy,
  type ResourceMemoryProvider,
  type ResourceMemoryRequest,
  type ResourceMemoryMaterials
} from '@keeco/plugins/builtin/memory';
import { PgMemoryScopeAuthority, type ScopedMemoryActor } from './scoped-memory-authority.js';

/** The same records used by the editor, returned as untrusted reference material.
 * Session/identity remain the authorities for the destination and its audience. */
export class PgCoreMemoryProvider implements ResourceMemoryProvider, MemoryCommands {
  core: CoreMemoryPort<ScopedMemoryActor>;
  constructor(private readonly pool: Pool) {
    this.core = this.createCore();
  }
  private handoffAccess:
    Parameters<CoreMemory<ScopedMemoryActor>['authorityHandoff']['bindAccess']>[0] | undefined;
  bindHandoffAccess(check: NonNullable<PgCoreMemoryProvider['handoffAccess']>) {
    if (this.handoffAccess) throw new Error('memory_authority_already_bound');
    this.handoffAccess = check;
    this.core.authorityHandoff.bindAccess(check);
  }
  private createCore() {
    const core = openLinKeeMem(new CoreMemory(this.pool, new PgMemoryScopeAuthority()));
    if (this.handoffAccess) core.authorityHandoff.bindAccess(this.handoffAccess);
    return core;
  }
  close() {
    this.core.close();
  }
  reopen() {
    if (this.core.closed) this.core = this.createCore();
    return this.core;
  }
  drain() {
    return this.core.drain();
  }
  get closed() {
    return this.core.closed;
  }
  async command(
    request: ResourceMemoryRequest,
    input: MemoryWriteTarget,
    commandId: string
  ): Promise<MemoryCommandReceipt> {
    return pgResourceMutation(this.pool, 'memory.write', request.native, async (db) => {
      const ref = request.native;
      if (ref) {
        if (
          ref.runId !== request.runId ||
          !ref.callId.startsWith('tool:') ||
          commandId !== 'tool:' + ref.runId + ':' + ref.callId.slice(5)
        )
          throw new Error('memory_write_dispatch_invalid');
        const runs = new PgRunStore(this.pool);
        const dispatch = await runs.readNativeToolDispatch(ref, true);
        const declared = memoryWriteToolSchema.safeParse(dispatch?.arguments);
        const actual = memoryWriteToolSchema.parse(input);
        if (
          dispatch?.capabilityId !== 'memory.write' ||
          !declared.success ||
          JSON.stringify(declared.data) !== JSON.stringify(actual)
        )
          throw new Error('memory_write_dispatch_invalid');
        if (dispatch.resourceCommit === 'pg-atomic-v1') requirePgResourceResult();
        if (request.sessionId)
          await db.query(
            `SELECT s.id FROM sessions s JOIN session_memberships m ON m.session_id=s.id
            WHERE s.id=$1 AND s.tenant_id=$2 AND m.principal_type='human' AND m.principal_id=$3
            FOR SHARE OF s,m`,
            [request.sessionId, request.tenantId, request.userId]
          );
      }
      const result = await this.writeCommand(request, input, commandId);
      request.signal?.throwIfAborted();
      if (ref && !(await new PgRunStore(this.pool).readNativeToolDispatch(ref)))
        throw new Error('memory_write_dispatch_invalid');
      return result;
    });
  }

  private async writeCommand(
    request: ResourceMemoryRequest,
    input: MemoryWriteTarget,
    commandId: string
  ) {
    const policy = await this.writePolicy(request);
    const candidates = policy.scopes.filter(
      (scope) => scope.kind === input.scope && (!input.scopeId || scope.id === input.scopeId)
    );
    const scope = candidates.length === 1 ? candidates[0]! : null;
    if (!scope) throw new Error('memory_write_destination_denied');
    if (!scope.enabled && !input.forget) throw new Error('memory_document_disabled');
    if (input.intent === 'preference' && input.forget) throw new Error('explicit_forget_required');
    const actor = await this.actorFor(request);
    const target = { kind: scope.kind, id: scope.id };
    // The memory editor takes the same scope lock. Re-read enabled/private after
    // acquiring it so an intervening disable cannot be overwritten by this tool.
    const db = pgExecutor(this.pool);
    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
      JSON.stringify(['memory', target])
    ]);
    if (input.forget) {
      return this.core.forget(
        actor,
        { scope: target, commandId },
        request.sessionId ? { sessionId: request.sessionId } : {}
      );
    }
    if (input.text === undefined) throw new Error('memory_text_required');
    const existing = await this.core.document(actor, target);
    // Disabled text is absent from model context; edit or enable it in the editor.
    if (!existing.enabled) throw new Error('memory_document_disabled');
    return this.core.saveDocument(
      actor,
      {
        scope: target,
        commandId,
        ...(input.expectedRevision !== undefined
          ? { expectedRevision: input.expectedRevision }
          : {}),
        memory: { text: input.text },
        enabled: existing.enabled,
        private: existing.private
      },
      request.sessionId ? { sessionId: request.sessionId } : {}
    );
  }

  async writePolicy(request: ResourceMemoryRequest): Promise<MemoryWritePolicy> {
    if (!request.runId || request.delegated) return { scopes: [] };
    // Bind writes to the live, directly submitted run and its exact session.
    const run = (
      await pgExecutor(this.pool).query<{ agent_id: string | null }>(
        `SELECT binding#>>'{agent,agentId}' AS agent_id FROM agent_runs
         WHERE id=$1 AND tenant_id=$2 AND status='running'
         AND session_id IS NOT DISTINCT FROM $4::text
         AND input#>>'{principal,subject,kind}'='user'
         AND input#>>'{principal,subject,id}'=$3
         AND input#>>'{principal,source}' IN ('http-session','ws-session')
         AND input#>>'{principal,delegatedBy}' IS NULL AND input->>'context' IS NULL`,
        [request.runId, request.tenantId, request.userId, request.sessionId]
      )
    ).rows[0];
    if (!run) return { scopes: [] };
    const { actor, scopes } = await this.destination(request);
    const result: MemoryWritePolicy['scopes'][number][] = [];
    for (const scope of scopes) {
      if (!scope.writable || (scope.kind === 'agent' && scope.id !== run.agent_id)) continue;
      const document = await this.core.document(actor, scope);
      result.push({
        kind: scope.kind,
        id: scope.id,
        enabled: document.enabled
      });
    }
    return { scopes: result };
  }

  private async actorFor(request: ResourceMemoryRequest): Promise<ScopedMemoryActor> {
    if (request.runId && !request.delegated) {
      const row = (
        await pgExecutor(this.pool).query<{ proof: AccountAuthentication | null }>(
          `SELECT input#>'{principal,accountAuthentication}' AS proof FROM agent_runs
         WHERE id=$1 AND tenant_id=$2 AND input#>>'{principal,subject,id}'=$3
           AND input#>>'{principal,subject,kind}'='user'
           AND input#>>'{principal,source}' IN ('http-session','ws-session')
           AND input#>>'{principal,delegatedBy}' IS NULL AND input->>'context' IS NULL
           AND input->'principal'=binding->'principal'
           AND session_id IS NOT DISTINCT FROM $4::text AND status='running'`,
          [request.runId, request.tenantId, request.userId, request.sessionId]
        )
      ).rows[0];
      if (row?.proof) {
        const source = {
          account: row.proof,
          user: { id: request.userId, tenantId: request.tenantId }
        };
        if (!(await readResourceIdentity(pgExecutor(this.pool), source, Boolean(request.native))))
          throw new Error('memory_destination_denied');
        return source;
      }
    }
    return { user: { id: request.userId, tenantId: request.tenantId } };
  }

  private async destination(request: ResourceMemoryRequest, inspection = false) {
    request.signal?.throwIfAborted();
    const actor = await this.actorFor(request);
    const scopes = await this.core.scopes(actor);
    let privateTask = false;
    let teamAudience = true;
    let projectId: string | null = null;
    const agentIds = new Set<string>();
    if (request.sessionId) {
      const session = (
        await pgExecutor(this.pool).query<{ owner_type: string; owner_id: string; kind: string }>(
          `SELECT s.owner_type,s.owner_id,t.kind FROM sessions s JOIN identity_tenants t ON t.id=s.tenant_id AND t.status='active'
         JOIN session_memberships m ON m.session_id=s.id AND m.principal_type='human' AND m.principal_id=$3 AND m.status='active'
         WHERE s.id=$1 AND s.tenant_id=$2 AND (s.lifecycle='open' OR ($4::boolean AND s.lifecycle='archived'))`,
          [request.sessionId, request.tenantId, request.userId, inspection]
        )
      ).rows[0];
      if (!session) throw new Error('memory_destination_denied');
      const members = (
        await pgExecutor(this.pool).query<{ principal_type: string; principal_id: string }>(
          `SELECT principal_type,principal_id FROM session_memberships WHERE session_id=$1 AND status='active'`,
          [request.sessionId]
        )
      ).rows;
      const ownerOnlyTask =
        session.owner_type === 'human' &&
        session.owner_id === request.userId &&
        members.every((m) => m.principal_type === 'human' && m.principal_id === request.userId);
      privateTask = ownerOnlyTask;
      if (ownerOnlyTask && !request.delegated) {
        projectId =
          (
            await pgExecutor(this.pool).query<{ id: string }>(
              `SELECT p.id FROM project_sessions ps JOIN projects p ON p.id=ps.project_id AND p.tenant_id=ps.tenant_id
           WHERE ps.session_id=$1 AND ps.tenant_id=$2 AND p.owner_user_id=$3 AND p.lifecycle='active'`,
              [request.sessionId, request.tenantId, request.userId]
            )
          ).rows[0]?.id ?? null;
      }
      if (session.kind === 'team') {
        const permitted = await pgExecutor(this.pool).query(
          `SELECT 1 FROM session_memberships m WHERE m.session_id=$1 AND m.status='active'
           AND NOT ((m.principal_type='human' AND EXISTS(SELECT 1 FROM identity_users u
             JOIN identity_account_memberships am ON am.user_id=u.id AND am.status='linked'
             WHERE u.id=m.principal_id AND u.tenant_id=$2 AND u.status='active'))
             OR (m.principal_type='agent' AND EXISTS(SELECT 1 FROM agents a WHERE a.id=m.principal_id AND a.tenant_id=$2)))`,
          [request.sessionId, request.tenantId]
        );
        teamAudience = permitted.rowCount === 0;
      }
      for (const member of members)
        if (member.principal_type === 'agent') agentIds.add(member.principal_id);
    }
    if (request.runId) {
      const run = (
        await pgExecutor(this.pool).query<{ agent_id: string | null; private_task: boolean }>(
          `SELECT binding#>>'{agent,agentId}' AS agent_id,
         (input#>>'{principal,source}' IN ('http-session','ws-session')
          AND input#>>'{principal,delegatedBy}' IS NULL AND input->>'context' IS NULL
          AND session_id IS NULL) AS private_task
         FROM agent_runs WHERE id=$1 AND tenant_id=$2
         AND input#>>'{principal,subject,kind}'='user' AND input#>>'{principal,subject,id}'=$3 AND status='running'
         AND NOT COALESCE((barrier->>'active')::boolean,false)
         AND COALESCE(session_id,input#>>'{sessionContext,sessionId}') IS NOT DISTINCT FROM $4::text`,
          [request.runId, request.tenantId, request.userId, request.sessionId]
        )
      ).rows[0];
      if (
        !run ||
        (request.sessionId &&
          !(await revalidateSessionRun(pgExecutor(this.pool), request.runId)).ok)
      )
        throw new Error('memory_run_denied');
      if (!request.sessionId) privateTask = run.private_task;
      if (run.agent_id) agentIds.add(run.agent_id);
    }
    const allowed = scopes.filter(
      (scope) =>
        !(scope.kind === 'personal' && (!privateTask || request.delegated)) &&
        !(scope.kind === 'project' && scope.id !== projectId) &&
        !(scope.kind === 'team' && (scope.id !== request.tenantId || !teamAudience)) &&
        !(scope.kind === 'agent' && !agentIds.has(scope.id))
    );
    return { actor, scopes: allowed, privateTask };
  }
  async authorizeHistory(
    request: ResourceMemoryRequest,
    recorded: ResourceMemoryMaterials | null
  ): Promise<boolean> {
    return this.authorizeRecorded(request, recorded, false);
  }
  async authorizeInspection(
    request: ResourceMemoryRequest,
    recorded: ResourceMemoryMaterials
  ): Promise<boolean> {
    if (request.runId || request.delegated) return false;
    return this.authorizeRecorded(request, recorded, true);
  }
  private async authorizeRecorded(
    request: ResourceMemoryRequest,
    recorded: ResourceMemoryMaterials | null,
    inspection: boolean
  ): Promise<boolean> {
    const { scopes, privateTask } = await this.destination(request, inspection);
    if (!recorded) return true;
    if (
      recorded.scope.tenantId !== request.tenantId ||
      recorded.scope.userId !== request.userId ||
      recorded.scope.sessionId !== request.sessionId
    )
      return false;
    // Tombstones retain ownership, so forgetting a memory does not grant or revoke
    // access to an existing conversation. Current membership and audience still do.
    const rows = (
      await pgExecutor(this.pool).query<{
        id: string;
        scope_kind: string;
        scope_id: string;
        private: boolean;
      }>('SELECT id,scope_kind,scope_id,private FROM memory_records WHERE id=ANY($1::text[])', [
        recorded.materials.map((item) => item.source.id)
      ])
    ).rows;
    request.signal?.throwIfAborted();
    return recorded.materials.every((item) => {
      const row = rows.find((row) => row.id === item.source.id);
      return (
        item.source.provider === 'keeco.memory' &&
        item.source.part === 'body' &&
        row &&
        row.scope_kind === item.source.resourceType &&
        scopes.some((scope) => scope.kind === row.scope_kind && scope.id === row.scope_id) &&
        (!(row.private || item.visibility === 'private') || privateTask)
      );
    });
  }
  async readMaterials(request: ResourceMemoryRequest): Promise<ResourceMemoryMaterials> {
    const { actor, scopes, privateTask } = await this.destination(request);
    const materials: ResourceMemoryMaterials['materials'][number][] = [];
    const currentRecords = await this.core.currentMany(actor, scopes);
    for (const [index, scope] of scopes.entries()) {
      const current = currentRecords[index];
      for (const record of current ? [current] : []) {
        if (
          !record.enabled ||
          record.deleted ||
          !record.body?.trim() ||
          (record.private && !privateTask)
        )
          continue;
        materials.push({
          source: {
            provider: 'keeco.memory',
            resourceType: scope.kind,
            id: record.id,
            part: 'body',
            revision: String(record.revision),
            digest: memoryMaterialDigest(record.body)
          },
          label: {
            global: '全局记忆',
            personal: '个人记忆',
            team: '团队记忆',
            project: '项目记忆',
            agent: '智能体记忆'
          }[scope.kind],
          visibility: record.private ? 'private' : 'resource',
          form: 'original',
          mediaType: 'text/plain',
          text: record.body
        });
      }
    }
    request.signal?.throwIfAborted();
    return {
      format: 'keeco.resource-memory.v1',
      scope: {
        kind: 'resource',
        tenantId: request.tenantId,
        userId: request.userId,
        sessionId: request.sessionId
      },
      trust: 'reference',
      materials
    };
  }
}
