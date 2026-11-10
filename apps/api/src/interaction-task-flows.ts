import { assetLocalization } from '@keeco/contracts';
import {} from '@keeco/contracts';
/**
 * WP13 step 1 + step 3 — browser task flows over the EXISTING Skill system.
 * The SkillService stays the sole authority for identity, drafts, immutable
 * revisions and revocation (不新建浏览器调度器): this adapter adds only the
 * browser-profile contract on top —
 *
 * - a flow document is an instruction skill whose entry document carries ONE
 *   fenced browser-task-profile block (parse/serialize from @keeco/browser-use);
 * - drafts and publishes REFUSE flow-memory violations (秘密/旧坐标) and
 *   publishes additionally require the passing OFFLINE validation report
 *   (优化版经离线测试后生效) — recomputed server-side from the draft itself,
 *   never taken from the request;
 * - 发布 = the owner's explicit publish action over the draft (用户确认后发布);
 *   回退 = revoking a revision; the effective flow is then the newest
 *   unrevoked ready revision, while pinned reads keep serving frozen bytes to
 *   runs that sealed their pin before the rollback.
 */

import { newEntityId } from '@keeco/ids';
import {
  canonicalSkillManifest,
  sha256Digest,
  SkillError,
  type SkillDraftRecord,
  type SkillRevisionRecord,
  type SkillService
} from '@keeco/plugins/builtin/skills';
import {
  parseTaskProfile,
  serializeTaskProfile,
  validateTaskFlowOffline,
  type BrowserTaskProfile,
  type OfflineValidationReport
} from '@keeco/plugins/builtin/browser';

export type TaskFlowErrorCode =
  | 'task_flow_not_found'
  | 'task_flow_not_published'
  | 'task_flow_not_owner'
  | 'draft_not_a_task_flow'
  | 'draft_missing'
  | 'flow_memory_refused'
  | 'flow_offline_validation_failed'
  | 'task_flow_revision_mismatch';

export class TaskFlowError extends Error {
  readonly code: TaskFlowErrorCode;
  readonly detail?: string | undefined;
  constructor(code: TaskFlowErrorCode, message: string, detail?: string | undefined) {
    super(message);
    this.code = code;
    this.detail = detail;
  }
}

/** Flows live under this skill-key prefix so listing can separate them from
 *  hand-authored instruction skills in the same tenant. */
export const TASK_FLOW_KEY_PREFIX = 'browser-flow.';

export interface TaskFlowStoreDeps {
  skills: SkillService;
}

export interface TaskFlowVersion {
  revisionId: string;
  revisionNumber: number;
  manifestDigest: string | null;
  revoked: boolean;
  createdAt: string;
}

export interface TaskFlowSnapshot {
  profile: BrowserTaskProfile;
  revisionId: string;
  revisionNumber: number;
  manifestDigest: string | null;
}

function describeFindings(report: OfflineValidationReport): string {
  return report.findings
    .filter((finding) => finding.severity === 'error')
    .map((finding) => `${finding.code} (${finding.detail})`)
    .join('; ');
}

