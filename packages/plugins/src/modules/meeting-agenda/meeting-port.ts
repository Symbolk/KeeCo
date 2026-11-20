import type { MeetingLaunchReceipt } from '@keeco/contracts';
import { personalDataOwnerId, type PersonalDataOwner } from '@keeco/identity/portable';
import { effectiveRole, type SessionStore, type ProjectRepository } from '../sessions/index.js';

export interface AgendaMeetingPort {
  ensureProject(accountId: string): Promise<string>;
  assertProject(accountId: string, projectId: string): Promise<void>;
  ensureSession(
    accountId: string,
    session: { id: string; title: string; projectId: string }
  ): Promise<void>;
  assertSession(accountId: string, sessionId: string, projectId: string): Promise<void>;
  /** Trusted host, not an arbitrary renderer URL or shell bridge. */
  openExternal?: (url: string, meetingCode?: string) => Promise<MeetingLaunchReceipt | void>;
}

/** Uses the same session identity, membership and lifecycle authority as the meeting plugin. */
export function createAgendaMeetingPort(options: {
  sessions: SessionStore;
  projects: Pick<ProjectRepository, 'create' | 'get' | 'sessionProjects'>;
  /** Fixed by the trusted composition; identical ID strings never merge owner kinds. */
  ownerKind: 'local-owner' | 'account';
  actor: (
    subjectId: string
  ) => Promise<(PersonalDataOwner & { tenantId: string; userId: string }) | null>;
  workspaceId: string;
  openExternal?: (url: string, meetingCode?: string) => Promise<MeetingLaunchReceipt | void>;
}): AgendaMeetingPort {
  const fail = () =>
    Object.assign(new Error('当前账号不能访问这场会议的会话。'), { statusCode: 403 });
  const actorFor = async (accountId: string) => {
    const actor = await options.actor(accountId);
    if (
      !actor ||
      (options.ownerKind === 'local-owner' ? !actor.ownerId : !actor.accountId) ||
      personalDataOwnerId(actor) !== accountId
    )
      throw fail();
    return actor;
  };
  const assertProject = async (accountId: string, projectId: string) => {
    const project = await options.projects.get(await actorFor(accountId), projectId);
    if (project.lifecycle !== 'active')
      throw Object.assign(new Error('日程项目已归档，请先恢复项目。'), { statusCode: 409 });
  };
  const assertSession = async (accountId: string, sessionId: string, projectId: string) => {
    const actor = await actorFor(accountId);
    await assertProject(accountId, projectId);
    const linked = await options.projects.sessionProjects(actor, [sessionId]);
    if (linked[sessionId] !== projectId) throw fail();
    const scope = { tenantId: actor.tenantId };
    const session = await options.sessions.getSession(scope, sessionId);
    const role = effectiveRole(
      await options.sessions.listMemberships(scope, sessionId),
      'human',
      actor.userId
    );
    if (
      !session ||
      session.lifecycle !== 'open' ||
      session.ownerId !== actor.userId ||
      !role ||
      !['owner', 'editor'].includes(role)
    )
      throw fail();
  };
  return {
    assertProject,
    assertSession,
    async ensureProject(accountId) {
      const project = await options.projects.create(await actorFor(accountId), {
        name: '日程',
        description: '',
        commandKey: 'meeting-agenda:project:v1'
      });
      await assertProject(accountId, project.id);
      return project.id;
    },
    async ensureSession(accountId, session) {
      const actor = await actorFor(accountId);
      await assertProject(accountId, session.projectId);
      const existing = await options.sessions.getSession({ tenantId: actor.tenantId }, session.id);
      if (!existing)
        await options.sessions.createSession({
          sessionId: session.id,
          tenantId: actor.tenantId,
          workspaceId: options.workspaceId,
          ownerType: 'human',
          ownerId: actor.userId,
          title: session.title,
          now: new Date(),
          management: {
            commandKey: `meeting-agenda:session:${session.id}`,
            projectId: session.projectId
          }
        });
      await assertSession(accountId, session.id, session.projectId);
    },
    ...(options.openExternal ? { openExternal: options.openExternal } : {})
  };
}
