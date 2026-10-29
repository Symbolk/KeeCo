import { assetLocalization } from '@keeco/contracts';
import { isDeepStrictEqual } from 'node:util';
import { AsyncLocalStorage } from 'node:async_hooks';
import { z } from 'zod';
import { newEntityId } from '@keeco/ids';
import { parseAgentPluginPackage, toStandardPackageSupply } from '@keeco/imports';
import type { FastifyInstance } from 'fastify';
import type { SqliteDatabase } from '@keeco/storage';
import { PersonalSkillOwner, type SkillService } from '@keeco/skills';
import type { ArtifactService, ArtifactReferenceRetainer } from '@keeco/artifacts';
import type { DocumentStore, DocumentAttachments } from '@keeco/document';
import type { AttachmentTextExtraction } from '@keeco/plugins/builtin/office';
import { localDataAttachments } from './local-data-attachments.js';
import { localDataProjectFiles, type DataProjectFilesPort } from './local-data-project-files.js';
import {
  executorSealFacts,
  type ExecutionTarget,
  type RunStore,
  type ExecutionPrincipal,
  type BoundSessionPlugin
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
  documentResources,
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
  dataCollections,
  dataCollectionSchemas,
  resolveDataCollection,
  type DataCollectionTool,
  dataArchiveLimit,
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
  dataChatEntry,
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
import { permissionDigest, type CapabilityPermissions } from '@keeco/execution-plane';
import {
  DATA_PACKAGE_NAME,
  DATA_PACKAGE_FILES,
  DATA_PUBLIC_KEY,
  DATA_PUBLISHER
} from './first-party-data-package.js';

const actorOf = (principal: ExecutionPrincipal): StandardActor => ({
  tenantId: principal.tenantId,
  subjectId: principal.subject.id,
  subjectKind: principal.subject.kind
});
function contextOf(entry: BoundSessionPlugin): StandardResourceContext {
  if (!isDataSelection(entry.selection)) throw new Error('data_binding_missing');
  const value = (entry.entry.config as { context?: StandardResourceContext } | undefined)?.context;
  if (
    !value ||
    value.revisionDigest !== entry.version ||
    dataChatEntry(value, []).entry.name !== entry.entry.name ||
    dataChatEntry(value, []).entry.id !== entry.entry.id
  )
    throw new Error('data_binding_invalid');
  return value;
}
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
  identity(userId: string): Promise<{ accountId: string; tenantId: string } | null>;
  gateway(): Promise<{
    catalog: ModelCatalogStore;
    credentials: ProviderCredentialResolver;
  } | null>;
  standardOwners?: Parameters<typeof openLocalDataPluginHost>[0]['owners'];
  standardCatalogAvailable?: boolean;
  standardReady?(service: import('@keeco/plugin-platform').StandardPluginService): void;
}) {
  const { app, db, runs } = options;
  const callAuthority = new AsyncLocalStorage<{ runId: string; callId: string }>();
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
    catalogAvailable: options.standardCatalogAvailable ?? false,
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
    publisher: (key) => (key === DATA_PUBLISHER ? DATA_PUBLIC_KEY : null),
    authorizeRun: async (actor, runId) => {
      try {
        await runFor(actor, runId);
        return true;
      } catch {
        return false;
      }
    },
    sealedContext: async (actor, runId) => {
      const run = await runFor(actor, runId);
      const entry = run.binding!.pluginComposition?.find((e) => isDataSelection(e.selection));
      if (!entry) throw new Error('data_binding_missing');
      return contextOf(entry);
    },
    ports: (pin) => ({
      perform: (input: unknown, signal: AbortSignal) => perform(pin, input, signal)
    })
  });
  const budget = await SqliteDataModelBudget.open(db);
  const settings = await DataSettingsStore.open(db);
  const answerLedger = await DataAnswerLedger.open(db);
  // This account-management view has no resource reader or model adapter.
  // It cannot broaden the sources a conversation may query.
  const sourceManagement = async (request: import('fastify').FastifyRequest) => {
    const local = request.localActor;
    if (!local) throw Object.assign(new Error('请先验证账号身份。'), { statusCode: 401 });
    const actor: StandardActor = { tenantId: local.tenantId, subjectId: local.userId, subjectKind: 'user' };
    const who = await validActor(actor);
    if (!who) throw Object.assign(new Error('账号暂不可用。'), { statusCode: 403 });
    const inv: DataInvocation = {
      accountId: who.accountId, operationId: newEntityId(), installationId: '',
      releaseDigest: '', signal: new AbortController().signal
    };
    const data = await UnifiedDataStore.open(db, {
      read: async () => { throw new Error('data_management_content_read_denied'); }
    }, {}, { authorize: async () => {
      if ((await validActor(actor))?.accountId !== who.accountId)
        throw Object.assign(new Error('账号授权已变化，请重新读取。'), { statusCode: 403 });
    } });
    return { data, inv };
  };
  app.get('/api/v1/data/sources', async (request, reply) => {
    reply.header('cache-control', 'private, no-store');
    const query = z.object({ after: z.uuidv7().optional(), search: z.string().max(200).optional() }).safeParse(request.query);
    if (!query.success) return reply.code(400).send({ error: { code: 'invalid_cursor' } });
    const { data, inv } = await sourceManagement(request);
    return data.ownedSources(inv, query.data.after, query.data.search);
  });
  app.post('/api/v1/data/sources/remove', async (request, reply) => {
    reply.header('cache-control', 'private, no-store');
    const body = z.strictObject({ generationId: z.uuidv7() }).safeParse(request.body);
    if (!body.success) return reply.code(400).send({ error: { code: 'invalid_source' } });
    const { data, inv } = await sourceManagement(request);
    try { return await data.forgetSource(inv, body.data.generationId); }
    catch (error) {
      if (error instanceof Error && error.message === 'data_source_unavailable')
        return reply.code(409).send({ error: { code: 'data_source_unavailable', message: '资料已移除或发生变化，请刷新后核对。' } });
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
    const value = await settings.read(who.accountId);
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
    if (
      value.data.embeddingModelId &&
      !(await availableEmbeddings(actor)).some((model) => model.id === value.data.embeddingModelId)
    )
      return reply.code(400).send({ error: { code: 'data_embedding_model_unavailable' } });
    try {
      return await settings.save(who.accountId, value.data);
    } catch (error) {
      if (error instanceof Error && error.message === 'data_settings_conflict')
        return reply.code(409).send({ error: { code: error.message } });
      throw error;
    }
  });
  const perform = async (pin: TrustedServicePin, raw: unknown, signal: AbortSignal) => {
    const input = z
      .strictObject({
        tool: z.enum(Object.keys(dataChatSchemas) as [DataChatTool, ...DataChatTool[]]),
        args: z.unknown()
      })
      .parse(raw);
    const args = dataChatSchemas[input.tool].parse(input.args);
    const who = await validActor(pin.actor);
    if (!who) throw new Error('data_account_unavailable');
    const sourceRun = await runFor(pin.actor, pin.runId);
    const projectSessionId = sourceRun.input.sessionContext?.sessionId;
    if (!projectSessionId) throw new Error('data_session_scope_required');
    const inv: DataInvocation = {
      accountId: who.accountId,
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
        args,
        call?.runId === run.id ? call.callId : undefined
      );
      await host.owner.binding(pin.actor, pin.runId);
    };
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
        validate,
        ...(embedding && embeddingProfile
          ? {
              validateEmbedding: async () => {
                await validate();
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
    const resolveActor = async () => {
      await validate();
      return actor;
    };
    const documents = documentResources(options.documents, resolveActor);
    const attachments = localDataAttachments({
      attachments: options.attachments,
      actor: resolveActor,
      extract: options.extractAttachmentText
    });
    let publicationInvocation: DataInvocation = {
      ...inv,
      ...(projectSessionId ? { sessionId: projectSessionId } : {})
    };
    if ('collectionId' in args && typeof args.collectionId === 'string')
      publicationInvocation = await resolveDataCollection(
        db,
        publicationInvocation,
        args.collectionId
      );
    const projectFiles =
      options.projectFiles && projectSessionId
        ? localDataProjectFiles({
            port: options.projectFiles,
            actor,
            sessionId: projectSessionId,
            signal,
            authorize: async (path, operation = 'read') => {
              await validate();
              const run = await runFor(pin.actor, pin.runId);
              await options.permissions.assertCall(
                run,
                operation === 'list' ? 'project.files.list' : 'project.files.read',
                operation === 'list' ? { prefix: path } : { path }
              );
            }
          })
        : undefined;
    const data = await UnifiedDataStore.open(
      db,
      {
        authorizeRead: (ctx, source) =>
          source.resource.kind === 'keeco' && source.resource.owner === 'project-file'
            ? (projectFiles?.resources.authorizeRead?.(ctx, source) ??
              Promise.reject(new Error('data_project_files_unavailable')))
            : source.resource.kind === 'keeco' && source.resource.owner === 'artifact'
              ? attachments.resources.authorizeRead!(ctx, source)
              : documents.authorizeRead!(ctx, source),
        visible: async (_ctx, source) =>
          source.resource.kind === 'keeco' && source.resource.owner === 'project-file'
            ? ((await projectFiles?.visible(source)) ?? false)
            : true,
        read: (ctx, source) =>
          source.resource.kind === 'keeco' && source.resource.owner === 'project-file'
            ? projectFiles
              ? projectFiles.resources.read(ctx, source)
              : Promise.reject(new Error('data_project_files_unavailable'))
            : source.resource.kind === 'keeco' && source.resource.owner === 'artifact'
              ? attachments.resources.read(ctx, source)
              : documents.read(ctx, source)
      },
      input.tool !== 'data.query' && !['data.index', 'data.search.semantic'].includes(input.tool)
        ? {}
        : await getModels(),
      { authorize: validate }
    );
    if (Object.hasOwn(dataMethodSchemas, input.tool)) {
      if (!options.skills) throw new Error('data_skill_owner_unavailable');
      const owner = new PersonalSkillOwner<DataInvocation>(options.skills, async () => {
        await validate();
        const current = await validActor(pin.actor);
        return current && current.accountId === inv.accountId ? current : null;
      });
      return dataMethods(owner, inv, input.tool as DataMethodTool, args);
    }
    if (Object.hasOwn(dataCollectionSchemas, input.tool))
      return dataCollections(db, data.authority, inv, input.tool as DataCollectionTool, args);
    if (input.tool === 'data.directory.sync') {
      if (!projectFiles) throw new Error('data_project_files_unavailable');
      return syncDataDirectory(db, data, projectFiles, publicationInvocation, args);
    }
    if (input.tool === 'data.status') {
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
                    await options.documents.readDocument(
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
    }
    if (input.tool === 'data.addText' || input.tool === 'data.import.records') {
      const value = dataChatSchemas[input.tool].parse(args);
      const structured = input.tool === 'data.import.records';
      const name = value.name.replace(/[\\/]/g, '_') + (structured ? '.json' : '.md');
      const text = 'text' in value ? value.text : JSON.stringify(value.records);
      const file = await options.attachments.publish(await resolveActor(), {
        id: newEntityId(),
        importKey: textDigest(
          JSON.stringify([
            'data-source',
            inv.accountId,
            inv.operationId,
            callAuthority.getStore()?.callId,
            input.tool,
            textDigest(text)
          ])
        ),
        name,
        mediaType: structured ? 'application/json' : 'text/markdown',
        content: Buffer.from(text)
      });
      const original = await attachments.read(file.artifactId ?? file.id);
      const current = (await data.forResource(inv, original.source)).find(
        (r) => !r.table && !r.graphEvidence && isDeepStrictEqual(r.source, original.source)
      );
      if (current) return { generationId: current.id, source: original.source, replayed: true };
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
        const current = (await data.forResource(inv, file.source)).find(
          (row) =>
            !row.graphEvidence &&
            !row.table &&
            isDeepStrictEqual(row.source.resource, file.source.resource)
        );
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
        if (!refs?.size)
          return {
            status: 'needs_input',
            message:
              '当前聊天没有上传附件。若文件属于当前项目，请先调用 project.files.list 查找，再用 projectPath 接入本地文件夹中的文件；这不表示项目没有文件。'
          };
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
          const current = (await data.forResource(inv, file.source)).find(
            (row) =>
              !row.graphEvidence &&
              !row.table &&
              isDeepStrictEqual(row.source.resource, file.source.resource)
          );
          const replayed =
            !!current && current.kind === surface && isDeepStrictEqual(current.source, file.source);
          const stored = replayed
            ? { generationId: current.id, source: current.source }
            : /\.(json|jsonl|ndjson|xlsx)$/i.test(file.name) && !value.surface
              ? await data.storeStructured(inv, file.source, file.name, current?.id ?? null)
              : await data.store(inv, file.source, surface, current?.id ?? null, file.name);
          results.push({ name: file.name, surface, ...stored, replayed });
        }
        return { status: 'ready', files: results };
      }
      const doc = await options.documents.readDocument(actor, value.documentId, 0);
      if (doc.format !== 'text') throw new Error('data_source_format_unsupported');
      const source = {
        resource: { kind: 'keeco' as const, owner: 'document', entityId: doc.id },
        revision: String(doc.version),
        digest: `sha256:${doc.digest.replace(/^sha256:/, '')}`,
        readMode: 'conditional' as const
      };
      const current = (await data.forResource(inv, source)).find(
        (row) =>
          !row.graphEvidence &&
          !row.table &&
          row.source.resource.kind === 'keeco' &&
          row.source.resource.entityId === doc.id
      );
      const surface = value.surface ?? 'document';
      if (current && current.kind === surface && isDeepStrictEqual(current.source, source))
        return { generationId: current.id, source, replayed: true };
      return {
        ...(await data.store(
          inv,
          source,
          surface,
          value.expectedGeneration === undefined ? (current?.id ?? null) : value.expectedGeneration,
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
      return (await DataSemanticIndex.open(db)).call(
        data,
        data.models,
        inv,
        input.tool as 'data.index' | 'data.index.status' | 'data.index.remove',
        args
      );
    if (Object.hasOwn(dataPublicationSchemas, input.tool)) {
      const publications = await DataPublications.open(db, data, {
        put: async (content, name, idempotencyKey) => {
          await validate();
          const saved = await options.artifacts.put({
            tenantId: actor.tenantId,
            createdBy: actor.userId,
            name,
            mediaType: 'application/json',
            idempotencyKey,
            content: (async function* () {
              yield Buffer.from(content);
            })(),
            expectedDigest: textDigest(content)
          });
          return { artifactId: saved.record.id, digest: saved.record.digest! };
        },
        read: async (artifactId, expectedDigest) => {
          await validate();
          const { record, stream } = await options.artifacts.open(actor.tenantId, artifactId);
          if (record.createdBy !== actor.userId || record.digest !== expectedDigest)
            throw new Error('data_archive_unavailable');
          if (record.sizeBytes > dataArchiveLimit) throw new Error('data_archive_limit');
          const chunks: Buffer[] = [];
          let size = 0;
          for await (const chunk of stream) {
            signal.throwIfAborted();
            size += chunk.length;
            if (size > dataArchiveLimit) throw new Error('data_archive_limit');
            chunks.push(Buffer.from(chunk));
          }
          await validate();
          const current = await options.artifacts.get(actor.tenantId, artifactId);
          if (
            current.status !== 'available' ||
            current.createdBy !== actor.userId ||
            current.digest !== expectedDigest
          )
            throw new Error('data_archive_unavailable');
          return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
        }
      });
      return publications.call(publicationInvocation, input.tool as DataPublicationTool, args);
    }
    if ('readId' in args && typeof args.readId === 'string') {
      const publications = await DataPublications.open(db, data);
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
                  await DataSemanticIndex.open(db)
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
    await (await DataPublications.open(db, data)).assertLiveReadAllowed(publicationInvocation);
    if (input.tool === 'data.query') return analyzeData(data, inv, args);
    if (input.tool === 'data.sql') return queryDataSql(data, inv, args);
    if (input.tool === 'data.search.semantic')
      return (await DataSemanticIndex.open(db)).call(data, data.models, inv, input.tool, args);
    return exploreData(data, inv, input.tool as DataExplorationTool, args);
  };
  const current = async (actor: StandardActor) => {
    const installed = (await host.service.listInstallations(actor)).filter(
      (row) =>
        row.installation.scopeKind === 'user' &&
        row.installation.scopeId === actor.subjectId &&
        row.revision.packageKey === DATA_PACKAGE_NAME &&
        !row.installation.revokedAt
    );
    if (installed.length > 1) throw new Error('data_installation_ambiguous');
    return installed[0] ?? null;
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
    const actor = actorOf(principal),
      item = await current(actor);
    if (!item) throw new Error('data_not_installed');
    const component = item.revision.components.find(
      (c) => c.kind === 'trusted-service' && c.name === DATA_PACKAGE_NAME
    );
    if (!component) throw new Error('data_component_missing');
    const context = await host.service.authorizeComponent(
      actor,
      item.installation.id,
      component.id,
      item.installation.controlVersion,
      item.revision.digest
    );
    publish(true);
    const who = await validActor(actor);
    if (!who) throw new Error('data_account_unavailable');
    return dataChatEntry(context, [...selection.operations], await settings.read(who.accountId));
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
        const context = contextOf(entry);
        await host.owner.bind(actor, context.installationId, run.id);
        const output = await callAuthority.run({ runId: run.id, callId: command.callId }, () =>
          host.owner.invoke(actor, run.id, { tool: command.capabilityId, args }, signal)
        );
        if (command.capabilityId === 'data.query') {
          const who = await validActor(actor);
          if (!who) throw new Error('data_account_unavailable');
          await answerLedger.record(who.accountId, run.id, run.binding.bindingId, output);
        }
        return {
          ...receipt,
          outcome: 'succeeded',
          output: JSON.parse(JSON.stringify(output)) as Record<string, unknown>,
          effectReport: { sideEffect, completed: true }
        };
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
          effectReport: { sideEffect, completed: false }
        };
      }
    }
  };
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
  const authorizeNewCapabilities = async (actor: StandardActor) => {
    const state = await options.permissions.contextsFor(
      actor.subjectId,
      Object.keys(dataChatSchemas)
    );
    const definitions = options.permissions.definitionsFor(state.identity.contexts);
    const missing = dataChatCapabilities
      .filter((c) => state.capabilities.get(c.id)?.settingsRevision === 0)
      .map((c) => ({
        capability: c.id,
        revision: 0,
        definitionDigest: permissionDigest(definitions.find((d) => d.id === c.id))
      }));
    // Core defaults only apply to capabilities without an explicit saved decision.
    if (missing.length) await options.permissions.setEnabledBatch(actor.subjectId, missing, true);
  };
  const installCore = async (actor: StandardActor) => {
    const parsed = parseAgentPluginPackage({
      market: 'agent-plugins',
      files: DATA_PACKAGE_FILES.map((file) => ({
        path: file.path,
        content: Buffer.from(file.content)
      }))
    });
    if (!parsed.ok) throw new Error('bundled_data_package_invalid');
    const revision = await host.service.importPackage(
      actor,
      toStandardPackageSupply(parsed.pkg),
      'bundled-data-0.1.0',
      null
    );
    const installation = await host.service.install(actor, {
      packageId: revision.packageId,
      // The account lock and current installation lookup provide retry identity; a revoked install must not be reused.
      idempotencyKey: `data:${newEntityId()}`,
      scopeKind: 'user',
      scopeId: actor.subjectId
    });
    await host.service.enable(actor, installation.id, installation.controlVersion);
    publish(true);
    await authorizeNewCapabilities(actor);
    return host.service.inspect(actor, installation.id);
  };
  const preparedOwners = new Set<string>();
  // Provision once for the verified owner. Existing disabled/revoked records are user decisions.
  const prepareCore = async (actor: StandardActor) => {
    const owner = await validActor(actor);
    if (!owner) throw new Error('data_account_unavailable');
    const ownerKey = `${actor.tenantId}:${actor.subjectId}:${owner.accountId}`;
    if (preparedOwners.has(ownerKey)) return;
    await db.coordinate(`data-install:${actor.subjectId}`, async () => {
      if (preparedOwners.has(ownerKey)) return;
      const history = (await host.service.listInstallations(actor)).filter(
        (row) =>
          row.installation.scopeKind === 'user' &&
          row.installation.scopeId === actor.subjectId &&
          row.revision.packageKey === DATA_PACKAGE_NAME
      );
      if (history.length) {
        const active = history.find(
          (row) =>
            !row.installation.revokedAt &&
            row.installation.desiredState === 'enabled' &&
            row.installation.observedState === 'active'
        );
        if (active) {
          publish(true);
          await authorizeNewCapabilities(actor);
        }
        preparedOwners.add(ownerKey);
        return;
      }
      await installCore(actor);
      preparedOwners.add(ownerKey);
    });
  };
  const defaultSessionPlugins = async (
    principal: ExecutionPrincipal
  ): Promise<SessionPluginSelection[]> => {
    if (principal.subject.kind !== 'user') return [];
    const actor = actorOf(principal);
    await prepareCore(actor);
    const item = await current(actor);
    if (
      item?.installation.desiredState !== 'enabled' ||
      item.installation.observedState !== 'active'
    )
      return [];
    const state = await options.permissions.contextsFor(
      actor.subjectId,
      Object.keys(dataChatSchemas)
    );
    const operations = Object.keys(dataChatSchemas).filter((id) => {
      const permission = state.capabilities.get(id);
      return permission?.enabled && permission.contexts.length > 0;
    });
    return operations.length
      ? [{ cordis: { sourceNamespace: 'keeco-data', packageKey: DATA_PACKAGE_NAME }, operations }]
      : [];
  };
  const catalog = async (actor: StandardActor): Promise<CordisPluginDocument[]> => {
    await prepareCore(actor);
    const item = await current(actor);
    const enabled =
      item?.installation.desiredState === 'enabled' && item.installation.observedState === 'active';
    publish(enabled);
    const selection = {
      cordis: { sourceNamespace: 'keeco-data', packageKey: DATA_PACKAGE_NAME },
      operations: Object.keys(dataChatSchemas)
    };
    return [
      {
        schemaVersion: 'keeco.plugin.display/v4',
        ...(item ? { managedPackageId: item.revision.packageId } : {}),
        product: {
          sourceNamespace: 'keeco-data',
          packageKey: DATA_PACKAGE_NAME,
          ...assetLocalization({
            name: 'DataMind',
            summary: '统一接入、跨文档/关系/表格查询与原始证据核验。',
            i18n: {
              defaultLocale: 'zh-CN',
              translations: {
                'zh-CN': {
                  name: 'DataMind',
                  summary: '统一接入、跨文档/关系/表格查询与原始证据核验。'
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
            'DataMind 默认供普通会话使用，支持文档与表格的跨文件查询、计算和原文证据核验。停用后不能发起新的数据操作，已接入的资料不会被删除；可在“资料 → 已接入资料”中查看和移除。\n\n使用会话所选的生成模型；语义检索需要另行选择可用的 embedding 模型，未配置时仍可使用明确标记的词法检索。仅处理本会话或明确指定的资料，不自动扫描全部文件。查看、接入和查询的授权仍分别校验。',
          publisher: 'KeeCo',
          publisherOrigin: 'first-party',
          distributionSource: 'bundled',
          delivery: 'builtin-static',
          sceneTags: ['数据', '证据'],
          contracts: ['cordis.plugin']
        },
        release: null,
        lifecycle: {
          packageKey: DATA_PACKAGE_NAME,
          action: !item ? 'install' : enabled ? 'disable' : 'enable',
          controlVersion: item?.installation.controlVersion ?? null
        },
        context: {
          kind: 'public',
          installation: item ? 'installed' : 'not-installed',
          health: enabled ? 'available' : 'unavailable',
          admission: enabled ? 'session_available' : 'session_unavailable'
        },
        ...(enabled
          ? {
              sessionExecution: {
                selection,
                version: item!.revision.digest,
                defaultForSession: true
              }
            }
          : {}),
        actions: []
      }
    ];
  };
  // Explicit lifecycle commands remain available for disabling, enabling, and revoked-record recovery.
  app.post('/api/v1/session-plugins/lifecycle', async (request, reply) => {
    const parsed = z
      .strictObject({
        packageKey: z.literal(DATA_PACKAGE_NAME),
        action: z.enum(['install', 'enable', 'disable']),
        controlVersion: z.number().int().positive().nullable()
      })
      .safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: { code: 'invalid_plugin_action' } });
    const command = parsed.data;
    const local = request.localActor;
    if (!local) return reply.code(401).send({ error: { code: 'unauthenticated' } });
    const actor: StandardActor = {
      tenantId: local.tenantId,
      subjectId: local.userId,
      subjectKind: 'user'
    };
    return db.coordinate(`data-install:${actor.subjectId}`, async () => {
      const existing = await current(actor);
      if (command.action !== 'install') {
        if (!existing || command.controlVersion !== existing.installation.controlVersion)
          return reply.code(409).send({ error: { code: 'plugin_version_conflict' } });
        await host.service[command.action](actor, existing.installation.id, command.controlVersion);
        publish(command.action === 'enable');
        return host.service.inspect(actor, existing.installation.id);
      }
      if (existing) {
        // Recover an interrupted import/install/enable sequence without replacing the installation.
        if (
          existing.installation.observedState !== 'active' ||
          existing.installation.desiredState !== 'enabled'
        )
          await host.service.enable(
            actor,
            existing.installation.id,
            existing.installation.controlVersion
          );
        publish(true);
        await authorizeNewCapabilities(actor);
        return host.service.inspect(actor, existing.installation.id);
      }
      return installCore(actor);
    });
  });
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
    target,
    compose,
    catalog,
    defaultSessionPlugins,
    registration: (entry: import('@keeco/agent-runtime').BoundSessionPlugin, binding: import('@keeco/agent-runtime').ExecutionBinding) => dataChatRegistration(entry, async () => {
      const who = await validActor(actorOf(binding.principal));
      if (!who) throw new Error('data_account_unavailable');
      return answerLedger.references(who.accountId, binding.bindingId);
    }),
    sweep
  };
}
