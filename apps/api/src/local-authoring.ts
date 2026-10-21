import { join } from 'node:path';
import { newEntityId } from '@keeco/ids';
import type { FastifyInstance } from 'fastify';
import type { SqliteDatabase } from '@keeco/storage';
import type { ArtifactService } from '@keeco/artifacts';
import type { ModelCatalogStore } from '@keeco/model-gateway';
import {
  SqliteModelPublicationRevisionStore,
  TenantScopeModelAccessPolicy
} from '@keeco/model-gateway';
import type { SessionStore } from '@keeco/plugins/builtin/sessions';
import { CreatorRegistry, CreatorError, type CreatorPin } from '@keeco/creator-runtime';
import { OptimizationRegistry, OptimizationError } from '@keeco/optimization-runtime';
import { agentOptimizerContribution } from '@keeco/agent-optimizer';
import { skillOptimizerContribution } from '@keeco/skill-optimizer';
import { SqliteOptimizationStore } from './local-optimization-store.js';
import { SqliteAkoStore } from './local-ako-store.js';
import { registerSessionOptimizationRoutes } from './session-optimizations.js';
import { agentCreatorContribution } from '@keeco/agent-creator';
import { skillCreatorContribution } from '@keeco/skill-creator';
import {
  createCreatorNativeTools,
  creatorSessionOwnedTools,
  createOptimizationNativeTools
} from '@keeco/plugins/builtin/authoring';
import {
  CreatorCodeArchive,
  OptimizationCodeArchive,
  createPersonalCreatorServices,
  createPersonalOptimizationServices,
  combineDevelopmentServices,
  type createGovernedAdHocModelCall
} from '@keeco/execution-plane';
import type { openLocalAgents } from './local-agents.js';
import type { openLocalSkills } from './local-skills.js';
import { SqliteSkillPublicationStore } from '@keeco/plugins/builtin/skills';
import { SqliteCreatorStore, SqliteCreatorTestLedger } from './local-creator-store.js';
import { registerSessionCreatorRoutes } from './session-creators.js';

