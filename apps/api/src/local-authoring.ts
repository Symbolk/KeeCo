import { assetLocalization, keecoCreationPlugin } from '@keeco/contracts';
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
  PersonalLocalModelAccessPolicy,
  resolveAuthorizedModelById,
  resolveDefaultModelIdentifier
} from '@keeco/model-gateway';
import type { SessionStore } from '@keeco/plugins/sessions';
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
import {
  createAgentCreatorPlugin,
  agentCreatorContribution,
  creatorAgentSpec
} from '@keeco/agent-creator';
import { createSkillCreatorPlugin, skillCreatorContribution } from '@keeco/skill-creator';
import {
  createCreatorNativeTools,
  creatorSessionOwnedTools,
  createOptimizationNativeTools
} from '@keeco/plugins/authoring';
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
import { SqliteSkillPublicationStore } from '@keeco/plugins/skills';
import { SqliteCreatorStore, SqliteCreatorTestLedger } from './local-creator-store.js';
import { registerSessionCreatorRoutes } from './session-creators.js';
import { workflowAuthoringTools } from '@keeco/plugins/workflows';
import type { Composition } from '@keeco/plugins';
import { retainedAuthoringMounts } from './local-authoring-mounts.js';
import { registerKeeCoCreationRoutes } from './keeco-creation.js';
import { keecoCreationPublisher } from './keeco-creation-publisher.js';
import { creationFiles } from './keeco-creation-candidate.js';
import { creationGuidance } from './keeco-creation-materials.js';
import { workflowEditingCatalog } from '@keeco/plugins/agents';
import { isConnectedModel, type LocalConnectedModels } from './local-connected-models.js';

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
  creationWorkspace?: {
    workspaceId: string;
    connectedModels: Pick<LocalConnectedModels, 'completeText'>;
    plugins(): import('@keeco/plugin-platform').StandardPluginService;
  };
  additionalTestModels?: Parameters<
    typeof createPersonalCreatorServices
  >[0]['additionalTestModels'];
}) {
  const { app, db } = options;
  if (options.creationWorkspace) {
    const { connectedModels, ...workspace } = options.creationWorkspace;
    const publisher = keecoCreationPublisher({
      skills: options.skills.service,
      agents: options.agents,
      artifacts: options.artifacts,
      ...workspace
    });
    await options.composition.mount({
      name: keecoCreationPlugin.packageName,
      projection: {
        key: keecoCreationPlugin.uiKey,
        version: keecoCreationPlugin.version,
        uiService: 'keecoCreation'
      },
      plugin: {
        name: keecoCreationPlugin.entryId,
        apply(ctx) {
          ctx.provide('keecoCreation', { available: true, ...publisher });
        }
      }
    });
    const policy = new PersonalLocalModelAccessPolicy(options.catalog, async (principal) => [
      principal
    ]);
    const ownsSession = async (actor: { tenantId: string; userId: string }, sessionId: string) => {
      const session = await options.sessions.getSession(actor, sessionId);
      return (
        session?.ownerType === 'human' &&
        session.ownerId === actor.userId &&
        session.lifecycle === 'open'
      );
    };
    await registerKeeCoCreationRoutes({
      app,
      db,
      publisher,
      actor: async (request) => {
        const actor = request.localActor;
        const current = await options.actor();
        return actor &&
          current?.tenantId === actor.tenantId &&
          current.userId === actor.userId &&
          options.composition
            .snapshot()
            .some((row) => row.id === keecoCreationPlugin.entryId && row.active)
          ? actor
          : null;
      },
      ownsSession,
      generate: async ({
        actor,
        sessionId,
        kind,
        targetKind,
        mode,
        brief,
        files,
        requestId,
        diagnostic,
        memberTarget
      }) => {
        const guidance = creationGuidance({ kind: targetKind, packageKind: kind, mode });
        const identifier =
          (await resolveDefaultModelIdentifier(options.catalog, policy, actor)) ??
          (!(await options.catalog.getCatalogDefault(actor.tenantId))
            ? await options.additionalTestModels?.defaultIdentifier({ ...actor, sessionId })
            : null);
        if (!identifier) throw Error('请先在能力中心配置可用的默认模型。');
        const binding = isConnectedModel(identifier)
          ? null
          : await resolveAuthorizedModelById(options.catalog, policy, actor, identifier);
        // Connection models can generate text, but Agent releases require a local model revision.
        if (!binding && targetKind === 'Agent' && mode === 'create')
          throw Error('创建智能体需要可固定版本的本地模型。请在能力中心添加模型并设为默认后重试。');
        const example: { agent?: unknown; workflow?: unknown } = {};
        if (binding && (kind === 'Agent' || kind === 'Plugin')) {
          const pin = await options.agents.models.capture(actor, binding.model.id);
          example.agent = creatorAgentSpec({
            key: 'my-agent',
            content: {
              name: '我的智能体',
              description: '',
              instruction: '根据用户输入执行已声明的任务。',
              existingSkillIds: [],
              pluginSelections: [],
              sandbox: false
            },
            resources: {
              model: {
                id: pin.modelId,
                catalogId: pin.catalogId,
                revisionDigest: pin.revisionDigest
              },
              skills: [],
              plugins: []
            },
            newSkills: []
          });
        }
        if (kind === 'Workflow' || kind === 'Plugin') example.workflow = workflowEditingCatalog();
        const instructions = [
          '你是 KeeCo-Creation 的候选产物生成器。仅返回 JSON 对象 {"files":[{"path":"keeco.yaml","text":"…"}]}，包含完整可编辑文本文件。不得发起工具调用、声明测试通过、安装或发布。',
          'keeco.yaml 的 apiVersion 为 keeco.dev/v1alpha1，kind 与请求一致，metadata 声明 DNS name、version、title。Skill 使用 spec.path 指向含 name、description frontmatter 的 skills/<name>/SKILL.md。Agent 和 Workflow 使用 spec.path 指向同名 JSON 定义，metadata.name（定义）与 metadata.title（清单）一致；保留底层定义中的有效模型和授权引用。',
          'Plugin 按实际需要组织 spec.contains 和成员文档。原生模块由 package.json 提供真实入口，用 spec.patches.insert 和 spec.operations 声明模块、输入输出、副作用和权限。生成严格所需的操作。不可凭空引用安装、凭据或资源身份。',
          '采用多文档 keeco.yaml 表达包内成员。清单 spec.contains 声明所有权，spec.uses 声明实际调用或依赖关系。允许 Plugin 包含其他 Plugin、Skill、Agent、Workflow。每个归属明确，引用有目标，不能引入循环依赖。',
          '改进任务保留根资源名和包名，更新发行版本，只修改需求范围内的代码和权限。未能实现的需求应作为随包 README 的限制记录，并且不要替换原有能力。',
          '如果收到 diagnostic，修复校验错误并返回完整替代候选。',
          ...(memberTarget
            ? [
                'memberTarget 限定本次操作。返回完整根插件包，保留根标识和其他成员及文件。除必须更新的根版本外，不修改共享发布配置、权限和依赖声明。',
                'create 仅在 parentKey 下添加一个指定 kind 的直接成员及其确实需要的子成员。保留已有成员，仅补该父级的 contains 和必要的 uses。optimize 只更新 memberKey 的定义和专属文件，保持成员身份及包内归属。',
                '新成员文件放在其声明的 spec.path 或专属目录。约定目录为 plugins、agents、workflows 或 skills 下的成员名称，非默认命名空间放在名称前。共享文件需要用户选择改进整包。'
              ]
            : []),
          ...guidance.instructions
        ];
        const prompt = JSON.stringify({
          skill: guidance.key,
          kind,
          brief,
          files,
          example,
          diagnostic,
          memberTarget
        });
        const beforeDispatch = async () => {
          const current = await options.actor();
          if (
            current?.tenantId !== actor.tenantId ||
            current.userId !== actor.userId ||
            !(await ownsSession(actor, sessionId))
          )
            throw Error('当前会话已不可创作。');
        };
        const result = binding
          ? (
              await options.modelCall({
                tenantId: actor.tenantId,
                userId: actor.userId,
                modelIdentifier: binding.model.id,
                ingressProtocol: binding.route.protocol,
                generate: {
                  instructions,
                  transcript: [{ role: 'user', content: prompt }],
                  tools: [],
                  auditRequestId: `keeco-creation:${guidance.key}:${sessionId}:${requestId}`,
                  stream: false,
                  responseFormat: 'json_object',
                  beforeDispatch
                }
              })
            ).content
          : await connectedModels.completeText(actor, identifier, {
              instruction: instructions.join('\n'),
              prompt,
              signal: AbortSignal.timeout(180_000),
              responseFormat: 'json_object',
              beforeDispatch
            });
        const raw = (result ?? '')
          .trim()
          .replace(/^\x60\x60\x60(?:json)?\s*([\s\S]*?)\s*\x60\x60\x60$/iu, '$1');
        try {
          return creationFiles.parse(JSON.parse(raw).files);
        } catch {
          throw Error('模型没有返回可校验的候选文件，请重试。');
        }
      }
    });
  }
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
    advertiseRegistryCommands: !options.creationWorkspace,
    additionalCommands: () =>
      options.creationWorkspace
        ? []
        : optimizers.list().map((s) => ({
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
    ...(options.creationWorkspace
      ? { commands: { ...development.commands, resolve: async () => null } }
      : {}),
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
