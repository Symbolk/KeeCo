import type { FastifyInstance } from 'fastify';
import type { SqliteDatabase } from '@keeco/storage';
import type { SqliteDocumentStore, DocumentAttachments } from '@keeco/document';
import type { Context } from '@keeco/cordis';
import type { Composition } from '@keeco/plugins';
import {
  createDocumentOfficePlugin,
  officeAttachmentsFromDocumentHost,
  firstPartyOfficeAuthorizer,
  OFFICE_DEPLOYMENT_INSTALLATION
} from '@keeco/plugins/builtin/office';
import { createOfficePluginToolInvoker } from './office-invoker.js';
import { registerPluginToolRoutes } from './plugin-tools.js';
import { registerFileRoutes, FileError } from './files.js';
import { SqliteFileCatalog } from '@keeco/plugins/builtin/files';
import type { createSessionOfficeTarget } from '@keeco/execution-plane';

/** User document import/create and project-picker discovery use the existing
 * Office plugin and File routes. This is persistence/attachment adaptation. */
export async function mountLocalDocumentFiles(input: {
  app: FastifyInstance;
  context: Context;
  composition: Composition;
  db: SqliteDatabase;
  documents: SqliteDocumentStore;
  attachments: DocumentAttachments;
}) {
  const { app, context, db, documents } = input;
  const officeOptions = {
    installationAuthorizer: firstPartyOfficeAuthorizer({
      installations: [OFFICE_DEPLOYMENT_INSTALLATION],
      isLive: () => !context.office.released
    }),
    attachments: officeAttachmentsFromDocumentHost(input.attachments)
  } satisfies Parameters<typeof createDocumentOfficePlugin>[0];
  const officeFiber = await input.composition.mount({
    id: 'keeco-office',
    name: '@keeco/plugins/builtin/office',
    plugin: createDocumentOfficePlugin(officeOptions)
  });
  registerPluginToolRoutes(app, { invoker: createOfficePluginToolInvoker(context.office) });
  const catalog = await SqliteFileCatalog.open(db, documents);
  registerFileRoutes(app, {
    catalog,
    resolveActor: (request) => {
      if (!request.localActor) throw new FileError(401, '请先登录。');
      return request.localActor;
    }
  });
  const invoke: Parameters<typeof createSessionOfficeTarget>[0]['invoke'] = async (
    input,
    operation,
    body,
    key,
    report
  ) => {
    const scope = context.isolate('office');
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
  return {
    catalog,
    invoke,
    extractAttachmentText: context.office.extractAttachmentText.bind(context.office),
    extractFileText: context.office.extractFileText.bind(context.office),
    understandAttachment: context.office.understandAttachment.bind(context.office),
    close: () => officeFiber.dispose()
  };
}
