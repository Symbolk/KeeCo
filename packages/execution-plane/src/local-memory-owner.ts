import type { RunStore } from '@keeco/agent-runtime/portable';
import type { MemoryScopeRef } from '@keeco/contracts';
import {
  CoreMemoryError,
  memoryMaterialDigest,
  type SqliteCoreMemory,
  type ResourceMemoryProvider,
  type ResourceMemoryRequest,
  type ResourceMemoryMaterials,
  type MemoryCommands,
  type MemoryWritePolicySource,
  type MemoryScopeAccess
} from '@keeco/plugins/builtin/memory/portable';
import type { CapabilityPermissions } from './capability-permissions-core.js';
import type { ScopedMemoryActor } from './scoped-memory-authority.js';
import type { SqliteProjects, SessionStore } from '@keeco/session/portable';

/** Same resource owner for Node and portable local hosts; storage and admission are injected. */
export async function openLocalMemoryOwner(options: {
  openStore(
    authority: (actor: ScopedMemoryActor, write: boolean) => Promise<MemoryScopeAccess[]>
  ): Promise<SqliteCoreMemory<ScopedMemoryActor>>;
  runs: Pick<RunStore, 'getRun' | 'revalidateSessionRun'>;
  sessions: SessionStore;
  permissions: Pick<CapabilityPermissions, 'identity'>;
  projects: SqliteProjects;
  actor(): Promise<{ accountId?: string; tenantId: string; userId: string } | null>;
}) {
  const resolve = async (source: ScopedMemoryActor) => {
    const actor = await options.actor();
    if (
      !actor?.accountId ||
      (!source.account &&
        (!source.user ||
          source.user.id !== actor.userId ||
          source.user.tenantId !== actor.tenantId))
    )
      throw new CoreMemoryError('memory_denied');
    const identity = await options.permissions
      .identity(source.account ?? actor.userId)
      .catch(() => null);
    if (identity?.accountId !== actor.accountId) throw new CoreMemoryError('memory_denied');
    return actor as typeof actor & { accountId: string };
  };
  const resourceRequests = new WeakMap<
    ScopedMemoryActor,
    { request: ResourceMemoryRequest; inspection: boolean }
  >();
  let handoffAccess:
    ((actor: ScopedMemoryActor, id: string, write: boolean) => Promise<void>) | undefined;
  const openCore = () =>
    options
      .openStore(async (source, write) => {
        const actor = await resolve(source);
        const projects = await options.projects.list(actor);
        const scopes = [
          {
            kind: 'personal' as const,
            id: actor.accountId,
            label: '个人记忆',
            writable: true,
            accountId: actor.accountId,
            tenantId: actor.tenantId
          },
          ...projects.projects
            .filter((p) => p.lifecycle === 'active')
            .map((p) => ({
              kind: 'project' as const,
              id: p.id,
              label: p.name,
              writable: true,
              accountId: actor.accountId,
              tenantId: actor.tenantId
            }))
        ];
        const request = resourceRequests.get(source);
        return request
          ? boundScopes(request.request, actor, scopes, write, request.inspection)
          : scopes;
      })
      .then((opened) => {
        if (handoffAccess) opened.authorityHandoff.bindAccess(handoffAccess);
        return opened;
      });
  let core = await openCore();
  async function boundScopes(
    request: ResourceMemoryRequest,
    actor: { tenantId: string; userId: string },
    scopes: MemoryScopeAccess[],
    write: boolean,
    inspection = false
  ) {
    request.signal?.throwIfAborted();
    const run = request.runId ? await options.runs.getRun(request.runId) : null;
    if (
      request.runId &&
      (!run ||
        run.status !== 'running' ||
        run.tenantId !== request.tenantId ||
        run.input.principal?.subject.kind !== 'user' ||
        run.input.principal.subject.id !== request.userId ||
        (run.input.sessionContext?.sessionId ?? null) !== request.sessionId ||
        (run.input.sessionContext && !(await options.runs.revalidateSessionRun?.(run.id))?.ok))
    )
      throw new CoreMemoryError('memory_denied');
    if (actor.userId !== request.userId || actor.tenantId !== request.tenantId)
      throw new CoreMemoryError('memory_denied');
    let privateTask = false,
      projectId: string | null = null;
    if (request.sessionId) {
      const session = await options.sessions.getSession(
        { tenantId: request.tenantId },
        request.sessionId
      );
      const members = session
        ? (
            await options.sessions.listMemberships(
              { tenantId: request.tenantId },
              request.sessionId
            )
          ).filter((m) => m.status === 'active')
        : [];
      if (
        !session ||
        (session.lifecycle !== 'open' && !(inspection && session.lifecycle === 'archived')) ||
        !members.some((m) => m.principalType === 'human' && m.principalId === request.userId)
      )
        throw new CoreMemoryError('memory_denied');
      privateTask =
        session.ownerType === 'human' &&
        session.ownerId === request.userId &&
        members.every((m) => m.principalType === 'human' && m.principalId === request.userId);
      if (privateTask && !request.delegated)
        projectId =
          (await options.projects.sessionProjects(actor, [request.sessionId]))[request.sessionId] ??
          null;
    } else privateTask = !!run && !run.input.context;
    const directlySubmitted =
      !!run &&
      !run.input.principal?.delegatedBy &&
      !run.input.context &&
      ['http-session', 'ws-session'].includes(run.input.principal?.source ?? '');
    const allowed = scopes.filter(
      (s) =>
        !request.delegated &&
        (s.kind === 'personal' ? privateTask : s.kind === 'project' && s.id === projectId)
    );
    return write && !directlySubmitted ? [] : allowed;
  }
  const destination = async (
    request: ResourceMemoryRequest,
    write: boolean,
    inspection = false
  ) => {
    const run = request.runId ? await options.runs.getRun(request.runId) : null;
    const proof = run?.input.principal?.accountAuthentication;
    if (proof && proof.kind !== 'account-session') throw new CoreMemoryError('memory_denied');
    const source: ScopedMemoryActor = proof
      ? { account: proof }
      : { user: { id: request.userId, tenantId: request.tenantId } };
    resourceRequests.set(source, { request, inspection });
    const actor = await resolve(source);
    const scopes = await boundScopes(request, actor, await core.scopes(source), write, inspection);
    return { source, scopes, privateTask: scopes.some((s) => s.kind === 'personal') };
  };
  const provider: ResourceMemoryProvider &
    MemoryCommands &
    MemoryWritePolicySource & {
      readDocument(
        request: ResourceMemoryRequest,
        kind: 'personal' | 'project'
      ): Promise<{
        scope: MemoryScopeRef;
        text: string;
        revision: number;
        enabled: boolean;
      }>;
    } = {
    async readDocument(request, kind) {
      const { source, scopes, privateTask } = await destination(request, false);
      const matches = scopes.filter((s) => s.kind === kind);
      if (matches.length !== 1) throw new CoreMemoryError('memory_denied');
      const scope = { kind: matches[0]!.kind, id: matches[0]!.id };
      const document = await core.document(source, scope);
      if (!document.enabled || (document.private && !privateTask))
        throw new CoreMemoryError('memory_denied');
      const fresh = await destination(request, false);
      if (!fresh.scopes.some((s) => s.kind === scope.kind && s.id === scope.id))
        throw new CoreMemoryError('memory_denied');
      return {
        scope,
        text: document.memory.text,
        revision: document.revision,
        enabled: document.enabled
      };
    },
    async readMaterials(request) {
      const { source, scopes, privateTask } = await destination(request, false);
      const records = await core.currentMany(source, scopes);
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
        materials: records.flatMap((r) =>
          r && r.enabled && !r.deleted && r.body?.trim() && (!r.private || privateTask)
            ? [
                {
                  source: {
                    provider: 'keeco.memory',
                    resourceType: r.scope.kind,
                    id: r.id,
                    part: 'body',
                    revision: String(r.revision),
                    digest: memoryMaterialDigest(r.body)
                  },
                  label: r.title,
                  visibility: r.private ? ('private' as const) : ('resource' as const),
                  form: 'original' as const,
                  mediaType: 'text/plain',
                  text: r.body
                }
              ]
            : []
        )
      };
    },
    async writePolicy(request) {
      const { source, scopes } = await destination(request, true);
      return {
        scopes: await Promise.all(
          scopes
            .filter((s) => s.writable)
            .map(async (s) => ({
              kind: s.kind,
              id: s.id,
              enabled: (await core.document(source, s)).enabled
            }))
        )
      };
    },
    async command(request, input, commandId) {
      const { source, scopes } = await destination(request, true);
      const candidates = scopes.filter(
        (s) => s.kind === input.scope && (!input.scopeId || s.id === input.scopeId)
      );
      const target = candidates.length === 1 ? candidates[0] : null;
      if (!target) throw new CoreMemoryError('memory_denied');
      const scope: MemoryScopeRef = { kind: target.kind, id: target.id };
      if (input.forget) {
        if (input.intent === 'preference') throw new CoreMemoryError('memory_invalid');
        return core.forget(source, { scope, commandId });
      }
      if (input.text === undefined) throw new CoreMemoryError('memory_invalid');
      const current = await core.document(source, scope);
      if (!current.enabled) throw new CoreMemoryError('memory_denied');
      return core.saveDocument(source, {
        scope,
        commandId,
        ...(input.expectedRevision !== undefined
          ? { expectedRevision: input.expectedRevision }
          : {}),
        memory: { text: input.text },
        enabled: true,
        private: current.private
      });
    },
    async authorizeHistory(request, recorded: ResourceMemoryMaterials | null) {
      return authorizeRecorded(request, recorded, false);
    },
    async authorizeInspection(request, recorded) {
      if (request.runId || request.delegated) return false;
      return authorizeRecorded(request, recorded, true);
    }
  };
  async function authorizeRecorded(
    request: ResourceMemoryRequest,
    recorded: ResourceMemoryMaterials | null,
    inspection: boolean
  ) {
    const { source, scopes, privateTask } = await destination(request, false, inspection);
    if (!recorded) return true;
    if (
      recorded.scope.tenantId !== request.tenantId ||
      recorded.scope.userId !== request.userId ||
      recorded.scope.sessionId !== request.sessionId
    )
      return false;
    const current = await core.currentMany(source, scopes);
    return recorded.materials.every((item) =>
      current.some(
        (r) =>
          r &&
          r.id === item.source.id &&
          item.source.provider === 'keeco.memory' &&
          item.source.part === 'body' &&
          r.scope.kind === item.source.resourceType &&
          (!(r.private || item.visibility === 'private') || privateTask)
      )
    );
  }

  return {
    async dispose() {
      core.close();
      await core.drain();
    },
    bindHandoffAccess(
      check: (actor: ScopedMemoryActor, id: string, write: boolean) => Promise<void>
    ) {
      if (handoffAccess) throw new Error('memory_authority_already_bound');
      handoffAccess = check;
      core.authorityHandoff.bindAccess(check);
    },
    get core() {
      return core;
    },
    provider,
    async reopen() {
      if (core.closed) core = await openCore();
      return core;
    }
  };
}