export async function openLocalAuthoring(options: {
  app: FastifyInstance;
  db: SqliteDatabase;
  artifacts: ArtifactService;
  root: string;
  catalog: ModelCatalogStore;
  sessions: SessionStore;
  skills: Awaited<ReturnType<typeof openLocalSkills>>;
  agents: Awaited<ReturnType<typeof openLocalAgents>>;
  actor(): Promise<{ tenantId: string; userId: string } | null>;
  modelCall: ReturnType<typeof createGovernedAdHocModelCall>;
}) {
  const { app, db } = options;
  // Runtime code is a host cache, not a user's uploaded material or a second human account.
  await db.migrate('authoring-code-owner', 1, [
    {
      sql: 'CREATE TABLE authoring_code_owner(singleton INTEGER PRIMARY KEY CHECK(singleton=1),id TEXT NOT NULL UNIQUE)'
    }
  ]);
  const codeOwner = await db.coordinate('authoring-code-owner', async () => {
    await db.query(
      'INSERT INTO authoring_code_owner VALUES(1,?) ON CONFLICT(singleton) DO NOTHING',
      [newEntityId()]
    );
    return String(
      (await db.query('SELECT id FROM authoring_code_owner WHERE singleton=1')).rows[0]!.id
    );
  });
  const codeArtifacts = {
    open: options.artifacts.open.bind(options.artifacts),
    findLiveByDigest: async (tenantId: string, digest: string) => {
      const record = await options.artifacts.findLiveByDigest(tenantId, digest);
      return record?.createdBy === codeOwner ? record : null;
    },
    put: (input: Parameters<ArtifactService['put']>[0]) =>
      options.artifacts.put({
        ...input,
        createdBy: codeOwner,
        ...(input.idempotencyKey
          ? { idempotencyKey: `host-code:${codeOwner}:${input.idempotencyKey}` }
          : {})
      })
  };
  const registry = new CreatorRegistry();
  const optimizers = new OptimizationRegistry();
  const releases = [
    registry.register(skillCreatorContribution()),
    registry.register(agentCreatorContribution()),
    optimizers.register(skillOptimizerContribution()),
    optimizers.register(agentOptimizerContribution())
  ];
  app.addHook('onClose', () => {
    for (const release of releases.reverse()) release();
  });
  const archives = new Map<
    string,
    Promise<{ creator: CreatorCodeArchive; optimization: OptimizationCodeArchive }>
  >();
  const archiveFor = (actor: { tenantId: string; userId: string }) => {
    const key = JSON.stringify([actor.tenantId, actor.userId]);
    let pending = archives.get(key);
    if (!pending) {
      pending = db.coordinate(`creator-code:${key}`, async () => {
        const archive = new CreatorCodeArchive({
          artifacts: codeArtifacts,
          tenantId: actor.tenantId,
          createdBy: codeOwner,
          directory: join(options.root, 'creator-code')
        });
        const skill = await archive.retain(skillCreatorContribution());
        const agent = await archive.retain(agentCreatorContribution());
        const optimizer = new OptimizationCodeArchive({
          artifacts: codeArtifacts,
          tenantId: actor.tenantId,
          createdBy: codeOwner,
          directory: join(options.root, 'optimization-code')
        });
        const skillOptimizer = await optimizer.retain(skillOptimizerContribution());
        const agentOptimizer = await optimizer.retain(agentOptimizerContribution());
        releases.push(
          registry.register(skill),
          registry.register(agent),
          optimizers.register(skillOptimizer),
          optimizers.register(agentOptimizer)
        );
        return { creator: archive, optimization: optimizer };
      });
      archives.set(key, pending);
      void pending.catch(() => {
        if (archives.get(key) === pending) archives.delete(key);
      });
    }
    return pending;
  };
  const canAuthor = async (actor: { tenantId: string; userId: string }) => {
    const current = await options.actor();
    if (current?.tenantId !== actor.tenantId || current.userId !== actor.userId) return false;
    await archiveFor(actor);
    return true;
  };
  const jobs = await SqliteCreatorStore.open(db);
  const models = new SqliteModelPublicationRevisionStore(db);
  await models.initialize();
  const publications = await SqliteSkillPublicationStore.open(db);
  const host = createPersonalCreatorServices({
    registry,
    optimizers,
    models: options.catalog,
    modelPolicy: new TenantScopeModelAccessPolicy(options.catalog, async (p) => [p]),
    modelCall: options.modelCall,
    skills: options.skills.service,
    code: {
      async load(pin: CreatorPin) {
        const actor = await options.actor();
        if (!actor || !pin.code || pin.code.artifacts.some((a) => a.tenantId !== actor.tenantId))
          throw new CreatorError('creator_code_binding_required');
        return (await archiveFor(actor)).creator.load(pin);
      }
    },
    storage: {
      sessions: options.sessions,
      agents: options.agents.store,
      models,
      skills: publications,
      jobs,
      tests: new SqliteCreatorTestLedger(db),
      canAuthor,
      selectedModel: async (tenantId, runId) => {
        const row = (
          await db.query('SELECT binding FROM agent_runs WHERE id=? AND tenant_id=?', [
            runId,
            tenantId
          ])
        ).rows[0];
        return row?.binding ? JSON.parse(String(row.binding)).model : undefined;
      },
      hasQuestions: async (actor) =>
        (
          await db.query(
            "SELECT 1 FROM session_questions WHERE tenant_id=? AND session_id=? AND status='asked' LIMIT 1",
            [actor.tenantId, actor.sessionId]
          )
        ).rows.length > 0,
      pendingApproval: async (tenantId, sessionId) =>
        (
          await db.query(
            `SELECT 1 FROM agent_runs r WHERE r.tenant_id=? AND r.session_id=? AND (
        EXISTS(SELECT 1 FROM agent_calls c WHERE c.run_id=r.id AND json_extract(c.approval,'$.status')='pending')
        OR EXISTS(SELECT 1 FROM agent_run_tool_approvals a WHERE a.run_id=r.id AND a.status='pending')) LIMIT 1`,
            [tenantId, sessionId]
          )
        ).rows.length > 0
    }
  });
  optimizers.setRecovery(async (pin) => {
    const actor = await options.actor();
    if (!actor || !pin.code || pin.code.artifacts.some((a) => a.tenantId !== actor.tenantId))
      throw new OptimizationError('optimization_code_binding_required');
    return (await (await archiveFor(actor)).optimization.load(pin)).contribution;
  });
  const ako = await SqliteAkoStore.open(db);
  const optimization = createPersonalOptimizationServices({
    registry: optimizers,
    models: options.catalog,
    modelPolicy: new TenantScopeModelAccessPolicy(options.catalog, async (p) => [p]),
    modelCall: options.modelCall,
    skills: options.skills.service,
    storage: {
      sessions: options.sessions,
      agents: options.agents.store,
      models,
      skills: publications,
      jobs: await SqliteOptimizationStore.open(db),
      ako,
      canAuthor,
      selectedModel: async (tenantId, runId) => {
        const row = (
          await db.query('SELECT binding FROM agent_runs WHERE id=? AND tenant_id=?', [
            runId,
            tenantId
          ])
        ).rows[0];
        return row?.binding ? JSON.parse(String(row.binding)).model : undefined;
      },
      suites: (actor) => ako.listSuites(actor.tenantId, actor.userId),
      recoverUsage: async (actor, operationId) => {
        const row = (
          await db.query(
            `SELECT json_extract(record,'$.totalTokens') AS tokens FROM data_model_traces
          WHERE request_id=? AND json_extract(record,'$.tenantId')=? AND json_extract(record,'$.userId')=?
          AND json_extract(record,'$.completedAt') IS NOT NULL AND json_extract(record,'$.promptTokens')>0
          AND json_extract(record,'$.completionTokens')>0 AND json_extract(record,'$.totalTokens') >= json_extract(record,'$.promptTokens')+json_extract(record,'$.completionTokens')`,
            [operationId, actor.tenantId, actor.userId]
          )
        ).rows[0];
        return row ? Number(row.tokens) : undefined;
      }
    }
  });
  registerSessionCreatorRoutes(app, {
    registry,
    service: host.service,
    authorizeCommands: host.authorizeActor,
    hasOtherInteraction: host.hasOtherInteraction,
    resolveActor: (req) => req.localActor ?? null,
    additionalCommands: () =>
      optimizers.list().map((s) => ({
        id: s.command,
        command: `/${s.command}`,
        name: s.title,
        nameZh: s.title,
        nameEn: s.titleEn ?? s.command,
        description: s.description
      }))
  });
  registerSessionOptimizationRoutes(app, {
    host: optimization,
    resolveActor: (req) => req.localActor ?? null,
    hasOtherInteraction: host.hasOtherInteraction
  });
  return {
    ...host,
    ...combineDevelopmentServices(host, optimization),
    registry,
    optimization,
    tools: [
      ...createCreatorNativeTools(
        { registry, service: () => host.service, catalog: (actor) => host.catalog(actor) },
        ['skill-creator', 'agent-creator']
      ),
      ...createOptimizationNativeTools(optimization, ['skill-optimize', 'agent-optimize'])
    ],
    sessionOwnedTools: () => [
      ...creatorSessionOwnedTools(registry),
      ...createOptimizationNativeTools(optimization, ['skill-optimize', 'agent-optimize']).map(
        (t) => t.id
      )
    ]
  };
}
