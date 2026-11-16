import { assetLocalization } from '@keeco/contracts';
import { createLocalAuthoringBrowser } from './local-authoring-browser.js';
import {
  createLocalAuthoringComputer,
  type AuthoringComputerDriver
} from './local-authoring-computer.js';
import { join } from 'node:path';
import { toolUserArguments, type ExecutionPrincipal } from '@keeco/agent-runtime';
import { newEntityId } from '@keeco/ids';
import type { FastifyInstance } from 'fastify';
import type { SqliteDatabase } from '@keeco/storage';
import type { ArtifactService } from '@keeco/artifacts';
import type { ModelCatalogStore } from '@keeco/model-gateway';
import {
  SqliteModelPublicationRevisionStore,
  PersonalLocalModelAccessPolicy
} from '@keeco/model-gateway';
import type { SessionStore } from '@keeco/plugins/builtin/sessions';
import {
  createCreatorRegistryPlugin,
  CreatorRegistry,
  CreatorError,
  type CreatorPin
} from '@keeco/creator-runtime';
import {
  createOptimizationRegistryPlugin,
  OptimizationRegistry,
  OptimizationError
} from '@keeco/optimization-runtime';
import { createAgentOptimizerPlugin, agentOptimizerContribution } from '@keeco/agent-optimizer';
import { createSkillOptimizerPlugin, skillOptimizerContribution } from '@keeco/skill-optimizer';
import { SqliteOptimizationStore } from './local-optimization-store.js';
import { SqliteAkoStore } from './local-ako-store.js';
import { registerSessionOptimizationRoutes } from './session-optimizations.js';
import { createAgentCreatorPlugin, agentCreatorContribution } from '@keeco/agent-creator';
import { createSkillCreatorPlugin, skillCreatorContribution } from '@keeco/skill-creator';
import {
  createCreatorNativeTools,
  creatorSessionOwnedTools,
  createOptimizationNativeTools
} from '@keeco/plugins/builtin/authoring';
import {
  createAuthoringCodingExecution,
  combineAuthoringExecutions,
  type AuthoringExecutionPort,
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
import { workflowAuthoringTools } from '@keeco/plugins/builtin/workflows';
import type { Composition } from '@keeco/plugins';
import { retainedAuthoringMounts } from './local-authoring-mounts.js';

export async function openLocalAuthoring(options: {
  composition: Composition;
  app: FastifyInstance;
  db: SqliteDatabase;
  artifacts: ArtifactService;
  root: string;
  execution?: AuthoringExecutionPort;
  plugins?: AuthoringExecutionPort;
  sandbox?: import('@keeco/agent-runtime/graph').SandboxedGraphRuntime;
  resolvePluginExecution?: Parameters<
    typeof createPersonalCreatorServices
  >[0]['resolvePluginExecution'];
  sandboxImage?: string;
  computerDriver?: AuthoringComputerDriver;
  ownerId?: (actor: { tenantId: string; userId: string }) => Promise<string>;
  catalog: ModelCatalogStore;
  sessions: SessionStore;
  skills: Awaited<ReturnType<typeof openLocalSkills>>;
  agents: Awaited<ReturnType<typeof openLocalAgents>>;
  actor(): Promise<{ tenantId: string; userId: string } | null>;
  creationProofActive?: Parameters<typeof createPersonalCreatorServices>[0]['creationProofActive'];
  creation?: Parameters<typeof createCreatorNativeTools>[0]['creation'];
  modelCall: ReturnType<typeof createGovernedAdHocModelCall>;
  additionalTestModels?: Parameters<
    typeof createPersonalCreatorServices
  >[0]['additionalTestModels'];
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
  const creators = retainedAuthoringMounts(registry);
  const strategies = retainedAuthoringMounts(optimizers);
  await options.composition.mountAll([
    {
      name: '@keeco/creator-runtime',
      plugin: createCreatorRegistryPlugin(registry, creators.mount)
    },
    {
      name: '@keeco/optimization-runtime',
      plugin: createOptimizationRegistryPlugin(optimizers, strategies.mount)
    },
    { name: '@keeco/skill-creator', plugin: createSkillCreatorPlugin() },
    { name: '@keeco/agent-creator', plugin: createAgentCreatorPlugin() },
    { name: '@keeco/skill-optimizer', plugin: createSkillOptimizerPlugin() },
    { name: '@keeco/agent-optimizer', plugin: createAgentOptimizerPlugin() }
  ]);
  let closed = false;
  const recoveries = new Set<Promise<unknown>>();
  const recovering = async <T>(task: () => Promise<T>): Promise<T> => {
    if (closed) throw new CreatorError('creator_code_binding_required');
    const pending = task();
    recoveries.add(pending);
    try {
      return await pending;
    } finally {
      recoveries.delete(pending);
    }
  };
  app.addHook('onClose', async () => {
    closed = true;
    await Promise.allSettled([...archives.values(), ...recoveries]);
  });
  const archives = new Map<
    string,
    Promise<{ creator: CreatorCodeArchive; optimization: OptimizationCodeArchive }>
  >();
  const archiveFor = (actor: { tenantId: string; userId: string }) => {
    if (closed) throw new CreatorError('creator_code_binding_required');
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
        creators.retain(skill);
        creators.retain(agent);
        strategies.retain(skillOptimizer);
        strategies.retain(agentOptimizer);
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
  // The API host retains the builtin creator/optimizer code under its startup
  // lock. The personal host can only start retention once the owner exists.
  // Preparing a cold archive builds its deployment closure, stages the install
  // and imports the pinned code, so warm it outside the message delivery path.
  //
  // A creator command or a session with an existing job can join the same
  // verified archive load if the warmup is still running. Ordinary messages
  // with no authoring state can proceed while the archives are warming.
  const warmup = setInterval(() => {
    void options
      .actor()
      .then((actor) => (actor ? archiveFor(actor) : null))
      .then((pending) => {
        if (pending) clearInterval(warmup);
      })
      .catch(() => {
        /* retry on the next tick; authoring requests also retry a failed retain */
      });
  }, 2000);
  warmup.unref();
  app.addHook('onClose', () => clearInterval(warmup));
  const jobs = await SqliteCreatorStore.open(db);
  const models = new SqliteModelPublicationRevisionStore(db);
  await models.initialize();
  const publications = await SqliteSkillPublicationStore.open(db);
  const authorizeExecution: AuthoringExecutionPort['validate'] = async (actor) => {
    if (!(await canAuthor(actor))) throw new CreatorError('creator_unauthorized');
    const session = await options.sessions.getSession(actor, actor.sessionId);
    if (
      !session ||
      session.ownerType !== 'human' ||
      session.ownerId !== actor.userId ||
      session.lifecycle !== 'open'
    )
      throw new CreatorError('creator_not_found');
  };
  const coding = createAuthoringCodingExecution({
    ...(options.sandboxImage ? { image: options.sandboxImage } : {}),
    authorize: authorizeExecution
  });
  const execution =
    options.execution ??
    combineAuthoringExecutions([
      coding,
      ...(options.plugins ? [options.plugins] : []),
      ...(options.ownerId
        ? [
            createLocalAuthoringBrowser({
              authorize: authorizeExecution,
              subjectId: options.ownerId
            }),
            createLocalAuthoringComputer({
              authorize: authorizeExecution,
              subjectId: options.ownerId,
              ...(options.computerDriver ? { driver: options.computerDriver } : {})
            })
          ]
        : [])
    ]);
  app.get('/api/v1/sessions/:sessionId/authoring-tool-approvals', async (request, reply) => {
    const actor = request.localActor;
    const { sessionId } = request.params as { sessionId: string };
    if (!actor || !(await canAuthor(actor)))
      return reply.code(401).send({ error: { code: 'authentication_required' } });
    try {
      await authorizeExecution({ ...actor, sessionId }, { tools: [], maxToolCalls: 1 });
    } catch (error) {
      if (error instanceof CreatorError && error.code === 'creator_not_found')
        return reply.code(404).send({ error: { code: 'creator_not_found' } });
      throw error;
    }
    const rows = await db.query(
      `SELECT r.id AS run_id, c.id AS call_id, c.capability_id, c.input, c.approval
      FROM agent_runs r JOIN agent_calls c ON c.run_id=r.id
      WHERE r.tenant_id=? AND json_extract(r.input,'$.principal.subject.id')=?
      AND json_extract(r.driver_state,'$.version')='authoring-tools/v1'
      AND json_extract(r.driver_state,'$.ownerSessionId')=? AND r.status='running'
      AND c.status='intended' AND json_extract(c.approval,'$.status')='pending'`,
      [actor.tenantId, actor.userId, sessionId]
    );
    return {
      approvals: rows.rows.map((row) => ({
        runId: String(row.run_id),
        callId: String(row.call_id),
        capability: String(row.capability_id),
        arguments: toolUserArguments(JSON.parse(String(row.input))),
        requestDigest: JSON.parse(String(row.approval)).requestDigest as string
      }))
    };
  });
  const host = createPersonalCreatorServices({
    ...(options.creationProofActive ? { creationProofActive: options.creationProofActive } : {}),
    execution,
    ...(options.sandbox
      ? {
          sandbox: () => ({
            id: options.sandbox!.target.id,
            osIsolation: options.sandbox!.available,
            capabilityIds: []
          }),
          graphDriver: (
            plan: import('@keeco/agent-runtime/graph').GraphPlan,
            signal: AbortSignal
          ) => options.sandbox!.driver(plan, signal)
        }
      : {}),
    ...(options.resolvePluginExecution
      ? { resolvePluginExecution: options.resolvePluginExecution }
      : {}),
    registry,
    optimizers,
    models: options.catalog,
    modelPolicy: new PersonalLocalModelAccessPolicy(options.catalog, async (p) => [p]),
    modelCall: options.modelCall,
    ...(options.additionalTestModels ? { additionalTestModels: options.additionalTestModels } : {}),
    skills: options.skills.service,
    code: {
      async load(pin: CreatorPin) {
        return recovering(async () => {
          const actor = await options.actor();
          if (!actor || !pin.code || pin.code.artifacts.some((a) => a.tenantId !== actor.tenantId))
            throw new CreatorError('creator_code_binding_required');
          return (await archiveFor(actor)).creator.load(pin);
        });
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
  optimizers.setRecovery((pin) =>
    recovering(async () => {
      const actor = await options.actor();
      if (!actor || !pin.code || pin.code.artifacts.some((a) => a.tenantId !== actor.tenantId))
        throw new OptimizationError('optimization_code_binding_required');
      return (await (await archiveFor(actor)).optimization.load(pin)).contribution;
    })
  );
  const ako = await SqliteAkoStore.open(db);
  const optimization = createPersonalOptimizationServices({
    execution,
    ...(options.sandbox
      ? {
          sandbox: () => ({
            id: options.sandbox!.target.id,
            osIsolation: options.sandbox!.available,
            capabilityIds: []
          }),
          graphDriver: (
            plan: import('@keeco/agent-runtime/graph').GraphPlan,
            signal: AbortSignal
          ) => options.sandbox!.driver(plan, signal)
        }
      : {}),
    ...(options.resolvePluginExecution
      ? { resolvePluginExecution: options.resolvePluginExecution }
      : {}),
    registry: optimizers,
    models: options.catalog,
    modelPolicy: new PersonalLocalModelAccessPolicy(options.catalog, async (p) => [p]),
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
        ...assetLocalization({
          name: s.command,
          description: s.description,
          i18n: {
            defaultLocale: 'zh-CN',
            translations: {
              'zh-CN': { name: s.title, description: s.description },
              en: { name: s.titleEn ?? s.command }
            }
          }
        })
      }))
  });
  registerSessionOptimizationRoutes(app, {
    host: optimization,
    resolveActor: (req) => req.localActor ?? null,
    hasOtherInteraction: host.hasOtherInteraction
  });
  const workflowTools = workflowAuthoringTools({
    workflows: options.agents.workflows,
    canAccess: (who, workflow) => workflow.createdBy === who.actor,
    actor: async (run) => {
      const principal = run.input.principal;
      const sessionId = run.input.sessionContext?.sessionId;
      if (
        !principal ||
        principal.subject.kind !== 'user' ||
        !sessionId ||
        principal.tenantId !== run.tenantId
      )
        throw new CreatorError('creator_unauthorized');
      await authorizeExecution(
        { tenantId: run.tenantId, userId: principal.subject.id, sessionId },
        { tools: [], maxToolCalls: 1 }
      );
      const members = await options.sessions.listMemberships({ tenantId: run.tenantId }, sessionId);
      if (
        members.some(
          (member) =>
            member.status === 'active' &&
            member.principalType === 'human' &&
            member.principalId !== principal.subject.id
        )
      )
        throw new CreatorError('creator_unauthorized');
      return { tenantId: run.tenantId, actor: principal.subject.id };
    }
  });
  const development = combineDevelopmentServices(host, optimization);
  return {
    ...host,
    ...development,
    async contextNotices(principal: ExecutionPrincipal, sessionId: string) {
      if (principal.subject.kind !== 'user') return [];
      // An ordinary chat has no authoring context. Check existence before opening
      // the verified code archives. The owning services still authorize every notice.
      const scope = [principal.tenantId, principal.subject.id, sessionId];
      const tasks = await db.query(
        `SELECT 1 FROM session_creations WHERE tenant_id=? AND owner_user_id=? AND session_id=?
         UNION ALL
         SELECT 1 FROM session_optimizations WHERE tenant_id=? AND owner_user_id=? AND session_id=?
         LIMIT 1`,
        [...scope, ...scope]
      );
      return tasks.rows.length ? development.contextNotices(principal, sessionId) : [];
    },
    registry,
    optimization,
    tools: [
      ...workflowTools,
      ...createCreatorNativeTools(
        {
          registry,
          service: () => host.service,
          catalog: (actor) => host.catalog(actor),
          ...(options.creation ? { creation: options.creation } : {})
        },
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
