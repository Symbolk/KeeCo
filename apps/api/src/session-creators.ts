import { assetLocalization } from '@keeco/contracts';
import { evidenceLink, evidenceView } from '@keeco/evaluation';
import { z } from 'zod';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { newEntityId } from '@keeco/ids';
import {
  CreatorError,
  type CreatorActor,
  type CreatorJob,
  type CreatorRegistry,
  type CreatorService
} from '@keeco/creator-runtime';
import type { SessionCreationView, SessionCreatorCommand } from '@keeco/contracts';

function benchmarkEvidence(entry: CreatorJob['artifacts'][number]) {
  const b = entry.benchmark;
  return b
    ? [
        { label: '开发评价 · 无 Skill 对照', evidence: b.noSkill },
        { label: '开发评价 · 候选版本', evidence: b.development },
        { label: '最终验证 · 无 Skill 对照', evidence: b.noSkillFinal },
        { label: '最终验证 · 候选版本', evidence: b.final }
      ].flatMap((r) => (r.evidence ? [{ label: r.label, evidence: r.evidence }] : []))
    : [];
}
export function publicCreation(job: CreatorJob): SessionCreationView {
  return {
    id: job.id,
    command: job.command,
    version: job.version,
    state: job.state,
    ...(job.requirements ? { requirements: job.requirements } : {}),
    ...(job.reviewChoice?.generation === job.generation
      ? { reviewChoice: { decision: job.reviewChoice.decision, at: job.reviewChoice.at } }
      : {}),
    resumable:
      job.state === 'cancelled' &&
      !job.activeStep &&
      (job.artifacts.length === 0 || job.artifacts.some((entry) => !entry.publication)),
    ...(job.failure ? { failure: job.failure } : {}),
    ...(job.repairs?.length
      ? {
          repairs: job.repairs.map(
            ({
              id,
              artifactKey,
              status,
              instructionBefore,
              instructionAfter,
              hypothesis,
              detail
            }) => ({
              id,
              artifactKey,
              status,
              instructionBefore,
              ...(instructionAfter ? { instructionAfter } : {}),
              ...(hypothesis ? { hypothesis } : {}),
              ...(detail ? { detail } : {})
            })
          )
        }
      : {}),
    artifacts: job.artifacts.map((entry) => {
      const generated =
        entry.content ??
        (entry.draft.kind === 'agent' || job.command === 'skill-creator'
          ? job.input
          : (Array.isArray(job.input['newSkills']) ? job.input['newSkills'] : []).find(
              (skill: Record<string, unknown>) => `skill.${String(skill['key'])}` === entry.key
            ));
      const resources = entry.draft.authoring?.['resources'] as { execution?: unknown } | undefined;
      const execution = resources?.execution ?? generated?.['authoringExecution'];
      return {
        key: entry.key,
        kind: entry.draft.kind,
        entityId: entry.draft.entityId,
        i18n: entry.draft.i18n,
        name: entry.draft.name,
        summary: entry.draft.summary,
        instruction: typeof generated?.['instruction'] === 'string' ? generated['instruction'] : '',
        ...(execution ? { authoringExecution: execution } : {}),
        ...(entry.draft.kind === 'agent' ? { sandbox: generated?.['sandbox'] === true } : {}),
        ...(generated?.['target'] ? { updatesExisting: true } : {}),
        ...(entry.draft.kind === 'agent' && generated?.['research']
          ? { research: generated['research'] }
          : {}),
        ...(entry.draft.kind === 'agent' && entry.draft.authoring?.['resources']
          ? {
              skillBindings: (
                entry.draft.authoring['resources'] as {
                  skills: { id: string; revisionId: string }[];
                }
              ).skills.map(({ id, revisionId }) => ({ id, revisionId }))
            }
          : {}),
        ...(Array.isArray(generated?.['references'])
          ? { references: generated['references'] }
          : {}),
        dependencies: entry.dependencies,
        ...(entry.testProgress ? { testProgress: entry.testProgress } : {}),
        ...(entry.benchmark
          ? {
              benchmark: {
                name: entry.benchmark.plan.name,
                ...(entry.benchmark.progress ? { progress: entry.benchmark.progress } : {}),
                evidence: benchmarkEvidence(entry).map((r) =>
                  evidenceLink(
                    r.evidence,
                    r.label,
                    `/api/v1/sessions/${job.sessionId}/creations/${job.id}`
                  )
                ),
                ...(entry.benchmark.noSkillFinal
                  ? { noSkillScore: entry.benchmark.noSkillFinal.score }
                  : {}),
                ...(entry.benchmark.development
                  ? { developmentScore: entry.benchmark.development.score }
                  : {}),
                ...(entry.benchmark.final
                  ? {
                      finalScore: entry.benchmark.final.score,
                      passed: entry.benchmark.final.passed
                    }
                  : {}),
                evidenceIds: [entry.benchmark.development?.id, entry.benchmark.final?.id].filter(
                  (id): id is string => !!id
                ),
                limitations: entry.benchmark.plan.limitations
              }
            }
          : {}),
        tests: entry.examples.map((example, index) => ({
          ...example,
          ...entry.evidence?.results[index]
        })),
        ...(entry.publication
          ? {
              publication: {
                revisionId: entry.publication.revisionId,
                activated: entry.publication.activated
              }
            }
          : {})
      };
    }),
    ...(job.confirmation
      ? {
          confirmation: {
            id: job.confirmation.id,
            ...(job.confirmation.artifactKeys
              ? { artifactKeys: job.confirmation.artifactKeys }
              : {}),
            digest: job.confirmation.digest,
            expiresAt: job.confirmation.expiresAt,
            accepted: Boolean(job.confirmation.decision),
            ...(job.confirmation.decision?.source.text
              ? { humanText: job.confirmation.decision.source.text }
              : {})
          }
        }
      : {})
  };
}

