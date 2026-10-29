import {
  companionSettingsSchema,
  defaultCompanionSettings,
  h2hAllows,
  companionTaskAllows,
  type CompanionSettingsRecord
} from '@keeco/contracts';
import {
  SessionError,
  type CompanionActor,
  type PersonalCompanionRepository
} from '@keeco/session';
import type { ExecutionPrincipal, RunRecord } from '@keeco/agent-runtime';

export interface CompanionPolicyStamp {
  accountId: string;
  revision: number;
  continuous?: true;
}
export interface CompanionPolicyReader {
  read(accountId: string): Promise<CompanionSettingsRecord>;
  inputPolicy(sessionId: string, inputSeq: number): Promise<unknown>;
}

/** Admission and native effect checks share this policy; neither grants resource access. */
export class CompanionExecution {
  constructor(
    private readonly sessions: PersonalCompanionRepository,
    private readonly store: CompanionPolicyReader
  ) {}
  private actor(principal: ExecutionPrincipal): CompanionActor {
    if (principal.subject.kind !== 'user' || principal.delegatedBy)
      throw new Error('companion_denied');
    return { tenantId: principal.tenantId, userId: principal.subject.id };
  }
  async prepare(principal: ExecutionPrincipal, sessionId: string, continuous = false) {
    const actor = this.actor(principal);
    if (!(await this.sessions.read(actor, sessionId))) throw new Error('companion_denied');
    const accountId = await this.sessions.accountOf(actor);
    if (!accountId) throw new Error('companion_denied');
    const record = await this.store.read(accountId);
    if (!record.settings.enabled) return null;
    if (continuous && !record.settings.continuous)
      throw new Error('companion_continuation_disabled');
    // Data subscriptions need their own consumer; notifications do not expand execution.
    if (
      record.settings.observation.mode !== 'manual' ||
      record.settings.information.length ||
      record.settings.home.enabled
    )
      throw new Error('companion_policy_not_supported');
    return {
      stamp: {
        accountId,
        revision: record.executionRevision ?? record.revision,
        ...(continuous ? { continuous: true as const } : {})
      },
      continuous: record.settings.continuous,
      delegatedTools: record.settings.delegatedTools,
      modelId: record.settings.model.mode === 'fixed' ? record.settings.model.modelId : undefined
    };
  }
  async validate(principal: ExecutionPrincipal, sessionId: string, stamp: unknown) {
    const continuous =
      !!stamp && typeof stamp === 'object' && 'continuous' in stamp && stamp.continuous === true;
    const current = await this.prepare(principal, sessionId, continuous);
    if (
      !current ||
      !stamp ||
      typeof stamp !== 'object' ||
      !('accountId' in stamp) ||
      !('revision' in stamp) ||
      stamp.accountId !== current.stamp.accountId ||
      stamp.revision !== current.stamp.revision
    )
      throw new Error('companion_policy_changed');
    return current;
  }
  async captureGoal(
    actor: CompanionActor,
    sessionId: string
  ): Promise<CompanionPolicyStamp | undefined> {
    if (!(await this.sessions.isSession(sessionId))) return undefined;
    try {
      const policy = await this.prepare(
        {
          tenantId: actor.tenantId,
          workspaceId: '',
          subject: { kind: 'user', id: actor.userId },
          source: 'http-session',
          delegatedBy: null
        },
        sessionId,
        true
      );
      if (!policy) throw new Error('disabled');
      return policy.stamp;
    } catch {
      throw new SessionError(
        'goal_authorization_required',
        '请先在考拉设置中启用任务执行和持续推进，再创建或恢复目标。'
      );
    }
  }
  async assertTool(run: RunRecord, capability: string) {
    const context = run.input.sessionContext;
    if (!context || !(await this.sessions.isSession(context.sessionId))) return;
    // History visibility starts earlier than the input that authorized this task.
    const stamp = await this.store.inputPolicy(
      context.sessionId,
      context.answeringInputSeq ?? context.sourceInputSeq
    );
    // Legacy chat runs keep their original narrow ceiling; enabling later cannot expand them.
    if (!stamp) {
      if (!h2hAllows(capability)) throw new Error('companion_execution_disabled');
      return;
    }
    if (!run.input.principal) throw new Error('companion_denied');
    const current = await this.validate(run.input.principal, context.sessionId, stamp);
    if (!companionTaskAllows(capability, current.delegatedTools))
      throw new Error('companion_capability_denied');
  }
}

/** Queries are adapter-owned; workers and HTTP hosts read the same persisted policy. */
export function companionPolicyReader(
  query: (sql: string, values: (string | number)[]) => Promise<Record<string, unknown>[]>
): CompanionPolicyReader {
  return {
    async read(accountId) {
      const row = (
        await query(
          'SELECT revision,execution_revision,settings,updated_at FROM companion_settings WHERE account_id=?',
          [accountId]
        )
      )[0];
      return row
        ? {
            accountId,
            revision: Number(row['revision']),
            executionRevision: Number(row['execution_revision'] ?? row['revision']),
            updatedAt: String(row['updated_at']),
            settings: companionSettingsSchema.parse(JSON.parse(String(row['settings'])))
          }
        : { accountId, revision: 0, updatedAt: null, settings: defaultCompanionSettings() };
    },
    async inputPolicy(sessionId, inputSeq) {
      const row = (
        await query(
          'SELECT authority_ceiling FROM session_inputs WHERE session_id=? AND input_seq=?',
          [sessionId, inputSeq]
        )
      )[0];
      const raw = row?.['authority_ceiling'];
      const ceiling = (typeof raw === 'string' ? JSON.parse(raw) : raw) as
        { companionPolicy?: unknown } | undefined;
      return ceiling?.companionPolicy;
    }
  };
}
