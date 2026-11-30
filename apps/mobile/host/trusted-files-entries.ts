import { mobileFilesPayloads } from '@keeco/contracts/mobile-native-bridge';
import type { DocumentActor, SqliteDocumentStore } from '@keeco/document/portable';
import { FileError, SqliteFileCatalog } from '@keeco/files';
import type { SqliteDriverPort } from '@keeco/storage/driver';
import type { z } from 'zod';
import type { TrustedLocalOwnerView } from './trusted-entries.js';
import type { TrustedEntryHandler } from './trusted-engine-core.js';

export function buildTrustedFilesEntries(
  driver: SqliteDriverPort,
  documents: SqliteDocumentStore,
  resolve: () => Promise<TrustedLocalOwnerView | null>
): Map<string, TrustedEntryHandler> {
  let opening: Promise<SqliteFileCatalog> | undefined;
  const catalog = () =>
    (opening ??= documents
      .initialize()
      .then(() => SqliteFileCatalog.open(driver, documents))
      .catch((error: unknown) => {
        opening = undefined;
        throw error;
      }));

  function read<Input>(
    schema: z.ZodType<Input>,
    work: (files: SqliteFileCatalog, actor: DocumentActor, input: Input) => Promise<unknown>
  ): TrustedEntryHandler {
    return async (raw) => {
      const parsed = schema.safeParse(raw);
      if (!parsed.success)
        return { ok: false, status: 400, code: 'invalid_file_request', message: '文件请求无效。' };
      const owner = await resolve();
      if (!owner)
        return {
          ok: false,
          status: 401,
          code: 'authentication_required',
          message: '请重新打开 KeeCo。'
        };
      try {
        const result = await work(await catalog(), owner.scope, parsed.data);
        const current = await resolve();
        if (
          current?.ownerId !== owner.ownerId ||
          current.deviceId !== owner.deviceId ||
          current.scope.tenantId !== owner.scope.tenantId ||
          current.scope.userId !== owner.scope.userId
        )
          return {
            ok: false,
            status: 403,
            code: 'file_access_revoked',
            message: '文件访问权限已变更。'
          };
        return result;
      } catch (error) {
        if (error instanceof FileError)
          return {
            ok: false,
            status: error.status,
            code: 'file_read_failed',
            message: error.message
          };
        throw error;
      }
    };
  }

  return new Map<string, TrustedEntryHandler>([
    [
      'files.list',
      read(mobileFilesPayloads['files.list'], async (files, actor, input) => {
        const { parentId, view, query, type, offset } = input;
        return {
          ...(await files.list(actor, {
            query,
            type,
            offset,
            ...(parentId ? { parentId } : {}),
            ...(view ? { view } : {})
          })),
          access: { manage: false }
        };
      })
    ],
    [
      'files.get',
      read(mobileFilesPayloads['files.get'], (files, actor, input) =>
        files.get(actor, input, false)
      )
    ]
  ]);
}
