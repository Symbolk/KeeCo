import type { FastifyInstance } from 'fastify';
import type { SqliteDatabase } from '@keeco/storage';
import type { ArtifactService } from '@keeco/artifacts';
import type { SqliteDocumentStore } from '@keeco/document';
import type { Context } from '@keeco/cordis';
import type { Composition } from '@keeco/plugins';
import {
  createDocumentOfficePlugin,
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
  artifacts: ArtifactService;
}) {
  const { app, context, db, documents, artifacts } = input;
  const officeOptions = {
    installationAuthorizer: firstPartyOfficeAuthorizer({
      installations: [OFFICE_DEPLOYMENT_INSTALLATION],
      isLive: () => !context.office.released
    }),
    attachments: {
      async read(actor, id) {
        const opened = await artifacts.open(actor.tenantId, id);
        if (opened.record.createdBy !== actor.userId) throw new Error('attachment_not_owned');
        const parts: Uint8Array[] = [];
        let size = 0;
        for await (const bytes of opened.stream) {
          size += bytes.length;
          if (size > 20 * 1024 * 1024) throw new Error('document_too_large');
          parts.push(bytes);
        }
        return {
          name: opened.record.name,
          content: Buffer.concat(parts),
          artifactId: opened.record.id
        };
      },
      async publish(actor, key, name, content) {
        const result = await artifacts.put({
          tenantId: actor.tenantId,
          createdBy: actor.userId,
          name,
          mediaType: 'application/octet-stream',
          idempotencyKey: `document-host:${actor.userId}:${key}`,
          content: (async function* () {
            yield content;
          })()
        });
        return { id: result.record.id, name: result.record.name };
      }
    }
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
  return { catalog, invoke, close: () => officeFiber.dispose() };
}
