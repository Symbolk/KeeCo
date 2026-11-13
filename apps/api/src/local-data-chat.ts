import { assetLocalization } from '@keeco/contracts';
import { isDeepStrictEqual } from 'node:util';
import { AsyncLocalStorage } from 'node:async_hooks';
import { z } from 'zod';
import { newEntityId } from '@keeco/ids';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { ApplicationError } from '@keeco/app-store';
import type { SqliteDatabase } from '@keeco/storage';
import { PersonalSkillOwner, type SkillService } from '@keeco/skills';
import type { ArtifactService, ArtifactReferenceRetainer } from '@keeco/artifacts';
import type { DocumentStore, DocumentAttachments } from '@keeco/document';
import type { AttachmentTextExtraction } from '@keeco/plugins/builtin/office';
import type { DataProjectFilesPort } from './local-data-project-files.js';
import { localDataResources } from './local-data-resources.js';
import { createDataDirectoryCallCompletion } from './local-data-directory-call.js';
import { dataArchiveSource } from './local-data-archives.js';
import {
  createDataSourceEvidence,
  validateDataDirectoryEvidence,
  type DataSourceEvidence
} from './local-data-source-evidence.js';
import {
  createLocalDataModelSourceValidator,
  type DataModelSourcePorts
} from './local-data-model-sources.js';
import {
  createDataHistorySourceAuthorizer,
  createDataMaintenanceSourceAuthorizer,
  dataHistorySourceAuthority,
  type DataMaintenanceSourceContext,
  type DataHistorySourceContext
} from './local-data-history-source.js';
import { validateDataMethodResult } from './local-data-method-sources.js';
import {
  executorSealFacts,
  isBindingIntact,
  type ExecutionTarget,
  type RunStore,
  type ExecutionPrincipal,
  type BoundSessionPlugin,
  type RunRecord
} from '@keeco/agent-runtime';
import type { SessionPluginSelection } from '@keeco/contracts';
import type {
  StandardActor,
  StandardResourceContext,
  TrustedServicePin
} from '@keeco/plugin-platform';
import { trustedServiceArtifactRetainer } from '@keeco/plugin-platform';
import {
  UnifiedDataStore,
  DataAnswerLedger,
  SqliteDataModelBudget,
  createDataModels,
  analyzeData,
  exploreData,
  queryDataSql,
  dataGraphSchemas,
  mutateDataGraph,
  type DataGraphTool,
  type DataExplorationTool,
  DataPublications,
  dataMethods,
  dataMethodSchemas,
  type DataMethodTool,
  syncDataDirectory,
  consumeDataDirectoryCompletion,
  initializeDataDirectory,
  initializeDataCollections,
  dataCollections,
  dataCollectionSchemas,
  resolveDataCollection,
  withDataCollectionScope,
  withDataRead,
  type DataCollectionTool,
  dataPublicationSchemas,
  type DataPublicationTool,
  DataSettingsStore,
  dataSettingsSchema,
  DataSemanticIndex,
  dataSemanticSchemas,
  textDigest,
  parseTable,
  dataChatCapabilities,
  dataChatSchemas,
  dataChatRegistration,
  isDataSelection,
  type DataInvocation,
  type DataChatTool
} from '@keeco/plugins/builtin/data';
import {
  PersonalLocalModelAccessPolicy,
  type ModelCatalogStore,
  type ProviderCredentialResolver
} from '@keeco/model-gateway';
import type { CordisPluginDocument } from './cordis-plugin-catalog.js';
import { openLocalDataPluginHost } from './local-data-plugin.js';
import { localDataGateway, dataGenerationBody } from './local-data-models.js';
import {
  dataApplicationAccess,
  dataSessionOperations,
  withDataApplicationPolicy
} from './data-application-policy.js';
import {
  DataSourceConsumption,
  recordedDataSourceRetention,
  validateRecordedDataSource
} from './local-data-source-consumption.js';
import {
  dataApplicationEntry,
  validateDataApplicationBinding,
  dataApplicationContextOf,
  validateDataApplicationModule,
  type DataApplicationBinding,
  type DataApplicationPort
} from './local-data-application-binding.js';
import {
  assertSessionEvidenceSourceScope,
  assertSessionMaintenanceEvidenceScope,
  type CapabilityPermissions
} from '@keeco/execution-plane';
const DATA_PACKAGE_NAME = 'keeco-data';

const actorOf = (principal: ExecutionPrincipal): StandardActor => ({
  tenantId: principal.tenantId,
  subjectId: principal.subject.id,
  subjectKind: principal.subject.kind
});
/** Sealed queued runs retain their bytes before a runtime instance is allocated. */
export function localDataArtifactRetainer(db: SqliteDatabase): ArtifactReferenceRetainer {
  const owner = trustedServiceArtifactRetainer(db);
  return {
    retained: async (fact) => {
      if (await owner.retained(fact)) return true;
      if (
        (
          await db.query(
            "SELECT name FROM sqlite_master WHERE type='table' AND name='data_publication_exports'"
          )
        ).rows.length &&
        (
          await db.query(
            'SELECT 1 FROM data_publication_exports WHERE artifact_id=? OR digest=? LIMIT 1',
            [fact.artifactId, fact.digest ?? '']
          )
        ).rows.length
      )
        return true;
      const rows = await db.query(
        `SELECT 1 FROM agent_runs r,json_each(r.binding,'$.pluginComposition') p,json_each(p.value,'$.entry.config.context.assets') a
      WHERE r.status NOT IN ('succeeded','failed','canceled') AND json_extract(p.value,'$.selection.cordis.sourceNamespace')='keeco-data'
      AND (json_extract(a.value,'$.artifactId')=? OR (? IS NOT NULL AND json_extract(a.value,'$.digest')=?)) LIMIT 1`,
        [fact.artifactId, fact.digest, fact.digest]
      );
      return rows.rows.length > 0;
    }
  };
}

