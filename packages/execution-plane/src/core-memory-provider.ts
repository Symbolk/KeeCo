import type { Pool } from 'pg';
import {
  CoreMemory,
  memoryMaterialDigest,
  type MemoryCommandReceipt,
  type MemoryCommands,
  type MemoryWriteTarget,
  type ResourceMemoryProvider,
  type ResourceMemoryRequest,
  type ResourceMemoryMaterials
} from '@keeco/memory';
import { PgMemoryScopeAuthority, type ScopedMemoryActor } from './scoped-memory-authority.js';

/** The same records used by the editor, returned as untrusted reference material.
 * Session/identity remain the authorities for the destination and its audience. */
export class PgCoreMemoryProvider implements ResourceMemoryProvider, MemoryCommands {
  readonly core: CoreMemory<ScopedMemoryActor>;
  constructor(private readonly pool: Pool) {
    this.core = new CoreMemory(pool, new PgMemoryScopeAuthority());
  }
  close() {
    this.core.close();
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
    // Project memories are explicitly maintained by their owner in this phase.
    // Do not allow a model to write arbitrary owned projects through scopeId.
    if (!request.runId || request.delegated || input.scope === 'project')
      throw new Error('memory_write_destination_denied');
    await this.readMaterials(request);
    const actor = { user: { id: request.userId, tenantId: request.tenantId } };
    const scopes = (await this.core.scopes(actor)).filter(
      (scope) =>
        scope.kind === input.scope &&
        scope.writable &&
        (!input.scopeId || scope.id === input.scopeId)
    );
    const scope = scopes.length === 1 ? scopes[0]! : null;
    if (!scope) throw new Error('memory_write_scope_required');
    if (scope.kind === 'personal') {
      const own = request.sessionId
        ? await this.pool.query(
            `SELECT 1 FROM sessions s JOIN identity_tenants t ON t.id=s.tenant_id AND t.kind='personal'
         WHERE s.id=$1 AND s.tenant_id=$2 AND s.owner_type='human' AND s.owner_id=$3 AND s.lifecycle='open'
         AND NOT EXISTS(SELECT 1 FROM session_memberships m WHERE m.session_id=s.id AND m.status='active'
           AND (m.principal_type<>'human' OR m.principal_id<>$3))`,
            [request.sessionId, request.tenantId, request.userId]
          )
        : await this.pool.query(
            `SELECT 1 FROM agent_runs r JOIN identity_tenants t ON t.id=r.tenant_id AND t.kind='personal' AND t.status='active'
          WHERE r.id=$1 AND r.tenant_id=$2 AND r.status='running' AND r.session_id IS NULL
          AND r.input#>>'{principal,subject,id}'=$3 AND r.input#>>'{principal,source}' IN ('http-session','ws-session')
          AND r.input#>>'{principal,delegatedBy}' IS NULL AND r.input->>'context' IS NULL
          AND NOT EXISTS(SELECT 1 FROM identity_users u WHERE u.tenant_id=t.id AND u.id<>$3)`,
            [request.runId, request.tenantId, request.userId]
          );
      if (!own.rowCount) throw new Error('memory_write_destination_denied');
    }
    if (scope.kind === 'team' && scope.id !== request.tenantId)
      throw new Error('memory_write_destination_denied');
    if (scope.kind === 'agent') {
      const selected = await this.pool.query(
        "SELECT 1 FROM agent_runs WHERE id=$1 AND tenant_id=$2 AND binding#>>'{agent,agentId}'=$3",
        [request.runId, request.tenantId, scope.id]
      );
      if (!selected.rowCount) throw new Error('memory_write_destination_denied');
    }
    const target = { kind: scope.kind, id: scope.id };
    if (input.forget) {
      if (!input.id) throw new Error('memory_record_required');
      return this.core.forget(actor, {
        id: input.id,
        scope: target,
        expectedRevision: input.expectedRevision,
        commandId
      });
    }
    const existing = input.id
      ? (await this.core.list(actor, target)).find((record) => record.id === input.id)
      : undefined;
    return this.core.save(actor, {
      ...(input.id ? { id: input.id } : {}),
      scope: target,
      expectedRevision: input.expectedRevision,
      commandId,
      title: input.title ?? existing?.title ?? '',
      body: input.body ?? existing?.body ?? '',
      enabled: existing?.enabled ?? true,
      private: existing?.private ?? false
    });
  }
  async readMaterials(request: ResourceMemoryRequest): Promise<ResourceMemoryMaterials> {
    request.signal?.throwIfAborted();
    const actor = { user: { id: request.userId, tenantId: request.tenantId } };
    const scopes = await this.core.scopes(actor);
    let privateTask = false;
    let teamAudience = true;
    let projectId: string | null = null;
    const agentIds = new Set<string>();
    if (request.sessionId) {
      const session = (
        await this.pool.query<{ owner_type: string; owner_id: string; kind: string }>(
          `SELECT s.owner_type,s.owner_id,t.kind FROM sessions s JOIN identity_tenants t ON t.id=s.tenant_id AND t.status='active'
         JOIN session_memberships m ON m.session_id=s.id AND m.principal_type='human' AND m.principal_id=$3 AND m.status='active'
         WHERE s.id=$1 AND s.tenant_id=$2 AND s.lifecycle='open'`,
          [request.sessionId, request.tenantId, request.userId]
        )
      ).rows[0];
      if (!session) throw new Error('memory_destination_denied');
      const members = (
        await this.pool.query<{ principal_type: string; principal_id: string }>(
          `SELECT principal_type,principal_id FROM session_memberships WHERE session_id=$1 AND status='active'`,
          [request.sessionId]
        )
      ).rows;
      const ownerOnlyTask =
        session.owner_type === 'human' &&
        session.owner_id === request.userId &&
        members.every((m) => m.principal_type === 'human' && m.principal_id === request.userId);
      privateTask = session.kind === 'personal' && ownerOnlyTask;
      if (ownerOnlyTask && !request.delegated) {
        projectId =
          (
            await this.pool.query<{ id: string }>(
              `SELECT p.id FROM project_sessions ps JOIN projects p ON p.id=ps.project_id AND p.tenant_id=ps.tenant_id
           WHERE ps.session_id=$1 AND ps.tenant_id=$2 AND p.owner_user_id=$3 AND p.lifecycle='active'`,
              [request.sessionId, request.tenantId, request.userId]
            )
          ).rows[0]?.id ?? null;
      }
      if (session.kind === 'team') {
        const permitted = await this.pool.query(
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
        await this.pool.query<{ agent_id: string | null; private_task: boolean }>(
          `SELECT binding#>>'{agent,agentId}' AS agent_id,
         (input#>>'{principal,source}' IN ('http-session','ws-session')
          AND input#>>'{principal,delegatedBy}' IS NULL AND input->>'context' IS NULL
          AND session_id IS NULL AND EXISTS(SELECT 1 FROM identity_tenants t WHERE t.id=agent_runs.tenant_id AND t.kind='personal')
          AND NOT EXISTS(SELECT 1 FROM identity_users other WHERE other.tenant_id=agent_runs.tenant_id AND other.id<>$3)) AS private_task
         FROM agent_runs WHERE id=$1 AND tenant_id=$2
         AND input#>>'{principal,subject,id}'=$3 AND status='running'`,
          [request.runId, request.tenantId, request.userId]
        )
      ).rows[0];
      if (!run) throw new Error('memory_run_denied');
      if (!request.sessionId) privateTask = run.private_task;
      if (run.agent_id) agentIds.add(run.agent_id);
    }
    const materials: ResourceMemoryMaterials['materials'][number][] = [];
    for (const scope of scopes) {
      // Personal data is not implicitly disclosed to a shared/enterprise destination.
      if (scope.kind === 'personal' && (!privateTask || request.delegated)) continue;
      if (scope.kind === 'project' && scope.id !== projectId) continue;
      if (scope.kind === 'team' && (scope.id !== request.tenantId || !teamAudience)) continue;
      if (scope.kind === 'agent' && !agentIds.has(scope.id)) continue;
      for (const record of await this.core.list(actor, scope)) {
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
          label: record.title,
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