export function createTaskFlowStore(deps: TaskFlowStoreDeps) {
  const { skills } = deps;

  const mustFlow = async (tenantId: string, skillId: string) => {
    try {
      const skill = await skills.getSkill(tenantId, { id: skillId });
      if (!skill.key.startsWith(TASK_FLOW_KEY_PREFIX))
        throw new TaskFlowError('task_flow_not_found', 'this skill is not a browser task flow');
      return skill;
    } catch (error) {
      if (error instanceof TaskFlowError) throw error;
      if (error instanceof SkillError && error.code === 'skill_not_found')
        throw new TaskFlowError('task_flow_not_found', 'task flow not found');
      throw error;
    }
  };

  return {
    /** Create a flow container (a Skill under the flow key prefix). */
    async createTaskFlow(input: {
      tenantId: string;
      ownerUserId: string;
      name: string;
      description?: string;
    }) {
      return skills.createSkill({
        tenantId: input.tenantId,
        key: `${TASK_FLOW_KEY_PREFIX}${newEntityId()}`,
        name: input.name,
        ...(input.description === undefined ? {} : { description: input.description }),
        actor: input.ownerUserId
      });
    },

    /** List this tenant's flows (key-prefix separated from other skills). */
    async listTaskFlows(tenantId: string) {
      const all = await skills.listSkills(tenantId);
      return all.filter((skill) => skill.key.startsWith(TASK_FLOW_KEY_PREFIX));
    },

    /**
     * Save a draft of the flow document. Flow-memory violations refuse the
     * save itself — a secret or stale coordinate never enters flow memory,
     * not even as an unpublished draft.
     */
    async saveDraft(input: {
      tenantId: string;
      ownerUserId: string;
      skillId: string;
      profile: BrowserTaskProfile;
      /** Present when the draft's provenance is a Session run the CALLER has
       *  proven ownership of (putSessionDraft re-checks the skill owner). */
      sessionId?: string;
      expectedContentDigest?: string | null;
    }): Promise<SkillDraftRecord> {
      await mustFlow(input.tenantId, input.skillId);
      const report = validateTaskFlowOffline(input.profile);
      if (!report.passed)
        throw new TaskFlowError(
          'flow_memory_refused',
          'the flow document carries secrets or stale coordinates and is refused as flow memory',
          describeFindings(report)
        );
      const content = serializeTaskProfile(input.profile);
      // CAS discipline mirrors skill-creator: a caller-supplied expectation
      // (string = compare, null = create-only) is enforced verbatim; an
      // omitted one means "no editor race to guard" and re-reads the current
      // digest so a plain repeat save never spuriously conflicts. The
      // publish gate carries its own expectedDraft CAS over the draft it
      // read — that is the protection point that matters for revisions.
      const current = await skills.getDraft(input.tenantId, input.skillId, input.ownerUserId);
      const expectedContentDigest =
        input.expectedContentDigest !== undefined
          ? input.expectedContentDigest
          : (current?.contentDigest ?? null);
      const write = {
        tenantId: input.tenantId,
        skillId: input.skillId,
        ownerUserId: input.ownerUserId,
        sourceDigest: sha256Digest(JSON.stringify(input.profile)),
        content,
        expectedContentDigest
      } as const;
      return input.sessionId === undefined
        ? // Non-session saves ride the ordinary authoring-draft provenance
          // vocabulary (experience: — a distilled browser task experience).
          skills.putDraft({ ...write, sourceRef: 'experience:browser-task-flow' })
        : skills.putSessionDraft({ ...write, sessionId: input.sessionId });
    },

    /** The draft with its parsed profile (a draft written through the generic
     *  skill routes may not be a flow document — reported honestly). */
    async readDraft(tenantId: string, skillId: string, ownerUserId: string) {
      const draft = await skills.getDraft(tenantId, skillId, ownerUserId);
      if (!draft) throw new TaskFlowError('draft_missing', 'no draft exists for this task flow');
      const parsed = parseTaskProfile(draft.content);
      return {
        draft,
        profile: parsed.ok ? parsed.profile : null,
        parseError: parsed.ok ? null : `${parsed.code}: ${parsed.message}`
      };
    },

    /**
     * Publish (用户确认后发布 — the owner's explicit action): the draft is
     * re-parsed and re-validated SERVER-SIDE (优化版经离线测试后生效 — the
     * offline report is recomputed here, never trusted from the request),
     * then sealed as an immutable revision through the ordinary Skill
     * revision owner with draft CAS.
     */
    async publishTaskFlow(input: { tenantId: string; skillId: string; actor: string }): Promise<{
      revision: SkillRevisionRecord;
      action: 'created' | 'skipped';
      validation: OfflineValidationReport;
    }> {
      const skill = await mustFlow(input.tenantId, input.skillId);
      if (skill.createdBy !== input.actor)
        throw new TaskFlowError('task_flow_not_owner', 'only the task flow owner may publish');
      const draft = await skills.getDraft(input.tenantId, input.skillId, input.actor);
      if (!draft) throw new TaskFlowError('draft_missing', 'no draft exists for this task flow');
      const parsed = parseTaskProfile(draft.content);
      if (!parsed.ok)
        throw new TaskFlowError(
          'draft_not_a_task_flow',
          `the current draft is not a browser task flow document (${parsed.code}: ${parsed.message})`
        );
      const report = validateTaskFlowOffline(parsed.profile);
      if (!report.passed)
        throw new TaskFlowError(
          'flow_offline_validation_failed',
          'offline validation failed; the optimized flow does not take effect',
          describeFindings(report)
        );
      const canonical = canonicalSkillManifest({
        instructionTemplate: draft.content,
        inputSchemaDigest: sha256Digest('{}'),
        outputSchemaDigest: sha256Digest('{}'),
        operations: ['execute']
      });
      const { revision, action } = await skills.publishRevision({
        tenantId: input.tenantId,
        skillId: input.skillId,
        manifest: canonical.manifest,
        sourceDigest: sha256Digest(draft.content),
        actor: input.actor,
        expectedDraft: {
          ownerUserId: input.actor,
          contentDigest: draft.contentDigest,
          localization: assetLocalization(skill),
          name: skill.name,
          description: skill.description
        }
      });
      return { revision, action, validation: report };
    },

    /** 回退： revoke a revision. The effective flow becomes the newest
     *  unrevoked ready revision; sealed pins keep their frozen bytes. */
    async rollbackTaskFlow(input: {
      tenantId: string;
      skillId: string;
      revisionId: string;
      actor: string;
    }) {
      const skill = await mustFlow(input.tenantId, input.skillId);
      if (skill.createdBy !== input.actor)
        throw new TaskFlowError('task_flow_not_owner', 'only the task flow owner may roll back');
      const revision = await skills.getRevision(input.tenantId, input.revisionId);
      if (revision.skillId !== input.skillId)
        throw new TaskFlowError(
          'task_flow_revision_mismatch',
          'the revision does not belong to this task flow'
        );
      return skills.revokeRevision({
        tenantId: input.tenantId,
        revisionId: input.revisionId,
        reasonCode: 'flow_rollback',
        actor: input.actor
      });
    },

    async listVersions(tenantId: string, skillId: string): Promise<TaskFlowVersion[]> {
      await mustFlow(tenantId, skillId);
      const revisions = await skills.listRevisions(tenantId, skillId);
      return revisions.map((revision) => ({
        revisionId: revision.id,
        revisionNumber: revision.revisionNumber,
        manifestDigest: revision.manifestDigest,
        revoked: revision.revoked,
        createdAt: revision.createdAt.toISOString()
      }));
    },

    /**
     * Read the EFFECTIVE flow (newest unrevoked ready revision) or an exact
     * revision. `pinned` serves a since-revoked revision's frozen bytes to a
     * run that sealed its digests (B07/V92 freeze-the-pin).
     */
    async readTaskFlow(input: {
      tenantId: string;
      skillId: string;
      revisionId?: string;
      pinned?: { manifestDigest: string; entryContentDigest: string } | null;
    }): Promise<TaskFlowSnapshot> {
      // mustFlow throws when the flow does not exist; the loaded row itself is
      // not needed here (listRevisions below carries the revision truth).
      await mustFlow(input.tenantId, input.skillId);
      let revisionId = input.revisionId ?? null;
      if (revisionId === null) {
        const revisions = await skills.listRevisions(input.tenantId, input.skillId);
        const effective = revisions.find(
          (revision) => !revision.revoked && revision.status === 'ready' && revision.manifest
        );
        if (!effective)
          throw new TaskFlowError(
            'task_flow_not_published',
            'no effective revision (nothing published, or every revision was rolled back)'
          );
        revisionId = effective.id;
      }
      const document = await skills.readInstruction(input.tenantId, revisionId, {
        ...(input.pinned ? { pinned: input.pinned } : {})
      });
      const parsed = parseTaskProfile(document.text);
      if (!parsed.ok)
        throw new TaskFlowError(
          'draft_not_a_task_flow',
          `revision ${revisionId} is not a browser task flow document (${parsed.code})`
        );
      const revision = await skills.getRevision(input.tenantId, revisionId);
      return {
        profile: parsed.profile,
        revisionId: revision.id,
        revisionNumber: revision.revisionNumber,
        manifestDigest: revision.manifestDigest
      };
    }
  };
}

export type TaskFlowStore = ReturnType<typeof createTaskFlowStore>;