/** Only exact standalone human phrases. Quoted, conditional or mixed text is
 * ordinary conversation; no model interpretation can grant publication. */
export function creatorHumanDecision(
  text: string
): 'publish' | 'keep_draft' | 'continue_refining' | null {
  const value = text.trim().replace(/[。！!]+$/, '');
  if (['确认发布', '发布吧', '确认', '确认发布到个人库'].includes(value)) return 'publish';
  if (['先不发布', '仅保存草稿', '只保存草稿'].includes(value)) return 'keep_draft';
  if (['继续优化', '继续修改'].includes(value)) return 'continue_refining';
  return null;
}

export function registerSessionCreatorRoutes(
  app: FastifyInstance,
  options: {
    registry: CreatorRegistry;
    advertiseRegistryCommands?: boolean;
    additionalCommands?: () => SessionCreatorCommand[];
    service: CreatorService;
    resolveActor(request: FastifyRequest): { tenantId: string; userId: string } | null;
    authorizeCommands(actor: { tenantId: string; userId: string }): Promise<void>;
    /** Includes questions, tool approvals and other host interaction types. */
    hasOtherInteraction(actor: CreatorActor): Promise<boolean>;
  }
) {
  const actorOf = (request: FastifyRequest): CreatorActor => {
    const actor = options.resolveActor(request);
    if (!actor) throw new CreatorError('creator_unauthorized');
    const params = z.object({ sessionId: z.string().uuid() }).parse(request.params);
    return { ...actor, sessionId: params.sessionId };
  };
  const run = async (reply: import('fastify').FastifyReply, work: () => Promise<unknown>) => {
    try {
      return await work();
    } catch (error) {
      if (error instanceof z.ZodError)
        return reply.code(400).send({ error: { code: 'invalid_request' } });
      const code = error instanceof CreatorError ? error.code : 'creator_operation_failed';
      return reply
        .code(code === 'creator_unauthorized' ? 401 : code === 'creator_not_found' ? 404 : 409)
        .send({
          error: { code, message: error instanceof Error ? error.message : '创建操作未完成' }
        });
    }
  };
  app.get('/api/v1/session-commands', (request, reply) =>
    run(reply, async () => {
      const actor = options.resolveActor(request);
      if (!actor) throw new CreatorError('creator_unauthorized');
      await options.authorizeCommands(actor);
      return {
        commands: [
          ...(options.advertiseRegistryCommands === false ? [] : options.registry.commands()).map(
            (command) => ({
              id: command.name,
              command: `/${command.name}`,
              ...assetLocalization({
                name: command.title,
                description: command.description,
                i18n: {
                  defaultLocale: 'zh-CN',
                  translations: {
                    'zh-CN': { name: command.title, description: command.description },
                    en: { name: command.titleEn ?? command.name }
                  }
                }
              })
            })
          ),
          ...(options.additionalCommands?.() ?? [])
        ]
      };
    })
  );
  const base = '/api/v1/sessions/:sessionId/creations';
  app.get(base, (request, reply) =>
    run(reply, async () => ({
      creations: (await options.service.list(actorOf(request))).map(publicCreation)
    }))
  );
  app.get(`${base}/:jobId/evidence/:evidenceId`, (request, reply) =>
    run(reply, async () => {
      reply.header('cache-control', 'no-store');
      const { jobId, evidenceId } = z
        .object({ jobId: z.string().uuid(), evidenceId: z.string().uuid() })
        .parse(request.params);
      const job = await options.service.get(actorOf(request), jobId);
      for (const artifact of job.artifacts) {
        const receipt = benchmarkEvidence(artifact).find((r) => r.evidence.id === evidenceId);
        if (receipt && artifact.benchmark)
          return { evidence: evidenceView(artifact.benchmark.plan, receipt.evidence) };
      }
      throw new CreatorError('creator_not_found');
    })
  );
  const decision = z.strictObject({
    confirmationId: z.string().uuid(),
    digest: z.string().regex(/^sha256:[a-f0-9]{64}$/),
    decision: z.enum(['publish', 'keep_draft', 'continue_refining'])
  });
  app.post(`${base}/:jobId/execution`, (request, reply) =>
    run(reply, async () => {
      const actor = actorOf(request);
      const { jobId } = z.object({ jobId: z.string().uuid() }).parse(request.params);
      const input = z
        .strictObject({ expectedVersion: z.number().int().nonnegative(), sandbox: z.boolean() })
        .parse(request.body);
      const job = await options.service.get(actor, jobId);
      if (job.command !== 'agent-creator' || job.artifacts.some((a) => a.publication))
        throw new CreatorError('creator_already_committed');
      const content = job.artifacts.find((a) => a.draft.kind === 'agent')?.content;
      const updated = await options.service.revise(actor, jobId, input.expectedVersion, {
        ...job.input,
        ...content,
        sandbox: input.sandbox
      });
      return { creation: publicCreation(updated) };
    })
  );
  app.post(`${base}/:jobId/prepare`, (request, reply) =>
    run(reply, async () => {
      const actor = actorOf(request);
      const { jobId } = z.object({ jobId: z.string().uuid() }).parse(request.params);
      const input = z
        .strictObject({
          expectedVersion: z.number().int().nonnegative(),
          artifactKeys: z.array(z.string().min(1).max(200)).min(1).max(100).optional()
        })
        .parse(request.body);
      return {
        creation: publicCreation(
          await options.service.prepare(actor, jobId, input.expectedVersion, input.artifactKeys)
        )
      };
    })
  );
  app.post(`${base}/:jobId/decision`, (request, reply) =>
    run(reply, async () => {
      const actor = actorOf(request);
      const { jobId } = z.object({ jobId: z.string().uuid() }).parse(request.params);
      const input = decision.parse(request.body);
      return {
        creation: publicCreation(
          await options.service.decide(actor, {
            ...input,
            jobId,
            source: { kind: 'button', id: newEntityId() }
          })
        )
      };
    })
  );
  // The composer supplies the exact displayed target and digest. The server
  // independently refuses ambiguity, other pending interactions and stale cards.
  app.post(`${base}/:jobId/human-decision`, (request, reply) =>
    run(reply, async () => {
      const actor = actorOf(request);
      const { jobId } = z.object({ jobId: z.string().uuid() }).parse(request.params);
      const input = decision
        .omit({ decision: true })
        .extend({ text: z.string().min(1).max(100) })
        .parse(request.body);
      const action = creatorHumanDecision(input.text);
      if (!action) throw new CreatorError('creator_explicit_decision_required');
      const jobs = await options.service.list(actor);
      const pending = jobs.filter((job) =>
        ['awaiting_confirmation', 'partial', 'publishing'].includes(job.state)
      );
      if (
        pending.length !== 1 ||
        pending[0]!.id !== jobId ||
        (await options.hasOtherInteraction(actor))
      )
        throw new CreatorError('creator_decision_ambiguous');
      return {
        creation: publicCreation(
          await options.service.decide(actor, {
            jobId,
            confirmationId: input.confirmationId,
            digest: input.digest,
            decision: action,
            source: { kind: 'human_input', id: newEntityId(), text: input.text }
          })
        )
      };
    })
  );
  app.post(`${base}/:jobId/cancel`, (request, reply) =>
    run(reply, async () => {
      const actor = actorOf(request);
      const { jobId } = z.object({ jobId: z.string().uuid() }).parse(request.params);
      const input = z
        .strictObject({ text: z.string().max(100).optional() })
        .parse(request.body ?? {});
      if (input.text !== undefined) {
        if (!['取消', '取消创建', '停止创建'].includes(input.text.trim().replace(/[。！!]+$/, '')))
          throw new CreatorError('creator_explicit_decision_required');
        const active = (await options.service.list(actor)).filter(
          (job) => !['published', 'cancelled'].includes(job.state)
        );
        if (
          active.length !== 1 ||
          active[0]!.id !== jobId ||
          (await options.hasOtherInteraction(actor))
        )
          throw new CreatorError('creator_decision_ambiguous');
      }
      return {
        creation: publicCreation(
          await options.service.cancel(actor, jobId, {
            kind: input.text === undefined ? 'button' : 'human_input',
            id: newEntityId(),
            ...(input.text === undefined ? {} : { text: input.text })
          })
        )
      };
    })
  );
  app.post(`${base}/:jobId/resume`, (request, reply) =>
    run(reply, async () => {
      const actor = actorOf(request);
      const { jobId } = z.object({ jobId: z.string().uuid() }).parse(request.params);
      const input = z
        .strictObject({
          expectedVersion: z.number().int().nonnegative(),
          text: z.string().max(100).optional()
        })
        .parse(request.body);
      if (input.text !== undefined) {
        if (!['继续创建', '恢复创建'].includes(input.text.trim().replace(/[。！!]+$/, '')))
          throw new CreatorError('creator_explicit_decision_required');
        const pending = (await options.service.list(actor)).filter(
          (job) => publicCreation(job).resumable
        );
        if (
          pending.length !== 1 ||
          pending[0]!.id !== jobId ||
          (await options.hasOtherInteraction(actor))
        )
          throw new CreatorError('creator_decision_ambiguous');
      }
      return {
        creation: publicCreation(
          await options.service.resume(actor, jobId, input.expectedVersion, {
            kind: input.text === undefined ? 'button' : 'human_input',
            id: newEntityId(),
            ...(input.text === undefined ? {} : { text: input.text })
          })
        )
      };
    })
  );
}