export async function mountLocalDataChat(options: {
  app: FastifyInstance;
  db: SqliteDatabase;
  artifacts: ArtifactService;
  skills?: SkillService;
  documents: DocumentStore;
  documentAccess: import('@keeco/document').DocumentConsumerGuard;
  attachments: DocumentAttachments;
  projectFiles?: DataProjectFilesPort;
  extractAttachmentText(
    actor: import('@keeco/document').DocumentActor,
    id: string
  ): Promise<AttachmentTextExtraction>;
  runs: RunStore;
  permissions: CapabilityPermissions;
  publishCapabilities(target: ExecutionTarget | null): void;
  workspaceId: string;
  /** Verified current local account mapping; never request/model supplied identity. */
  identity(userId: string): Promise<{ ownerId: string; tenantId: string } | null>;
  gateway(): Promise<{
    catalog: ModelCatalogStore;
    credentials: ProviderCredentialResolver;
  } | null>;
  application?: DataApplicationPort;
  standardOwners?: Parameters<typeof openLocalDataPluginHost>[0]['owners'];
  isMcpOwnedReady?(bindingId: string): boolean;
  standardReady?(service: import('@keeco/plugin-platform').StandardPluginService): void;
}) {
  const { app, db, runs } = options;
  const incarnation = newEntityId();
  let closed = false;
  const disposeListeners = new Set<() => void>();
  app.addHook('onClose', async () => {
    closed = true;
    for (const listener of disposeListeners) listener();
    disposeListeners.clear();
  });
  const requireApplication = () => {
    if (!options.application || closed) throw new Error('data_application_unavailable');
    return options.application;
  };
  const resolveApplication = async (actor: StandardActor) => {
    if (!(await validActor(actor))) throw new Error('data_account_unavailable');
    const binding = await requireApplication().resolve(actor);
    if (!binding) throw new Error('data_application_unavailable');
    await requireApplication().assert(actor, binding);
    return binding;
  };
  type DataCallAuthority = {
    runId: string;
    callId: string;
    parent: Parameters<CapabilityPermissions['assertApplicationDependency']>[1];
    validateResult?: () => Promise<void>;
    sourceEvidence?: (result: Record<string, unknown>) => DataSourceEvidence;
    directory?: ReturnType<typeof createDataDirectoryCallCompletion>;
  };
  const callAuthority = new AsyncLocalStorage<DataCallAuthority>();
  const validActor = async (actor: StandardActor) => {
    const who = actor.subjectKind === 'user' ? await options.identity(actor.subjectId) : null;
    return who?.tenantId === actor.tenantId ? who : null;
  };
  const runFor = async (actor: StandardActor, runId: string) => {
    const run = await runs.getRun(runId);
    if (
      !(await validActor(actor)) ||
      !run?.binding ||
      run.status !== 'running' ||
      !isDeepStrictEqual(actorOf(run.binding.principal), actor) ||
      run.workspaceId !== options.workspaceId
    )
      throw new Error('data_run_unauthorized');
    if (run.input.sessionContext && !(await runs.revalidateSessionRun?.(run.id))?.ok)
      throw new Error('session_authorization_revoked');
    return run;
  };
  const host = await openLocalDataPluginHost({
    app,
    database: db,
    artifacts: () => options.artifacts,
    ...(options.standardOwners ? { owners: options.standardOwners } : {}),
    ...(options.isMcpOwnedReady ? { isMcpOwnedReady: options.isMcpOwnedReady } : {}),
    ...(options.standardReady ? { onService: options.standardReady } : {}),
    resolveActor: async (request) =>
      request.localActor
        ? actorOf({
            tenantId: request.localActor.tenantId,
            workspaceId: options.workspaceId,
            subject: { kind: 'user', id: request.localActor.userId },
            source: 'http-session',
            delegatedBy: null
          })
        : null,
    authority: {
      authorize: async (actor, _action, target) => {
        if (!(await validActor(actor))) return false;
        if (target.scopeKind === 'user' && target.scopeId !== actor.subjectId) return false;
        if (target.scopeKind === 'workspace' && target.scopeId !== options.workspaceId)
          return false;
        if (target.installationId) {
          const installation = await host.store.transactStandard(actor.tenantId, (state) =>
            state.installations.find((i) => i.id === target.installationId)
          );
          return (
            !!installation &&
            (installation.scopeKind === 'tenant' ||
              (installation.scopeKind === 'user' && installation.scopeId === actor.subjectId) ||
              (installation.scopeKind === 'workspace' &&
                installation.scopeId === options.workspaceId))
          );
        }
        return true;
      }
    },
    publisher: () => null,
    authorizeRun: async (actor, runId) => {
      try {
        await runFor(actor, runId);
        return true;
      } catch {
        return false;
      }
    },
    ports: () => ({})
  });
  const budget = await SqliteDataModelBudget.open(db);
  const settings = await DataSettingsStore.open(db);
  const answerLedger = await DataAnswerLedger.open(db);
  const preparedData = await UnifiedDataStore.open(
    db,
    {
      read: async () => {
        throw new Error('data_probe_read_denied');
      }
    },
    {},
    {
      authorize: async () => {
        throw new Error('data_probe_use_denied');
      }
    }
  );
  // Prepare every supported store before admitting the native application.
  // These owners refuse content access; only the existing schema migrations run.
  await DataPublications.open(db, preparedData);
  await DataSemanticIndex.open(db);
  await initializeDataCollections(db);
  await initializeDataDirectory(db);
  const withManagement = async <T>(
    actor: StandardActor,
    capability: DataChatTool,
    reply: FastifyReply,
    task: () => Promise<T>
  ) => {
    try {
      const binding = await resolveApplication(actor);
      return await requireApplication().withCommit(actor, binding, () =>
        withDataApplicationPolicy(options.permissions, db, actor.subjectId, capability, task)
      );
    } catch (error) {
      if (
        (error instanceof ApplicationError &&
          ['app_unavailable', 'app_conflict', 'app_revoked'].includes(error.code)) ||
        (error instanceof Error && error.message === 'data_application_unavailable')
      )
        return reply.code(409).send({
          error: {
            code: 'data_application_unavailable',
            message: '数据应用当前不可用，请在“我的应用”中检查启用状态或重试加载。'
          }
        });
      throw error;
    }
  };
  // This account-management view has no resource reader or model adapter.
  // It cannot broaden the sources a conversation may query.
  const sourceManagement = async (request: import('fastify').FastifyRequest) => {
    const local = request.localActor;
    if (!local) throw Object.assign(new Error('请先验证账号身份。'), { statusCode: 401 });
    const actor: StandardActor = {
      tenantId: local.tenantId,
      subjectId: local.userId,
      subjectKind: 'user'
    };
    const who = await validActor(actor);
    if (!who) throw Object.assign(new Error('账号暂不可用。'), { statusCode: 403 });
    const inv: DataInvocation = {
      subjectId: who.ownerId,
      operationId: newEntityId(),
      installationId: '',
      releaseDigest: '',
      signal: new AbortController().signal
    };
    const data = await UnifiedDataStore.open(
      db,
      {
        read: async () => {
          throw new Error('data_management_content_read_denied');
        }
      },
      {},
      {
        authorize: async () => {
          if ((await validActor(actor))?.ownerId !== who.ownerId)
            throw Object.assign(new Error('账号授权已变化，请重新读取。'), { statusCode: 403 });
        }
      }
    );
    return { data, inv, actor };
  };
  app.get('/api/v1/data/sources', async (request, reply) => {
    reply.header('cache-control', 'private, no-store');
    const query = z
      .object({ after: z.uuidv7().optional(), search: z.string().max(200).optional() })
      .safeParse(request.query);
    if (!query.success) return reply.code(400).send({ error: { code: 'invalid_cursor' } });
    const { data, inv, actor } = await sourceManagement(request);
    return withManagement(actor, 'data.sources', reply, () =>
      data.ownedSources(inv, query.data.after, query.data.search)
    );
  });
  app.post('/api/v1/data/sources/remove', async (request, reply) => {
    reply.header('cache-control', 'private, no-store');
    const body = z.strictObject({ generationId: z.uuidv7() }).safeParse(request.body);
    if (!body.success) return reply.code(400).send({ error: { code: 'invalid_source' } });
    const { data, inv, actor } = await sourceManagement(request);
    try {
      return await withManagement(actor, 'data.remove', reply, () =>
        data.forgetSource(inv, body.data.generationId)
      );
    } catch (error) {
      if (error instanceof Error && error.message === 'data_source_unavailable')
        return reply.code(409).send({
          error: {
            code: 'data_source_unavailable',
            message: '资料已移除或发生变化，请刷新后核对。'
          }
        });
      throw error;
    }
  });
  const availableEmbeddings = async (actor: StandardActor) => {
    const deps = await options.gateway();
    if (!deps) return [];
    const policy = new PersonalLocalModelAccessPolicy(deps.catalog);
    const result = [];
    for (const model of await deps.catalog.listModels(actor.tenantId, { status: 'enabled' })) {
      if (
        !model.modelTypes.includes('embedding') ||
        !(await policy.canUse({ tenantId: actor.tenantId, userId: actor.subjectId }, model))
      )
        continue;
      const routes = await deps.catalog.listRoutes(actor.tenantId, model.id);
      let configured = false;
      for (const route of routes) {
        if (route.status !== 'enabled' || route.protocol !== 'openai.embeddings') continue;
        const provider = await deps.catalog.getProvider(actor.tenantId, route.providerId);
        if (provider?.status === 'active' && provider.credentialRef) configured = true;
      }
      if (!configured) continue;
      result.push(model);
    }
    return result;
  };
  app.get('/api/v1/data/settings', async (request, reply) => {
    const local = request.localActor;
    if (!local) return reply.code(401).send({ error: { code: 'unauthenticated' } });
    const actor: StandardActor = {
      tenantId: local.tenantId,
      subjectId: local.userId,
      subjectKind: 'user'
    };
    const who = await validActor(actor);
    if (!who) return reply.code(403).send({ error: { code: 'data_account_unavailable' } });
    return withManagement(actor, 'data.status', reply, async () => {
      const value = await settings.read(who.ownerId);
      const models = (await availableEmbeddings(actor)).map((model) => ({
        id: model.id,
        name: model.name
      }));
      return {
        ...value,
        models,
        status: !value.embeddingModelId
          ? 'unconfigured'
          : models.some((model) => model.id === value.embeddingModelId)
            ? 'configured'
            : 'unavailable'
      };
    });
  });
  app.post('/api/v1/data/settings', async (request, reply) => {
    const local = request.localActor;
    if (!local) return reply.code(401).send({ error: { code: 'unauthenticated' } });
    const actor: StandardActor = {
      tenantId: local.tenantId,
      subjectId: local.userId,
      subjectKind: 'user'
    };
    const who = await validActor(actor);
    if (!who) return reply.code(403).send({ error: { code: 'data_account_unavailable' } });
    const value = dataSettingsSchema.safeParse(request.body);
    if (!value.success) return reply.code(400).send({ error: { code: 'data_settings_invalid' } });
    try {
      return await withManagement(actor, 'data.index', reply, async () => {
        if (
          value.data.embeddingModelId &&
          !(await availableEmbeddings(actor)).some(
            (model) => model.id === value.data.embeddingModelId
          )
        )
          throw Object.assign(new Error('data_embedding_model_unavailable'), { statusCode: 400 });
        return settings.save(who.ownerId, value.data);
      });
    } catch (error) {
      if (error instanceof Error && error.message === 'data_settings_conflict')
        return reply.code(409).send({ error: { code: error.message } });
      if (error instanceof Error && error.message === 'data_embedding_model_unavailable')
        return reply.code(400).send({ error: { code: error.message } });
      throw error;
    }
  });
  const perform = async (
    pin: Pick<TrustedServicePin, 'actor' | 'runId'> & {
      context: Pick<StandardResourceContext, 'installationId' | 'revisionDigest'>;
      application: DataApplicationBinding;
    },
    raw: unknown,
    signal: AbortSignal
  ) => {
    const input = z
      .strictObject({
        tool: z.enum(Object.keys(dataChatSchemas) as [DataChatTool, ...DataChatTool[]]),
        args: z.unknown()
      })
      .parse(raw);
    const args = dataChatSchemas[input.tool].parse(input.args);
    const who = await validActor(pin.actor);
    if (!who) throw new Error('data_account_unavailable');
    const application = pin.application;
    if (application.installationId !== pin.context.installationId)
      throw new Error('data_application_scope_mismatch');
    const withCommit = <T>(task: () => Promise<T>) =>
      requireApplication().withCommit(pin.actor, application, task);
    // Original source owners use their own DB handle. Keep the application
    // predicates active through source consumption and metadata commit, not only data indexing.
    const { database: dataDb, withAccess: withSourceAccess } = dataApplicationAccess(
      options.permissions,
      db,
      pin.actor.subjectId,
      input.tool,
      withCommit,
      () => requireApplication().assert(pin.actor, application)
    );
    const sourceRun = await runFor(pin.actor, pin.runId);
    const projectSessionId = sourceRun.input.sessionContext?.sessionId;
    if (!projectSessionId) throw new Error('data_session_scope_required');
    const inv: DataInvocation = {
      subjectId: who.ownerId,
      sessionId: projectSessionId,
      operationId: pin.runId,
      installationId: pin.context.installationId,
      releaseDigest: pin.context.revisionDigest,
      signal
    };
    const validate = async () => {
      signal.throwIfAborted();
      const run = await runFor(pin.actor, pin.runId);
      const call = callAuthority.getStore();
      await options.permissions.assertCall(
        run,
        input.tool,
        input.args as Record<string, unknown>,
        call?.runId === run.id ? call.callId : undefined
      );
      await requireApplication().assert(pin.actor, application);
    };
    const withCallSourceDependencies = async <T>(task: () => Promise<T>) => {
      const run = await runFor(pin.actor, pin.runId);
      const call = callAuthority.getStore();
      if (call?.runId !== run.id) throw new Error('data_call_authority_missing');
      return options.permissions.withApplicationCallDependencies(run, call.parent, task);
    };
    const validateModelInput = () =>
      withCommit(() =>
        withDataApplicationPolicy(
          options.permissions,
          db,
          pin.actor.subjectId,
          input.tool,
          async () => {
            await validate();
            await withCallSourceDependencies(() =>
              withDataCollectionScope(dataDb, publicationInvocation, () =>
                sourceConsumption.validate()
              )
            );
          }
        )
      );
    const actor = {
      tenantId: pin.actor.tenantId,
      userId: pin.actor.subjectId,
      admin: false,
      managementScope: 'own' as const
    };
    let models: ReturnType<typeof createDataModels> | undefined;
    const getModels = async () => {
      if (models) return models;
      const deps = await options.gateway();
      if (!deps) throw new Error('data_model_gateway_unavailable');
      const run = await runFor(pin.actor, pin.runId);
      const generation = run.binding!.model?.identifier;
      const entry = run.binding!.pluginComposition?.find((item) => isDataSelection(item.selection));
      const selectedSettings = dataSettingsSchema.parse(
        (entry?.entry.config as { dataSettings?: unknown } | undefined)?.dataSettings ?? {}
      );
      const semantic = Object.hasOwn(dataSemanticSchemas, input.tool);
      const embedding =
        semantic && selectedSettings.embeddingModelId
          ? (await availableEmbeddings(pin.actor)).find(
              (model) => model.id === selectedSettings.embeddingModelId
            )
          : undefined;
      if (semantic && selectedSettings.embeddingModelId && !embedding)
        throw new Error('data_embedding_model_unavailable');
      const embeddingProfile = embedding
        ? textDigest(
            JSON.stringify({
              model: embedding,
              routes: await deps.catalog.listRoutes(actor.tenantId, embedding.id)
            })
          )
        : undefined;
      if (!generation) throw new Error('data_generation_model_unavailable');
      models = createDataModels({
        governedNative: await localDataGateway(db, deps.catalog, deps.credentials),
        principal: async () => actor,
        validate: validateModelInput,
        ...(embedding && embeddingProfile
          ? {
              validateEmbedding: async () => {
                await validateModelInput();
                const current = (await availableEmbeddings(pin.actor)).find(
                  (model) => model.id === embedding.id
                );
                if (
                  !current ||
                  textDigest(
                    JSON.stringify({
                      model: current,
                      routes: await deps.catalog.listRoutes(actor.tenantId, current.id)
                    })
                  ) !== embeddingProfile
                )
                  throw new Error('data_embedding_configuration_changed');
              }
            }
          : {}),
        reserve: (ctx, kind) => budget.reserve(ctx, kind),
        prepareGeneration: async (body) => {
          const current = await runFor(pin.actor, pin.runId);
          const bound = current.binding!.model!;
          const record = bound.modelCatalogId
            ? await deps.catalog.getModel(actor.tenantId, bound.modelCatalogId)
            : null;
          if (bound.modelCatalogId && !record) throw Error('data_generation_model_unavailable');
          return dataGenerationBody({
            protocol: bound.routeProtocol,
            capabilities: record?.protocolCapabilities,
            ...(bound.parameterProfileDigest
              ? { profileDigest: bound.parameterProfileDigest }
              : {}),
            ...(bound.parameters ? { selections: bound.parameters } : {}),
            body
          });
        },
        models: {
          generation,
          generationProtocol: run.binding!.model?.routeProtocol ?? 'openai.chat',
          ...(embedding && embeddingProfile ? { embedding: embedding.id, embeddingProfile } : {})
        }
      });
      return models;
    };
    let publicationInvocation: DataInvocation = {
      ...inv,
      ...(projectSessionId ? { sessionId: projectSessionId } : {})
    };
    if ('collectionId' in args && typeof args.collectionId === 'string')
      publicationInvocation = await resolveDataCollection(
        dataDb,
        publicationInvocation,
        args.collectionId
      );
    const { guardedDocuments, attachments, projectFiles, resources, resolveActor } =
      localDataResources({
        documents: options.documents,
        documentAccess: options.documentAccess,
        attachments: options.attachments,
        artifacts: options.artifacts,
        extractAttachmentText: options.extractAttachmentText,
        ...(options.projectFiles ? { projectFiles: options.projectFiles } : {}),
        actor,
        sessionId: projectSessionId,
        subjectId: inv.subjectId,
        invocation: inv,
        signal,
        validate,
        authorizeProject: async (path, operation = 'read') => {
          await validate();
          const run = await runFor(pin.actor, pin.runId);
          const call = callAuthority.getStore();
          if (call?.runId !== run.id) throw new Error('data_call_authority_missing');
          await options.permissions.assertApplicationDependency(
            run,
            call.parent,
            operation === 'list' ? 'project.files.list' : 'project.files.read',
            operation === 'list' ? { prefix: path } : { path }
          );
        }
      });
    const sourceConsumption = new DataSourceConsumption(resources);
    const data = await UnifiedDataStore.open(
      dataDb,
      sourceConsumption.resources,
      input.tool !== 'data.query' && !['data.index', 'data.search.semantic'].includes(input.tool)
        ? {}
        : await getModels(),
      {
        authorize: validate,
        withRead: (_invocation, task) =>
          withSourceAccess(() =>
            withCallSourceDependencies(() =>
              withDataCollectionScope(dataDb, publicationInvocation, task)
            )
          )
      }
    );
    const activeCall = callAuthority.getStore();
    if (activeCall?.runId === pin.runId) {
      activeCall.validateResult = validateModelInput;
      activeCall.sourceEvidence = (result) =>
        createDataSourceEvidence(input.tool, inv, sourceConsumption.snapshot(), result);
    }
    let executed = false;
    const execute = async () => {
      if (Object.hasOwn(dataMethodSchemas, input.tool)) {
        if (!options.skills) throw new Error('data_skill_owner_unavailable');
        const owner = new PersonalSkillOwner<DataInvocation>(options.skills, async () => {
          await validate();
          const current = await validActor(pin.actor);
          return current && current.ownerId === inv.subjectId
            ? { subjectId: current.ownerId, tenantId: current.tenantId }
            : null;
        });
        const result = await dataMethods(owner, inv, input.tool as DataMethodTool, args);
        if (!activeCall || activeCall.runId !== pin.runId)
          throw new Error('data_call_authority_missing');
        // The source is the original personal skill owner, not an invented data generation.
        const original: unknown = JSON.parse(JSON.stringify(result));
        activeCall.validateResult = async () => {
          await validateModelInput();
          await validateDataMethodResult(owner, inv, input.tool as DataMethodTool, args, original);
          await validateModelInput();
        };
        return result;
      }
      if (Object.hasOwn(dataCollectionSchemas, input.tool))
        return dataCollections(dataDb, data.authority, inv, input.tool as DataCollectionTool, args);
      if (input.tool === 'data.directory.sync') {
        if (!projectFiles) throw new Error('data_project_files_unavailable');
        const result = await syncDataDirectory(
          dataDb,
          data,
          projectFiles,
          publicationInvocation,
          args
        );
        // The owner has completed its operation even if a later writer check is canceled.
        executed = true;
        if (!activeCall?.directory) throw new Error('data_call_authority_missing');
        activeCall.directory.complete(result);
        activeCall.sourceEvidence = (body) => {
          if (!isDeepStrictEqual(body, result)) throw new Error('data_directory_evidence_invalid');
          return createDataSourceEvidence(input.tool, inv, sourceConsumption.snapshot(), result);
        };
        return result;
      }
      if (input.tool === 'data.status') {
        return withDataRead(data.authority, inv, async () => {
          const rows = await data.catalog(inv);
          // Reauthorize original resources before revealing their metadata.
          const sources = [];
          for (const row of rows) {
            await data.resources.read(inv, row.source);
            const resource = row.source.resource;
            const name =
              resource.kind === 'keeco' && resource.owner === 'project-file'
                ? (await projectFiles!.fromSource(row.source)).name
                : resource.kind === 'keeco' && resource.owner === 'artifact'
                  ? (await options.attachments.read(await resolveActor(), resource.entityId)).name
                  : resource.kind === 'keeco' && resource.owner === 'document'
                    ? (
                        await guardedDocuments.readDocument(
                          await resolveActor(),
                          resource.entityId,
                          Number(row.source.revision)
                        )
                      ).sourceName
                    : undefined;
            sources.push({ name, surface: row.kind, generationId: row.id, source: row.source });
          }
          return {
            installationId: pin.context.installationId,
            releaseDigest: pin.context.revisionDigest,
            sources
          };
        });
      }
      if (input.tool === 'data.addText' || input.tool === 'data.import.records') {
        const value = dataChatSchemas[input.tool].parse(args);
        const structured = input.tool === 'data.import.records';
        const name = value.name.replace(/[\\/]/g, '_') + (structured ? '.json' : '.md');
        const text = 'text' in value ? value.text : JSON.stringify(value.records);
        const sourceActor = await resolveActor();
        const file = await withSourceAccess(() =>
          options.attachments.publish(sourceActor, {
            id: newEntityId(),
            importKey: textDigest(
              JSON.stringify([
                'data-source',
                inv.subjectId,
                inv.operationId,
                callAuthority.getStore()?.callId,
                input.tool,
                textDigest(text)
              ])
            ),
            name,
            mediaType: structured ? 'application/json' : 'text/markdown',
            content: Buffer.from(text)
          })
        );
        const original = await attachments.read(file.artifactId ?? file.id);
        const current = await data.originalForResource(inv, original.source);
        if (current && isDeepStrictEqual(current.source, original.source))
          return { generationId: current.id, source: original.source, replayed: true };
        const saved = structured
          ? await data.storeStructured(inv, original.source, original.name, null)
          : await data.store(inv, original.source, 'document', null, original.name);
        return { ...saved, replayed: false, attachmentId: file.id };
      }
      if (input.tool === 'data.ingest') {
        const value = dataChatSchemas['data.ingest'].parse(args);
        if ([value.projectPath, value.filename, value.documentId].filter(Boolean).length > 1)
          throw new Error('data_source_ambiguous');
        if (value.projectPath) {
          if (!projectFiles) throw new Error('data_project_files_unavailable');
          const file = await projectFiles.read(value.projectPath);
          const header = /\.csv$/i.test(file.name) ? parseTable(file.text).columns : [];
          const surface =
            value.surface ??
            (/\.csv$/i.test(file.name)
              ? ['subject', 'relation', 'object'].every((c) => header.includes(c))
                ? 'graph'
                : 'table'
              : 'document');
          const current = await data.originalForResource(inv, file.source);
          const replayed =
            !!current && current.kind === surface && isDeepStrictEqual(current.source, file.source);
          const stored = replayed
            ? { generationId: current.id, source: current.source }
            : /\.(json|jsonl|ndjson|xlsx)$/i.test(file.name) && !value.surface
              ? await data.storeStructured(
                  inv,
                  file.source,
                  file.name,
                  value.expectedGeneration === undefined
                    ? (current?.id ?? null)
                    : value.expectedGeneration
                )
              : await data.store(
                  inv,
                  file.source,
                  surface,
                  value.expectedGeneration === undefined
                    ? (current?.id ?? null)
                    : value.expectedGeneration,
                  file.name
                );
          return { status: 'ready', files: [{ name: file.name, surface, ...stored, replayed }] };
        }
        if (!value.documentId) {
          const run = await runFor(pin.actor, pin.runId);
          // Only host-prepared attachment source metadata conveys authority. Never parse IDs
          // from prose, model arguments, filenames or arbitrary tool output.
          const groups = new Map<string, Map<string, string>>();
          for (const section of run.input.sessionContext?.sections ?? []) {
            if (section.role !== 'input' || !section.inputId) continue;
            for (const part of section.contentParts ?? []) {
              if (!('source' in part) || part.source?.kind !== 'attachment') continue;
              if (!part.source.digest) throw new Error('data_attachment_version_missing');
              const group = groups.get(section.inputId) ?? new Map<string, string>();
              group.set(part.source.attachmentId, part.source.digest);
              groups.set(section.inputId, group);
            }
          }
          const refs = value.filename
            ? new Map([...groups.values()].flatMap((g) => [...g]))
            : [...groups.values()].at(-1);
          if (!refs?.size) {
            const hasProject =
              (await options.projectFiles?.hasProject?.(actor, projectSessionId)) ?? false;
            return {
              status: 'needs_input',
              message: hasProject
                ? '当前聊天没有上传附件。若文件属于当前项目，请先调用 project.files.list 查找，再用 projectPath 接入本地文件夹中的文件；这不表示项目没有文件。'
                : '当前聊天没有上传附件，也没有可用的关联项目。不要调用项目文件工具。若任务不依赖已有资料，请直接继续；需要特定资料时再请用户提供。'
            };
          }
          const selected = [];
          for (const [id, digest] of refs) {
            const file = await options.attachments.read(await resolveActor(), id);
            if (value.filename && file.name !== value.filename) continue;
            selected.push({ id, digest });
          }
          if (value.filename && selected.length !== 1)
            return {
              status: 'needs_input',
              message: selected.length
                ? '有多个同名文件，请重新上传需要处理的文件。'
                : '当前聊天中没有这个文件，请上传需要处理的文件。'
            };
          const results = [];
          for (const { id, digest } of selected) {
            const file = await attachments.read(id);
            if (file.source.digest !== digest) throw new Error('data_source_changed');
            const header = /\.csv$/i.test(file.name) ? parseTable(file.text).columns : [];
            const surface =
              value.surface ??
              (/\.csv$/i.test(file.name)
                ? ['subject', 'relation', 'object'].every((c) => header.includes(c))
                  ? 'graph'
                  : 'table'
                : 'document');
            const current = await data.originalForResource(inv, file.source);
            const replayed =
              !!current &&
              current.kind === surface &&
              isDeepStrictEqual(current.source, file.source);
            const stored = replayed
              ? { generationId: current.id, source: current.source }
              : /\.(json|jsonl|ndjson|xlsx)$/i.test(file.name) && !value.surface
                ? await data.storeStructured(inv, file.source, file.name, current?.id ?? null)
                : await data.store(inv, file.source, surface, current?.id ?? null, file.name);
            results.push({ name: file.name, surface, ...stored, replayed });
          }
          return { status: 'ready', files: results };
        }
        const doc = await guardedDocuments.readDocument(actor, value.documentId, 0);
        if (doc.format !== 'text') throw new Error('data_source_format_unsupported');
        const source = {
          resource: { kind: 'keeco' as const, owner: 'document', entityId: doc.id },
          revision: String(doc.version),
          digest: `sha256:${doc.digest.replace(/^sha256:/, '')}`,
          readMode: 'conditional' as const
        };
        const current = await data.originalForResource(inv, source);
        const surface = value.surface ?? 'document';
        if (current && current.kind === surface && isDeepStrictEqual(current.source, source))
          return { generationId: current.id, source, replayed: true };
        return {
          ...(await data.store(
            inv,
            source,
            surface,
            value.expectedGeneration === undefined
              ? (current?.id ?? null)
              : value.expectedGeneration,
            doc.sourceName
          )),
          replayed: false
        };
      }
      if (input.tool === 'data.remove')
        return data.forgetSource(inv, dataChatSchemas['data.remove'].parse(args).generationId);
      if (Object.hasOwn(dataGraphSchemas, input.tool))
        return mutateDataGraph(data, inv, input.tool as DataGraphTool, args);
      if (['data.index', 'data.index.status', 'data.index.remove'].includes(input.tool))
        return (await DataSemanticIndex.open(dataDb)).call(
          data,
          data.models,
          inv,
          input.tool as 'data.index' | 'data.index.status' | 'data.index.remove',
          args
        );
      if (Object.hasOwn(dataPublicationSchemas, input.tool)) {
        const publications = await DataPublications.open(dataDb, data, {
          put: async (content, name, idempotencyKey) => {
            await validate();
            const saved = await withSourceAccess(() =>
              options.artifacts.put({
                tenantId: actor.tenantId,
                createdBy: actor.userId,
                name,
                mediaType: 'application/json',
                idempotencyKey,
                recoveryPolicy: 'retire-on-interruption',
                content: (async function* () {
                  yield Buffer.from(content);
                })(),
                expectedDigest: textDigest(content)
              })
            );
            return { artifactId: saved.record.id, digest: saved.record.digest! };
          },
          read: (artifactId, expectedDigest) =>
            sourceConsumption.resources.read(
              publicationInvocation,
              dataArchiveSource(artifactId, expectedDigest)
            )
        });
        return publications.call(publicationInvocation, input.tool as DataPublicationTool, args);
      }
      if ('readId' in args && typeof args.readId === 'string') {
        const publications = await DataPublications.open(dataDb, data);
        const reader = await publications.reader(publicationInvocation, args.readId);
        return {
          readId: args.readId,
          revisionId: reader.revisionId,
          result:
            input.tool === 'data.query'
              ? await analyzeData(
                  { ...reader.view, models: data.models },
                  publicationInvocation,
                  args
                )
              : input.tool === 'data.search.semantic'
                ? await (
                    await DataSemanticIndex.open(dataDb)
                  ).call(reader.view, data.models, publicationInvocation, input.tool, args)
                : input.tool === 'data.sql'
                  ? await queryDataSql(reader.view, publicationInvocation, args)
                  : await exploreData(
                      reader.view,
                      publicationInvocation,
                      input.tool as DataExplorationTool,
                      args
                    )
        };
      }
      await (
        await DataPublications.open(dataDb, data)
      ).assertLiveReadAllowed(publicationInvocation);
      if (input.tool === 'data.query') return analyzeData(data, inv, args);
      if (input.tool === 'data.sql') return queryDataSql(data, inv, args);
      if (input.tool === 'data.search.semantic')
        return (await DataSemanticIndex.open(dataDb)).call(
          data,
          data.models,
          inv,
          input.tool,
          args
        );
      return exploreData(data, inv, input.tool as DataExplorationTool, args);
    };
    const executeOnce = async () => {
      const result = await execute();
      executed = true;
      return result;
    };
    try {
      // Ingestion has no model client. Keep its original reads and indexing
      // inside one application use scope, retaining every live source check
      // and commit predicate. Model calls and usage settlement stay outside it.
      const result =
        input.tool === 'data.ingest' ? await withSourceAccess(executeOnce) : await executeOnce();
      await validateModelInput();
      return result;
    } catch (error) {
      if (executed && error instanceof Error)
        Object.assign(error, { dataOperationCompleted: true });
      throw error;
    }
  };
  let published = false;
  const publish = (enabled: boolean) => {
    if (published === enabled) return;
    options.publishCapabilities(enabled ? target : null);
    published = enabled;
  };
  const selected = async (principal: ExecutionPrincipal, selection: SessionPluginSelection) => {
    if (
      !isDataSelection(selection) ||
      ('config' in selection && selection.config && Object.keys(selection.config).length)
    )
      throw new Error('data_selection_invalid');
    if (
      !selection.operations.length ||
      new Set(selection.operations).size !== selection.operations.length ||
      selection.operations.some((id) => !Object.hasOwn(dataChatSchemas, id))
    )
      throw new Error('data_operation_invalid');
    const actor = actorOf(principal);
    const application = await resolveApplication(actor);
    publish(true);
    const who = await validActor(actor);
    if (!who) throw new Error('data_account_unavailable');
    return dataApplicationEntry(
      application,
      [...selection.operations],
      await settings.read(who.ownerId)
    );
  };
  const target: ExecutionTarget = {
    id: 'keeco-data-chat',
    kind: 'local-trusted',
    trusted: true,
    canExecute: (id) => Object.hasOwn(dataChatSchemas, id),
    describeCapability: (id) => dataChatCapabilities.find((c) => c.id === id) ?? null,
    async execute(command, runtime) {
      const receipt = { attemptId: command.attemptId, leaseGeneration: command.leaseGeneration };
      const signal = runtime?.signal ?? AbortSignal.timeout(30000);
      const sideEffect =
        dataChatCapabilities.find((capability) => capability.id === command.capabilityId)
          ?.sideEffect ?? 'none';
      let completed = false;
      try {
        signal.throwIfAborted();
        const invocation = z
          .object({ runId: z.string(), bindingDigest: z.string(), generation: z.number().int() })
          .parse(command.input.invocation);
        const run = await runs.getRun(invocation.runId);
        if (!run?.binding) throw new Error('data_run_binding_missing');
        const actor = actorOf(run.binding.principal);
        await runFor(actor, run.id);
        const bound = run.binding.tools.find((t) => t.capability === command.capabilityId);
        if (
          !bound ||
          command.target.id !== target.id ||
          command.target.kind !== target.kind ||
          bound.capabilityVersion !== command.capabilityVersion ||
          invocation.bindingDigest !== run.binding.closureDigest ||
          invocation.generation !== run.leaseGeneration ||
          command.leaseGeneration !== run.leaseGeneration ||
          command.authorization.subject !== `user:${actor.subjectId}` ||
          command.authorization.tenantId !== actor.tenantId ||
          command.authorization.workspaceId !== options.workspaceId
        )
          throw new Error('data_command_mismatch');
        const entry = run.binding.pluginComposition?.find((e) => isDataSelection(e.selection));
        if (
          !entry ||
          !entry.selection.operations.includes(command.capabilityId) ||
          !Object.hasOwn(dataChatSchemas, command.capabilityId)
        )
          throw new Error('data_operation_not_granted');
        const { invocation: _internal, ...args } = command.input;
        dataChatSchemas[command.capabilityId as DataChatTool].parse(args);
        await options.permissions.assertCall(run, command.capabilityId, args, command.callId);
        const application = await validateDataApplicationBinding(
          requireApplication(),
          actor,
          entry
        );
        const context = {
          installationId: application.installationId,
          revisionDigest: application.artifactDigest
        };
        if (context.installationId !== application.installationId)
          throw new Error('data_application_scope_mismatch');
        await withDataApplicationPolicy(
          options.permissions,
          db,
          actor.subjectId,
          command.capabilityId as DataChatTool,
          async () => undefined
        );
        const callScope: DataCallAuthority = {
          runId: run.id,
          callId: command.callId,
          parent: {
            capability: command.capabilityId,
            arguments: args,
            origin: {
              kind: 'executing',
              callId: command.callId,
              attemptId: command.attemptId,
              generation: command.leaseGeneration,
              bindingDigest: invocation.bindingDigest
            }
          }
        };
        if (command.capabilityId === 'data.directory.sync')
          callScope.directory = createDataDirectoryCallCompletion(run.id, callScope.parent, signal);
        try {
          const result = await callAuthority.run(callScope, () =>
            perform(
              { actor, runId: run.id, context, application },
              { tool: command.capabilityId, args },
              signal
            )
          );
          completed = true;
          const output = await requireApplication().withCommit(actor, application, () =>
            withDataApplicationPolicy(
              options.permissions,
              db,
              actor.subjectId,
              command.capabilityId as DataChatTool,
              async () => {
                if (!callScope.validateResult) throw new Error('data_result_authority_missing');
                await callAuthority.run(callScope, callScope.validateResult);
                if (command.capabilityId === 'data.query') {
                  const who = await validActor(actor);
                  if (!who) throw new Error('data_account_unavailable');
                  await answerLedger.record(who.ownerId, run.id, run.binding!.bindingId, result);
                }
                if (
                  !callScope.sourceEvidence ||
                  !result ||
                  typeof result !== 'object' ||
                  Array.isArray(result)
                )
                  throw new Error('data_result_source_evidence_missing');
                const body = result as Record<string, unknown>;
                return { ...body, dataSourceEvidence: callScope.sourceEvidence(body) };
              }
            )
          );
          return {
            ...receipt,
            outcome: 'succeeded',
            output: JSON.parse(JSON.stringify(output)) as Record<string, unknown>,
            effectReport: { sideEffect, completed: true }
          };
        } finally {
          callScope.directory?.close();
        }
      } catch (error) {
        return {
          ...receipt,
          outcome: signal.aborted ? 'canceled' : 'failed',
          error: {
            code: 'data_call_failed',
            message: [
              error instanceof Error ? error.message : 'Data operation failed',
              ...(command.capabilityId === 'data.query'
                ? [
                    'DataMind 查询未完成，未产生可核验结果。需如实报告失败，不得将自行计算或附件预览作为成功核验。'
                  ]
                : [])
            ].join('。')
          },
          effectReport: {
            sideEffect,
            completed:
              completed ||
              (error instanceof Error &&
                (error as { dataOperationCompleted?: boolean }).dataOperationCompleted === true)
          }
        };
      }
    }
  };
  const validateBinding = async (entry: BoundSessionPlugin, principal: ExecutionPrincipal) => {
    const actor = actorOf(principal);
    if (!(await validActor(actor))) throw new Error('data_account_unavailable');
    await validateDataApplicationModule(requireApplication(), actor, entry);
  };
  const resolveAppSource = async (run: RunRecord, capability: string) => {
    const current = await runs.getRun(run.id);
    const tool = current?.binding?.tools.find((entry) => entry.capability === capability);
    if (
      !current?.binding ||
      !isBindingIntact(current.binding) ||
      !isDeepStrictEqual(current.binding, run.binding) ||
      !isDeepStrictEqual(current.input.principal, current.binding.principal) ||
      !tool?.application
    )
      throw new Error('data_model_binding_changed');
    return requireApplication().resolveInvocation(actorOf(current.binding.principal), tool);
  };
  const resolveSourceOperation = async (run: RunRecord, capability: string) =>
    (await resolveAppSource(run, capability))?.operation ?? null;
  type SourceAccess =
    | { kind: 'run'; snapshot: RunRecord; history?: DataHistorySourceContext }
    | { kind: 'maintenance'; context: DataMaintenanceSourceContext };
  type SourceArguments =
    Parameters<DataModelSourcePorts<RunRecord>['consume']> extends [RunRecord, ...infer Arguments]
      ? Arguments
      : never;
  const sourceConsumer = async (
    access: SourceAccess,
    ...[tool, args, sources, signal, evidence, receipt]: SourceArguments
  ) => {
    const maintenance = access.kind === 'maintenance' ? access.context : undefined;
    const history = access.kind === 'run' ? access.history : undefined;
    const snapshot = access.kind === 'run' ? access.snapshot : undefined;
    if (snapshot && !snapshot.binding) throw new Error('data_model_binding_missing');
    const principal = maintenance?.request.principal ?? snapshot?.binding?.principal;
    if (!principal) throw new Error('data_model_source_scope_unavailable');
    const actor = actorOf(principal);
    const assertSourceScope = () => {
      signal?.throwIfAborted();
      if (maintenance)
        assertSessionMaintenanceEvidenceScope(
          maintenance.sourceScope,
          maintenance.request,
          maintenance.entry
        );
      else if (history && snapshot)
        assertSessionEvidenceSourceScope(history.sourceScope, snapshot, history.entry);
    };
    assertSourceScope();
    const run = snapshot ? await runFor(actor, snapshot.id) : undefined;
    if (run && !isDeepStrictEqual(run.binding, snapshot?.binding))
      throw new Error('data_model_binding_changed');
    const sourceRun = maintenance?.sourceRun ?? history?.sourceRun ?? run;
    if (!sourceRun?.binding) throw new Error('data_model_binding_missing');
    const expectedSource =
      history || maintenance ? structuredClone(dataHistorySourceAuthority(sourceRun)) : undefined;
    const parent: Parameters<CapabilityPermissions['withApplicationCallDependencies']>[1] = {
      capability: receipt.tool,
      arguments: args,
      origin: history
        ? {
            kind: 'historical',
            evidence: receipt,
            source: history.entry,
            sourceScope: history.sourceScope
          }
        : { kind: 'recorded', evidence: receipt }
    };
    const maintenanceParent = maintenance
      ? {
          capability: receipt.tool,
          arguments: args,
          evidence: receipt,
          source: maintenance.entry,
          sourceScope: maintenance.sourceScope
        }
      : undefined;
    const currentRun = () => {
      if (!run) throw new Error('data_model_access_run_required');
      return runFor(actor, run.id);
    };
    const withDependencies = async <T>(task: () => Promise<T>) => {
      assertSourceScope();
      return maintenance && maintenanceParent
        ? options.permissions.withApplicationMaintenanceDependencies(
            maintenance.request,
            maintenanceParent,
            task
          )
        : options.permissions.withApplicationCallDependencies(await currentRun(), parent, task);
    };
    const withResourceDependencies = <T>(task: () => Promise<T>) => {
      assertSourceScope();
      // History and maintenance already enclose the complete consumer below.
      // Keep resource checks in that original interval and its final revalidation.
      return history || maintenance ? task() : withDependencies(task);
    };
    const assertDependency = async (capability: string, arguments_: Record<string, unknown>) => {
      assertSourceScope();
      if (maintenance && maintenanceParent)
        await options.permissions.assertApplicationMaintenanceDependency(
          maintenance.request,
          maintenanceParent,
          capability,
          arguments_
        );
      else
        await options.permissions.assertApplicationDependency(
          await currentRun(),
          parent,
          capability,
          arguments_
        );
    };
    assertSourceScope();
    const application = await (async () => {
      if (receipt.tool.startsWith('app.')) {
        const resolved = await resolveAppSource(sourceRun, receipt.tool);
        if (!resolved || resolved.operation !== tool)
          throw new Error('data_model_operation_not_bound');
        return resolved.application;
      }
      const entry = sourceRun.binding!.pluginComposition?.find((item) =>
        isDataSelection(item.selection)
      );
      if (
        receipt.tool !== tool ||
        !entry ||
        !entry.selection.operations.includes(tool) ||
        !sourceRun.binding!.tools.some((item) => item.capability === tool)
      )
        throw new Error('data_model_operation_not_bound');
      const original = dataApplicationContextOf(entry);
      if (!original) throw new Error('data_application_binding_required');
      return requireApplication().resolveHistorical(actor, original);
    })();
    const scope = {
      installationId: application.installationId,
      revisionDigest: application.artifactDigest
    };
    const who = await validActor(actor);
    const sessionId = sourceRun.input.sessionContext?.sessionId;
    if (!who || !sessionId) throw new Error('data_model_source_scope_unavailable');
    const controller = signal ?? new AbortController().signal;
    const invocation: DataInvocation = {
      subjectId: who.ownerId,
      operationId: sourceRun.id,
      installationId: scope.installationId,
      releaseDigest: scope.revisionDigest,
      sessionId,
      signal: controller
    };
    const validate = async () => {
      controller.throwIfAborted();
      assertSourceScope();
      if (run) {
        const current = await currentRun();
        if (!isDeepStrictEqual(current.binding, run.binding))
          throw new Error('data_model_binding_changed');
      }
      assertSourceScope();
      if (expectedSource) {
        const original = await runs.getRun(expectedSource.id);
        if (!original || !isDeepStrictEqual(dataHistorySourceAuthority(original), expectedSource))
          throw new Error('data_history_source_changed');
        assertSourceScope();
      }
      await requireApplication().assert(actor, application);
      if (maintenance && (await validActor(actor))?.ownerId !== invocation.subjectId)
        throw new Error('data_account_unavailable');
      controller.throwIfAborted();
      assertSourceScope();
    };
    const documentActor = {
      tenantId: actor.tenantId,
      userId: actor.subjectId,
      admin: false,
      managementScope: 'own' as const
    };
    const consume = () =>
      requireApplication().withCommit(actor, application, () =>
        withDataApplicationPolicy(options.permissions, db, actor.subjectId, tool, async () => {
          await validate();
          if (
            evidence &&
            !isDeepStrictEqual(evidence.invocation, {
              subjectId: invocation.subjectId,
              operationId: invocation.operationId,
              installationId: invocation.installationId,
              releaseDigest: invocation.releaseDigest,
              sessionId
            })
          )
            throw new Error('data_model_source_scope_invalid');
          if (evidence?.coverage === 'owner-result') {
            if (!options.skills || !Object.hasOwn(dataMethodSchemas, tool))
              throw new Error('data_skill_owner_unavailable');
            const owner = new PersonalSkillOwner<DataInvocation>(options.skills, async () => {
              await validate();
              const current = await validActor(actor);
              return current && current.ownerId === invocation.subjectId
                ? { subjectId: current.ownerId, tenantId: current.tenantId }
                : null;
            });
            const { dataSourceEvidence: _proof, ...original } = JSON.parse(
              receipt.result.content
            ) as Record<string, unknown>;
            await validateDataMethodResult(
              owner,
              invocation,
              tool as DataMethodTool,
              args,
              original
            );
            await validate();
            return;
          }
          const records: DataSourceEvidence['sources'] =
            evidence?.sources ??
            sources.map((source) => ({
              invocation: {
                subjectId: invocation.subjectId,
                operationId: invocation.operationId,
                installationId: invocation.installationId,
                releaseDigest: invocation.releaseDigest,
                sessionId
              },
              source
            }));
          const originalResult = JSON.parse(receipt.result.content) as Record<string, unknown>;
          const adapters = localDataResources({
            documents: options.documents,
            documentAccess: options.documentAccess,
            attachments: options.attachments,
            artifacts: options.artifacts,
            extractAttachmentText: options.extractAttachmentText,
            ...(options.projectFiles ? { projectFiles: options.projectFiles } : {}),
            actor: documentActor,
            sessionId,
            subjectId: invocation.subjectId,
            invocation,
            signal: controller,
            validate,
            authorizeProject: async (path, operation = 'read') => {
              await validate();
              await assertDependency(
                operation === 'list' ? 'project.files.list' : 'project.files.read',
                operation === 'list' ? { prefix: path } : { path }
              );
            }
          });
          if (evidence?.coverage === 'directory') {
            const facts = validateDataDirectoryEvidence(evidence, args, originalResult);
            if (!adapters.projectFiles) throw new Error('data_project_files_unavailable');
            const currentInvocation = facts.invocation.collectionId
              ? await resolveDataCollection(db, invocation, facts.invocation.collectionId)
              : invocation;
            const projectFiles = adapters.projectFiles;
            await withResourceDependencies(async () => {
              await consumeDataDirectoryCompletion(
                db,
                projectFiles,
                currentInvocation,
                facts,
                'recorded',
                async () => {
                  for (const record of evidence.sources)
                    await validateRecordedDataSource(
                      db,
                      adapters.resources,
                      currentInvocation,
                      record.source,
                      facts.after
                        ? { buildId: facts.after.buildId, digest: facts.after.buildDigest }
                        : undefined
                    );
                  await validate();
                }
              );
            });
            await validate();
            return;
          }
          for (const record of records) {
            const { collectionId, ...originalScope } = record.invocation;
            if (
              !isDeepStrictEqual(originalScope, {
                subjectId: invocation.subjectId,
                operationId: invocation.operationId,
                installationId: invocation.installationId,
                releaseDigest: invocation.releaseDigest,
                sessionId
              })
            )
              throw new Error('data_model_source_scope_invalid');
            let currentInvocation = invocation;
            if (collectionId) {
              if (args.collectionId !== collectionId)
                throw new Error('data_model_source_scope_invalid');
              currentInvocation = await resolveDataCollection(db, invocation, collectionId);
            }
            // Original resource owners retain current access. No read result or reference grants access.
            const consume = () =>
              validateRecordedDataSource(
                db,
                adapters.resources,
                currentInvocation,
                record.source,
                recordedDataSourceRetention(tool, args, originalResult, record.source)
              );
            if (
              record.source.resource.kind === 'keeco' &&
              record.source.resource.owner === 'project-file'
            ) {
              await withResourceDependencies(consume);
            } else {
              await consume();
            }
          }
          await validate();
        })
      );
    if (history || maintenance) {
      // Retain the original application/version SQL guards and host lifetime
      // throughout dependency selection as well as disclosure. Nested checks
      // can use that exact admission without rediscovering the installation.
      await requireApplication().withCommit(actor, application, async () => {
        await validate();
        await withDependencies(consume);
        if (maintenance) await validate();
      });
    } else {
      await consume();
    }
  };
  const modelSourcePorts: DataModelSourcePorts<RunRecord> = {
    resolveOperation: resolveSourceOperation,
    readToolEvidence: (runId, callId) => {
      if (!runs.readToolEvidence) throw new Error('data_model_evidence_unavailable');
      return runs.readToolEvidence(runId, callId);
    },
    consume: (snapshot, ...args) => sourceConsumer({ kind: 'run', snapshot }, ...args)
  };
  const authorizeHistorySources = createDataHistorySourceAuthorizer({
    runs,
    resolveOperation: resolveSourceOperation,
    consume: (context, material, signal) =>
      db.withLifecycleCommitGuard(context.sourceScope, async () => {
        // Include the initial binding/owner awaits: their detached continuations
        // must lose SQL access when this original history read finishes.
        const current = await runFor(
          actorOf(context.accessRun.input.principal!),
          context.accessRun.id
        );
        await sourceConsumer(
          { kind: 'run', snapshot: current, history: context },
          material.tool,
          material.args,
          material.sources,
          signal,
          material.evidence,
          material.receipt
        );
      })
  });
  const authorizeMaintenanceSources = createDataMaintenanceSourceAuthorizer({
    runs,
    resolveOperation: resolveSourceOperation,
    consume: (context, material, signal) =>
      db.withLifecycleCommitGuard(context.sourceScope, () =>
        sourceConsumer(
          { kind: 'maintenance', context },
          material.tool,
          material.args,
          material.sources,
          signal,
          material.evidence,
          material.receipt
        )
      )
  });
  const validateModelSources = createLocalDataModelSourceValidator(modelSourcePorts);
  const validateLegacyModelSources = createLocalDataModelSourceValidator({
    ...modelSourcePorts,
    format: 'legacy',
    listCalls: (runId) => runs.listCalls(runId)
  });
  const compose = async (principal: ExecutionPrincipal, selection: SessionPluginSelection) => {
    const entry = await selected(principal, selection);
    return {
      composition: [entry],
      tools: dataChatCapabilities
        .filter((c) => selection.operations.includes(c.id))
        .map((capability) => ({
          capability: capability.id,
          capabilityVersion: capability.version,
          operations: [],
          plugin: null,
          sessionPlugin: selection,
          cordis: {
            sourceNamespace: 'keeco-data',
            packageKey: DATA_PACKAGE_NAME,
            version: entry.version,
            selectionOperations: [...selection.operations]
          },
          ...executorSealFacts([target], capability)
        }))
    };
  };
  const defaultSessionPlugins = async (
    principal: ExecutionPrincipal
  ): Promise<SessionPluginSelection[]> => {
    if (principal.subject.kind !== 'user') return [];
    const actor = actorOf(principal);
    if (!options.application) return [];
    const application = await options.application.resolve(actor);
    if (!application) return [];
    await options.application.assert(actor, application);
    publish(true);
    const state = await options.permissions.contextsFor(
      actor.subjectId,
      Object.keys(dataChatSchemas)
    );
    const operations = dataSessionOperations(state.capabilities);
    return operations.length
      ? [{ cordis: { sourceNamespace: 'keeco-data', packageKey: DATA_PACKAGE_NAME }, operations }]
      : [];
  };
  const catalog = async (actor: StandardActor): Promise<CordisPluginDocument[]> => {
    if (!(await validActor(actor))) throw new Error('data_account_unavailable');
    const application = options.application ? await options.application.resolve(actor) : null;
    if (application) await requireApplication().assert(actor, application);
    const enabled = !!application;
    publish(enabled);
    const selection = {
      cordis: { sourceNamespace: 'keeco-data', packageKey: DATA_PACKAGE_NAME },
      operations: Object.keys(dataChatSchemas)
    };
    return [
      {
        schemaVersion: 'keeco.plugin.display/v4',
        product: {
          sourceNamespace: 'keeco-data',
          packageKey: DATA_PACKAGE_NAME,
          ...assetLocalization({
            name: 'DataMind',
            summary: '查询文档、关系和表格，核对原文依据。',
            i18n: {
              defaultLocale: 'zh-CN',
              translations: {
                'zh-CN': {
                  name: 'DataMind',
                  summary: '查询文档、关系和表格，核对原文依据。'
                },
                en: {
                  name: 'DataMind',
                  summary:
                    'Connect data, query across documents, relationships and tables, and verify original evidence.'
                }
              }
            }
          }),
          documentation:
            'DataMind 默认供普通会话使用，支持文档与表格的跨文件查询、计算和原文证据核验。权限撤销后不能发起相应数据操作，已接入的资料不会被删除；可在“资料 → 已接入资料”中查看和移除。\n\n使用会话所选的生成模型；语义检索需要另行选择可用的 embedding 模型，未配置时仍可使用明确标记的词法检索。仅处理本会话或明确指定的资料，不自动扫描全部文件。查看、接入和查询的授权仍分别校验。',
          publisher: 'KeeCo',
          publisherOrigin: 'first-party',
          distributionSource: 'bundled',
          delivery: 'builtin-static',
          sceneTags: ['数据', '证据'],
          contracts: ['cordis.plugin']
        },
        release: null,
        context: {
          kind: 'public',
          installation: enabled ? 'installed' : 'not-installed',
          health: enabled ? 'available' : 'unavailable',
          admission: enabled ? 'session_available' : 'session_unavailable'
        },
        ...(enabled
          ? {
              sessionExecution: {
                selection,
                version: application!.artifactDigest,
                defaultForSession: true
              }
            }
          : {}),
        actions: []
      }
    ];
  };
  // Installation lifecycle is owned by the standard application API.
  app.post('/api/v1/session-plugins/lifecycle', async (_request, reply) =>
    reply.code(410).send({ error: { code: 'builtin_application_lifecycle_retired' } })
  );
  const sweep = async () => {
    const rows = (
      await db.query(
        "SELECT s.run_id,s.pin FROM trusted_service_runs s LEFT JOIN agent_runs r ON r.id=s.run_id WHERE s.closed=0 AND (r.id IS NULL OR r.status IN ('succeeded','failed','canceled')) LIMIT 100"
      )
    ).rows;
    for (const row of rows) {
      const pin = JSON.parse(String(row.pin)) as TrustedServicePin;
      await host.owner.finish(pin.actor, String(row.run_id));
    }
    if (
      (
        await db.query(
          "SELECT name FROM sqlite_master WHERE type='table' AND name='data_publication_readers'"
        )
      ).rows.length
    ) {
      await db.transaction([
        {
          sql: "DELETE FROM data_publication_readers WHERE expires_at<=? OR run_id IN (SELECT id FROM agent_runs WHERE status IN ('succeeded','failed','canceled'))",
          params: [Date.now()]
        }
      ]);
    }
    await host.service.reconcileTransitions();
  };
  await sweep();
  let sweeping: Promise<void> | undefined;
  const timer = setInterval(() => {
    sweeping ??= sweep()
      .catch((error) => app.log.warn(error, 'data plugin recovery failed'))
      .finally(() => {
        sweeping = undefined;
      });
  }, 3000);
  timer.unref();
  app.addHook('onClose', async () => {
    clearInterval(timer);
    await sweeping;
  });
  return {
    host,
    onDispose(callback: () => void) {
      if (closed) {
        callback();
        return () => {};
      }
      disposeListeners.add(callback);
      return () => {
        disposeListeners.delete(callback);
      };
    },
    assertLive() {
      if (closed) throw new Error('data_host_unavailable');
    },
    executingDirectoryCompletion(
      run: RunRecord,
      capability: string,
      args: Record<string, unknown>,
      origin: Extract<
        Parameters<CapabilityPermissions['assertApplicationDependency']>[1]['origin'],
        { kind: 'executing' }
      >
    ) {
      if (closed) throw new Error('data_application_unavailable');
      const current = callAuthority.getStore();
      if (!current?.directory || capability !== 'data.directory.sync') return null;
      if (
        run.leaseGeneration !== origin.generation ||
        run.binding?.closureDigest !== origin.bindingDigest
      )
        throw new Error('data_directory_call_invalid');
      return current.directory.peek(run.id, capability, args, origin);
    },
    async probe() {
      if (
        closed ||
        target.id !== 'keeco-data-chat' ||
        target.kind !== 'local-trusted' ||
        !target.trusted ||
        dataChatCapabilities.some((capability) => !target.canExecute(capability.id))
      )
        throw new Error('data_host_unavailable');
      await db.query(`SELECT id FROM data_generations
        UNION ALL SELECT owner_id FROM data_settings
        UNION ALL SELECT owner_id FROM data_publication_heads
        UNION ALL SELECT owner_id FROM data_publications
        UNION ALL SELECT owner_id FROM data_publication_builds
        UNION ALL SELECT owner_id FROM data_publication_readers
        UNION ALL SELECT owner_id FROM data_publication_exports
        UNION ALL SELECT owner_id FROM data_chunk_vectors
        UNION ALL SELECT owner_id FROM data_collections
        UNION ALL SELECT owner_id FROM data_directories LIMIT 0`);
      if (closed) throw new Error('data_host_unavailable');
      return { version: '0.1.0', abi: 'keeco-data-local-v1', incarnation };
    },
    target,
    compose,
    validateBinding,
    validateModelSources,
    validateLegacyModelSources,
    authorizeHistorySources,
    authorizeMaintenanceSources,
    catalog,
    defaultSessionPlugins,
    registration: (
      entry: import('@keeco/agent-runtime').BoundSessionPlugin,
      binding: import('@keeco/agent-runtime').ExecutionBinding
    ) =>
      dataChatRegistration(entry, async () => {
        const who = await validActor(actorOf(binding.principal));
        if (!who) throw new Error('data_account_unavailable');
        return answerLedger.references(who.ownerId, binding.bindingId);
      }),
    sweep
  };
}
