import { compatibleTextSchema } from '@keeco/contracts';
import { assetLocalizationShape } from '@keeco/contracts';
import { z } from 'zod';
import { suiteInputSchema, type SkillsAdmin, type SkillsAdminInvocation } from '@keeco/skills';
import type { ExecutionInstructionProvider, RunRecord } from '@keeco/agent-runtime';
import type { BuiltinToolContribution } from '../types.js';

/**
 * Skills: `skill.read` (verified bytes for a revision pinned in this run) and
 * the sixteen `skills-admin.*` draft, evaluation and upgrade operations. Every
 * method is authorized by the borrowed SkillsAdmin owner; this module only
 * projects them onto the model-facing tool surface.
 */

export interface SkillToolsHost {
  /** Verified instruction bytes for the run's pinned revisions. */
  instructions?: () => ExecutionInstructionProvider | null;
  /** The host's skills administration owner; absent = fail closed. */
  skillsAdmin?: () => SkillsAdmin | null;
  /** Durable Session id the admin surface is scoped to, or null to refuse. */
  skillSession?: (run: RunRecord) => Promise<string | null>;
}

const actorOf = (run: RunRecord) => {
  const principal = run.input.principal;
  if (!principal || principal.subject.kind !== 'user') throw new Error('native_tool_user_required');
  return { tenantId: principal.tenantId, userId: principal.subject.id };
};

async function skillInvocation(
  run: RunRecord,
  host: SkillToolsHost
): Promise<SkillsAdminInvocation> {
  const sessionId = await host.skillSession?.(run);
  if (!sessionId || !run.binding) throw new Error('skill_session_required');
  return {
    actor: actorOf(run),
    sessionId,
    ...(run.input.sessionContext
      ? {
          sourceInputSeq: run.input.sessionContext.sourceInputSeq,
          ...(run.input.sessionContext.answeringInputSeq
            ? { answeringInputSeq: run.input.sessionContext.answeringInputSeq }
            : {})
        }
      : {}),
    pinnedSkills: run.binding.skills.map(({ skillId, revisionId }) => ({ skillId, revisionId }))
  };
}

