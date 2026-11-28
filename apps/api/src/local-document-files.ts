import type { FastifyInstance } from 'fastify';
import type { SqliteDatabase } from '@keeco/storage';
import type { SqliteDocumentStore, DocumentAttachments } from '@keeco/document';
import type { Context } from '@keeco/cordis';
import type { Composition } from '@keeco/plugins';
import type { InstructionSkillArtifacts, SkillService } from '@keeco/skills';
import { createDocumentOfficePlugin } from '@keeco/plugins/documents';
import {
  officeProjection,
  officeAttachmentsFromDocumentHost,
  firstPartyOfficeAuthorizer,
  OFFICE_DEPLOYMENT_INSTALLATION,
  membershipVisibleTenants,
  sqliteOfficeTemplateCatalog,
  sqliteTemplateBlobs,
  OfficeServiceError,
  openOfficeUseWrites,
  createSqliteOfficeUseTool,
  officeBuiltinTools,
  type OfficeNativeAuthorizer,
  type createOfficeUseTarget,
  type OfficeHost
} from '@keeco/plugins/documents';
import { builtinTemplateManifest, parseInvocation, withThemeVariants } from '@keeco/office';
import { createOfficePluginToolInvoker } from './office-invoker.js';
import { registerOfficeTemplateRoutes } from './office-template-routes.js';
import { registerPluginToolRoutes } from './plugin-tools.js';
import { registerFileRoutes, FileError } from './files.js';
import {
  registerDocumentCollaborationRoutes,
  SqliteDocumentCollaboration
} from './document-collaboration.js';
import { SqliteFileCatalog, PersonalFilesService, type FileAdmission } from '@keeco/files';
import { createCoreFileService } from '@keeco/files';
import type { ResourceEvaluator } from '@keeco/identity';
import type { ApplicationInvocation } from '@keeco/files';

/** User document import/create and project-picker discovery use the existing
 * Office plugin and File routes. This is persistence/attachment adaptation. */
export async function mountLocalDocumentFiles(input: {
  app: FastifyInstance;
  context: Context;
  composition: Composition;
  db: SqliteDatabase;
  documents: SqliteDocumentStore;
  attachments: DocumentAttachments;
  skills?: SkillService;
  skillArtifacts?: InstructionSkillArtifacts;
  reviewPublication?: import('@keeco/plugins/documents').OfficeServiceOptions['reviewPublication'];
  authorizeTool: OfficeNativeAuthorizer;
  officeUse?: {
    readRun(
      actor: import('@keeco/document').DocumentActor,
      runId: string
    ): Promise<{ sessionId: string; status: import('@keeco/contracts').RunStatus } | null>;
    canReadSession(
      actor: import('@keeco/document').DocumentActor,
      sessionId: string
    ): Promise<boolean>;
  };
  documentsAuthority: {
    input: import('@keeco/document').DocumentConsumerGuard;
    guard: NonNullable<import('@keeco/plugins/documents').OfficeServiceOptions['invocationGuard']>;
    evaluator: ResourceEvaluator;
  };
  fileAuthority: { admission: FileAdmission; evaluator: ResourceEvaluator };
  fileCanManage: (
    invocation: ApplicationInvocation,
    actor: { tenantId: string; userId: string }
  ) => Promise<boolean>;
}) {
  const officeLive = (): OfficeHost | undefined => {
    try {
      const host = input.context.office;
      return host.available && !host.released ? host : undefined;
    } catch {
      return undefined;
    }
  };
  const requireOffice = (): OfficeHost => {
    const host = officeLive();
    if (!host) throw new OfficeServiceError('unavailable', 'Office 插件未启用');
    return host;
  };
  const { app, context, db, documents } = input;
  const officeUse = input.officeUse;
  const writes = officeUse
    ? await openOfficeUseWrites(db, documents, officeUse.readRun)
    : undefined;
  const templates = await sqliteOfficeTemplateCatalog(
    db,
    sqliteTemplateBlobs(db),
    membershipVisibleTenants(
      async (sql, params) =>
        (await db.query(sql, params as never[])).rows as Record<string, unknown>[],
      'sqlite'
    ),
    builtinTemplateManifest
  );
  const officeOptions = {
    ...(writes ? { writeActivity: writes.activity } : {}),
    ...(input.reviewPublication ? { reviewPublication: input.reviewPublication } : {}),
    invocationGuard: input.documentsAuthority.guard,
    templates,
    installationAuthorizer: firstPartyOfficeAuthorizer({
      installations: [OFFICE_DEPLOYMENT_INSTALLATION],
      isLive: () => officeLive() !== undefined
    }),
    attachments: officeAttachmentsFromDocumentHost(input.attachments),
    ...(input.skills && input.skillArtifacts
      ? { skills: input.skills, skillArtifacts: input.skillArtifacts }
      : {})
  } satisfies Parameters<typeof createDocumentOfficePlugin>[0];
  const officePlugin = createDocumentOfficePlugin(officeOptions);
  const releaseDocumentsEvaluator = context.authorization.evaluator(
    'documents',
    input.documentsAuthority.evaluator
  );
  await input.composition.mountAll([
    {
      id: 'keeco-office',
      name: '@keeco/plugins/documents',
      projection: officeProjection,
      plugin: officePlugin
    }
  ]);
  registerPluginToolRoutes(app, {
    invoker: createOfficePluginToolInvoker({
      invokeWithContext: (actor, operation, body, key) =>
        requireOffice().invokeWithContext(actor, operation, body, key)
    })
  });
  registerOfficeTemplateRoutes(app, { office: () => officeLive() });
  if (officeUse && writes) {
    app.get<{ Params: { sessionId: string } }>(
      '/api/v1/office/writes/:sessionId',
      async (request, reply) => {
        const actor = request.localActor;
        if (!actor) return reply.code(401).send({ code: 'unauthorized' });
        const { sessionId } = request.params;
        if (!(await officeUse.canReadSession(actor, sessionId)))
          return reply.code(404).send({ code: 'not_found' });
        if (!officeLive()) return reply.code(503).send({ code: 'office_unavailable' });
        return reply
          .header('Cache-Control', 'no-store')
          .send({ writes: await writes.list(actor, sessionId) });
      }
    );
  }
  const reviewState = new SqliteDocumentCollaboration(db, documents);
  await reviewState.initialize();
  registerDocumentCollaborationRoutes(app, {
    store: reviewState,
    resolveActor: (request) => {
      if (!request.localActor) throw new FileError(401, '本机访问会话不可用，请重新打开 KeeCo。');
      return request.localActor;
    },
    admit: (actor, documentId, operation, action) =>
      input.documentsAuthority.input(
        actor,
        operation,
        async () => {
          await documents.readDocument(actor, documentId, 0);
        },
        action
      )
  });
  const catalog = await SqliteFileCatalog.open(db, documents);
  const files = new PersonalFilesService(
    catalog,
    input.fileAuthority.admission,
    async () => {
      await db.query('SELECT state FROM file_catalog_state LIMIT 0');
      await db.query('SELECT document_id FROM local_document_states LIMIT 0');
    },
    input.fileCanManage,
    input.documentsAuthority.input
  );
  // The host owns the catalog for its full lifetime, independent of installable packages.
  const fileService = context.plugin(createCoreFileService(files, input.fileAuthority.evaluator));
  await fileService;
  const fileInvocation = (request: import('fastify').FastifyRequest) => {
    const principal = (request as { keecoPrincipal?: import('@keeco/contracts').Principal | null })
      .keecoPrincipal;
    if (principal?.kind !== 'local-owner') throw new FileError(403, '文件调用缺少本机所有者。');
    return files.forInvocation({ kind: 'human', principal });
  };
  registerFileRoutes(app, {
    commandsForRequest: fileInvocation,
    catalog: null,
    forRequest: fileInvocation,
    resolveActor: (request) => {
      if (!request.localActor) throw new FileError(401, '本机访问会话不可用，请重新打开 KeeCo。');
      return request.localActor;
    }
  });
  const invoke: Parameters<typeof createOfficeUseTarget>[0]['invoke'] = async (
    input,
    operation,
    body,
    key,
    report
  ) => {
    requireOffice();
    const scope = context.isolate('office').isolate('officeSkills');
    const fiber = scope.plugin(createDocumentOfficePlugin(officeOptions));
    let host: typeof context.office | undefined;
    try {
      await fiber;
      host = scope.office;
      return await host.invokeWithContext(
        { ...input, installationId: OFFICE_DEPLOYMENT_INSTALLATION },
        operation,
        body,
        key
      );
    } finally {
      try {
        await fiber.dispose();
        report({ resource: 'office-cordis-scope', released: host?.released === true });
      } catch (error) {
        report({
          resource: 'office-cordis-scope',
          released: false,
          failure: error instanceof Error ? error.message : String(error)
        });
      }
    }
  };
  const extractAttachmentText: OfficeHost['extractAttachmentText'] = (actor, id) =>
    requireOffice().extractAttachmentText(actor, id);
  const extractFileText: OfficeHost['extractFileText'] = (name, content, signal) =>
    requireOffice().extractFileText(name, content, signal);
  const withCachedFileText: OfficeHost['withCachedFileText'] = (task) =>
    requireOffice().withCachedFileText(task);
  const understandAttachment: OfficeHost['understandAttachment'] = (actor, id, target, signal) =>
    requireOffice().understandAttachment(actor, id, target, signal);
  // Historical catalog receipts use the same live document-read authority as
  // other source reads; they are not synthetic human MCP invocations.
  const readCatalogHistory: import('@keeco/execution-plane').OfficeCatalogHistoryReader = async (
    actor,
    operation,
    args,
    revisions
  ) => {
    const parsed = parseInvocation(operation, JSON.stringify(args));
    if (!['listtemplates', 'listthemes', 'listbrands'].includes(operation))
      throw new OfficeServiceError('permission_denied', 'Unsupported catalog history read');
    const validate = async () => {
      requireOffice();
    };
    return input.documentsAuthority.input(actor, 'read', validate, async () => {
      if (operation === 'listbrands') return { brands: await templates.listBrands(actor) };
      const options = parsed.args;
      const rows = await templates.list(
        actor,
        {
          ...(options.format ? { format: String(options.format) } : {}),
          ...(operation === 'listthemes'
            ? { kind: 'theme' }
            : options.kind
              ? { kind: String(options.kind) }
              : {}),
          ...(options.tag ? { tag: String(options.tag) } : {}),
          ...(options.source ? { source: String(options.source) } : {})
        },
        revisions
      );
      return { templates: rows.map(withThemeVariants) };
    });
  };
  return {
    readCatalogHistory,
    files,
    probe: async () => {
      const host = requireOffice();
      await db.query('SELECT document_id FROM local_document_states LIMIT 0');
      await db.query('SELECT id FROM office_templates LIMIT 0');
      return host.probe();
    },
    tools: [
      ...officeBuiltinTools(
        { invokeWithContext: (...args) => requireOffice().invokeWithContext(...args) },
        input.authorizeTool
      ),
      createSqliteOfficeUseTool(db, invoke, input.authorizeTool)
    ],
    extractAttachmentText,
    extractFileText,
    withCachedFileText,
    understandAttachment,
    close: async () => {
      await fileService.dispose();
      await input.composition.setEnabled('keeco-office', false);
      releaseDocumentsEvaluator();
    }
  };
}