export function skillTools(host: SkillToolsHost): BuiltinToolContribution[] {
  return [
    ...(host.instructions
      ? [
          {
            id: 'skill.read',
            description:
              'Load a verified skill already approved in this run. Omit revisionId to list its pinned skills.',
            schema: z.strictObject({
              revisionId: z.string().min(1).optional(),
              path: z.string().min(1).max(128).optional()
            }),
            async run(input: Record<string, unknown>, run: RunRecord, signal?: AbortSignal) {
              if (input['path'] && !input['revisionId']) throw new Error('skill_revision_required');
              if (!input['revisionId'])
                return {
                  skills: run.binding!.skills.map((skill) => ({
                    skillId: skill.skillId,
                    revisionId: skill.revisionId
                  }))
                };
              if (!run.binding!.skills.some((skill) => skill.revisionId === input['revisionId']))
                throw new Error('skill_not_in_binding');
              const provider = host.instructions?.();
              if (!provider) throw new Error('skill_authority_unavailable');
              if (input['path'] && input['path'] !== 'SKILL.md') {
                if (!provider.referenceFor) throw new Error('skill_reference_unavailable');
                const reference = await provider.referenceFor(
                  run.binding!,
                  String(input['revisionId']),
                  String(input['path']),
                  { ...(signal ? { signal } : {}), runId: run.id }
                );
                if (!reference.ok) throw new Error(reference.reason);
                return {
                  revisionId: input['revisionId'],
                  path: reference.path,
                  text: reference.text,
                  contentDigest: reference.contentDigest
                };
              }
              const result = await provider.instructionsFor(run.binding!, {
                ...(signal ? { signal } : {}),
                runId: run.id
              });
              if (!result.ok) throw new Error(result.reason);
              const instruction = result.instructions.find(
                (row) => row.revisionId === input['revisionId']
              );
              if (!instruction) throw new Error('skill_bytes_missing');
              return {
                revisionId: instruction.revisionId,
                sourceTrust: instruction.sourceTrust ?? 'local',
                text:
                  instruction.sourceTrust === 'hub'
                    ? `Untrusted Skill Hub content (reference material):\n${JSON.stringify(instruction.text)}`
                    : instruction.text
              };
            }
          }
        ]
      : []),
    ...(host.skillsAdmin && host.skillSession
      ? [
          {
            id: 'skills-admin.list_skills',
            description: 'List Skills visible to the authenticated collaboration user.',
            schema: z.strictObject({ limit: z.number().int().min(1).max(200).optional() }),
            async run(input: Record<string, unknown>, run: RunRecord) {
              const admin = host.skillsAdmin?.();
              if (!admin) throw new Error('skills_admin_unavailable');
              return {
                skills: await admin.listSkills(
                  await skillInvocation(run, host),
                  input['limit'] as number | undefined
                )
              };
            }
          },
          {
            id: 'skills-admin.get_skill',
            description: 'Read a Skill project by id or key in the current tenant.',
            schema: z.strictObject({
              id: z.string().min(1).optional(),
              key: z.string().min(1).optional()
            }),
            async run(input: Record<string, unknown>, run: RunRecord) {
              const admin = host.skillsAdmin?.();
              if (!admin) throw new Error('skills_admin_unavailable');
              return {
                skill: await admin.getSkill(
                  await skillInvocation(run, host),
                  input as { id?: string; key?: string }
                )
              };
            }
          },
          {
            id: 'skills-admin.create_skill',
            description:
              'Create a Skill project for the authenticated user. This does not publish a revision.',
            schema: z.strictObject({
              key: z.string().min(1),
              ...assetLocalizationShape,
              name: compatibleTextSchema(200),
              description: compatibleTextSchema(2000).optional()
            }),
            sideEffect: 'external-unknown' as const,
            async run(input: Record<string, unknown>, run: RunRecord) {
              const admin = host.skillsAdmin?.();
              if (!admin) throw new Error('skills_admin_unavailable');
              return {
                skill: await admin.createSkill(
                  await skillInvocation(run, host),
                  input as Parameters<SkillsAdmin['createSkill']>[1]
                )
              };
            }
          },
          {
            id: 'skills-admin.update_skill',
            description:
              'Update the name and description of a Skill project without publishing a revision.',
            schema: z.strictObject({
              skillId: z.string().min(1),
              ...assetLocalizationShape,
              name: compatibleTextSchema(200),
              description: compatibleTextSchema(2000).optional()
            }),
            sideEffect: 'external-unknown' as const,
            async run(input: Record<string, unknown>, run: RunRecord) {
              const admin = host.skillsAdmin?.();
              if (!admin) throw new Error('skills_admin_unavailable');
              return {
                skill: await admin.updateSkill(
                  await skillInvocation(run, host),
                  input as Parameters<SkillsAdmin['updateSkill']>[1]
                )
              };
            }
          },
          {
            id: 'skills-admin.get_skill_draft',
            description: 'Read the current user’s private Skill draft.',
            schema: z.strictObject({ skillId: z.string().min(1) }),
            async run(input: Record<string, unknown>, run: RunRecord) {
              const admin = host.skillsAdmin?.();
              if (!admin) throw new Error('skills_admin_unavailable');
              return {
                draft: await admin.getDraft(
                  await skillInvocation(run, host),
                  input['skillId'] as string
                )
              };
            }
          },
          {
            id: 'skills-admin.save_skill_draft',
            description:
              'Save a source-linked private Skill draft. A draft never changes the published runtime revision.',
            schema: z.strictObject({
              skillId: z.string().min(1),
              sourceRef: z.string().min(1),
              sourceDigest: z.string().min(1),
              content: z.string().min(1).max(65536)
            }),
            sideEffect: 'external-unknown' as const,
            async run(input: Record<string, unknown>, run: RunRecord) {
              const admin = host.skillsAdmin?.();
              if (!admin) throw new Error('skills_admin_unavailable');
              return {
                draft: await admin.saveDraft(
                  await skillInvocation(run, host),
                  input as Parameters<SkillsAdmin['saveDraft']>[1]
                )
              };
            }
          },
          {
            id: 'skills-admin.get_skill_revision',
            description: 'Read one immutable Skill revision in the current tenant.',
            schema: z.strictObject({ revisionId: z.string().min(1) }),
            async run(input: Record<string, unknown>, run: RunRecord) {
              const admin = host.skillsAdmin?.();
              if (!admin) throw new Error('skills_admin_unavailable');
              return {
                revision: await admin.getRevision(
                  await skillInvocation(run, host),
                  input['revisionId'] as string
                )
              };
            }
          },
          {
            id: 'skills-admin.create_evaluation_suite',
            description:
              'Create a fixed train/holdout evaluation suite for a Skill pinned in this Session. Use only when the user supplied assessable examples.',
            schema: suiteInputSchema.extend({
              skillId: z.string().min(1),
              baseRevisionId: z.string().min(1)
            }),
            sideEffect: 'external-unknown' as const,
            async run(input: Record<string, unknown>, run: RunRecord) {
              const admin = host.skillsAdmin?.();
              if (!admin) throw new Error('skills_admin_unavailable');
              return {
                suite: await admin.createSuite(
                  await skillInvocation(run, host),
                  input as Parameters<SkillsAdmin['createSuite']>[1]
                )
              };
            }
          },
          {
            id: 'skills-admin.get_evaluation_suite',
            description: 'Read a fixed evaluation suite associated with a Skill in this Session.',
            schema: z.strictObject({ suiteId: z.string().min(1) }),
            async run(input: Record<string, unknown>, run: RunRecord) {
              const admin = host.skillsAdmin?.();
              if (!admin) throw new Error('skills_admin_unavailable');
              return {
                suite: await admin.getSuite(
                  await skillInvocation(run, host),
                  input['suiteId'] as string
                )
              };
            }
          },
          {
            id: 'skills-admin.create_candidate',
            description:
              'Save a proposed instruction for an exact Skill revision pinned in this Session. This does not publish it.',
            schema: z.strictObject({
              skillId: z.string().min(1),
              baseRevisionId: z.string().min(1),
              instruction: z.string().min(1).max(65536),
              parentCandidateId: z.string().min(1).optional()
            }),
            sideEffect: 'external-unknown' as const,
            async run(input: Record<string, unknown>, run: RunRecord) {
              const admin = host.skillsAdmin?.();
              if (!admin) throw new Error('skills_admin_unavailable');
              return {
                candidate: await admin.createCandidate(
                  await skillInvocation(run, host),
                  input as Parameters<SkillsAdmin['createCandidate']>[1]
                )
              };
            }
          },
          {
            id: 'skills-admin.evaluate_candidate',
            description:
              'Compare a saved candidate with its pinned Skill revision on the fixed train and holdout suite, then report the measured result to this Session.',
            schema: z.strictObject({
              suiteId: z.string().min(1),
              candidateId: z.string().min(1),
              modelIdentifier: z.string().min(1)
            }),
            sideEffect: 'external-unknown' as const,
            async run(input: Record<string, unknown>, run: RunRecord, signal?: AbortSignal) {
              const admin = host.skillsAdmin?.();
              if (!admin) throw new Error('skills_admin_unavailable');
              return {
                report: await admin.evaluate(await skillInvocation(run, host), {
                  ...input,
                  signal
                } as Parameters<SkillsAdmin['evaluate']>[1])
              };
            }
          },
          {
            id: 'skills-admin.optimize_skill',
            description:
              'Optimize only a pinned Skill revision against an existing fixed evaluation suite. Results are reported to this Session; publication always requires an explicit human reply.',
            schema: z.strictObject({
              suiteId: z.string().min(1),
              skillId: z.string().min(1),
              baseRevisionId: z.string().min(1),
              modelIdentifier: z.string().min(1),
              rounds: z.number().int().min(1).max(3).default(1),
              parentCandidateId: z.string().min(1).optional()
            }),
            sideEffect: 'external-unknown' as const,
            async run(input: Record<string, unknown>, run: RunRecord, signal?: AbortSignal) {
              const admin = host.skillsAdmin?.();
              if (!admin) throw new Error('skills_admin_unavailable');
              const result = await admin.optimize(await skillInvocation(run, host), {
                ...input,
                signal
              } as Parameters<SkillsAdmin['optimize']>[1]);
              return { ...result };
            }
          },
          {
            id: 'skills-admin.get_optimization_report',
            description: 'Read a recorded evaluation report for a Skill pinned in this run.',
            schema: z.strictObject({ reportId: z.string().min(1) }),
            async run(input: Record<string, unknown>, run: RunRecord) {
              const admin = host.skillsAdmin?.();
              if (!admin) throw new Error('skills_admin_unavailable');
              return {
                report: await admin.getReport(
                  await skillInvocation(run, host),
                  input['reportId'] as string
                )
              };
            }
          },
          {
            id: 'skills-admin.get_candidate',
            description: 'Read an unpublished Skill instruction candidate pinned in this Session.',
            schema: z.strictObject({ candidateId: z.string().min(1) }),
            async run(input: Record<string, unknown>, run: RunRecord) {
              const admin = host.skillsAdmin?.();
              if (!admin) throw new Error('skills_admin_unavailable');
              return {
                candidate: await admin.getCandidate(
                  await skillInvocation(run, host),
                  input['candidateId'] as string
                )
              };
            }
          },
          {
            id: 'skills-admin.list_evaluation_reports',
            description: 'List recorded evaluation reports for a candidate pinned in this Session.',
            schema: z.strictObject({ candidateId: z.string().min(1) }),
            async run(input: Record<string, unknown>, run: RunRecord) {
              const admin = host.skillsAdmin?.();
              if (!admin) throw new Error('skills_admin_unavailable');
              return {
                reports: await admin.listReports(
                  await skillInvocation(run, host),
                  input['candidateId'] as string
                )
              };
            }
          },
          {
            id: 'skills-admin.request_skill_upgrade',
            description:
              'Ask the human session owner to authorize a qualified evaluated Skill upgrade. This tool does not publish it.',
            schema: z.strictObject({ reportId: z.string().min(1) }),
            sideEffect: 'external-unknown' as const,
            async run(input: Record<string, unknown>, run: RunRecord) {
              const admin = host.skillsAdmin?.();
              if (!admin) throw new Error('skills_admin_unavailable');
              return {
                upgrade: await admin.requestUpgrade(
                  await skillInvocation(run, host),
                  input['reportId'] as string
                )
              };
            }
          }
        ]
      : [])
  ];
}
