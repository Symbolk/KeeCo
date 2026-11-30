import { isPersonalFileArtifact } from './local-file-ownership.js';
import {
  ArtifactError,
  type ArtifactService,
  type ArtifactMetaStore,
  type ArtifactRecord
} from '@keeco/artifacts';
import type { FileAdmission, ApplicationInvocation } from '@keeco/files';
/** The raw user transport retains original byte owners; internal publications are not a personal listing. */
export function localFileArtifacts(
  service: ArtifactService,
  meta: ArtifactMetaStore,
  admission: FileAdmission,
  invocation: ApplicationInvocation,
  actor: { tenantId: string; userId: string }
): Pick<ArtifactService, 'put' | 'get' | 'list' | 'remove' | 'openReader'> {
  const call = <T>(capability: string, args: Record<string, unknown>, action: () => Promise<T>) =>
    admission(invocation, actor, capability, args, action);
  const visible = (record: ArtifactRecord) => isPersonalFileArtifact(meta, actor, record);
  const owned = async (id: string) => {
    const record = await service.get(actor.tenantId, id);
    if (!(await visible(record)))
      throw new ArtifactError('artifact_not_found', 'Artifact not found');
    return record;
  };
  return {
    put: (input) =>
      call('files.import', {}, async () => {
        if (input.tenantId !== actor.tenantId || input.createdBy !== actor.userId)
          throw new ArtifactError('artifact_not_found', 'Artifact not found');
        if (input.idempotencyKey) {
          const prior = await meta.findByIdempotencyKey(actor.tenantId, input.idempotencyKey);
          if (prior && !(await visible(prior)))
            throw new ArtifactError('artifact_not_found', 'Artifact not found');
        }
        return service.put({
          ...input,
          recoveryPolicy: 'retire-on-interruption',
          personalSource: 'personal-file-v1'
        });
      }),
    get: (_tenant, id) => call('files.read', { id }, () => owned(id)),
    list: (_tenant, options) =>
      call('files.list', {}, async () => {
        const rows = await service.list(actor.tenantId, options),
          result = [];
        for (const row of rows) if (await visible(row)) result.push(row);
        return result;
      }),
    remove: (_tenant, id) =>
      call('files.manage', { id }, async () => {
        await owned(id);
        return service.remove(actor.tenantId, id);
      }),
    openReader: async (_tenant, id, context) => {
      let opened: Awaited<ReturnType<ArtifactService['openReader']>> | undefined;
      try {
        return await call('files.read', { id }, async () => {
          await owned(id);
          opened = await service.openReader(actor.tenantId, id, context);
          const original = opened;
          return {
            ...original,
            reader: {
              close: () => original.reader.close(),
              next: () =>
                call('files.read', { id }, async () => {
                  await owned(id);
                  return original.reader.next();
                })
            }
          };
        });
      } catch (error) {
        await opened?.reader.close();
        throw error;
      }
    }
  };
}

export function readLocalReport<T>(
  meta: ArtifactMetaStore,
  admission: FileAdmission,
  invocation: ApplicationInvocation,
  actor: { tenantId: string; userId: string },
  id: string,
  read: () => Promise<T>
): Promise<T | null> {
  return admission(invocation, actor, 'files.read', { id }, async () => {
    const key = await meta.readPublicationKey(actor.tenantId, id);
    if (!key?.startsWith(`research-report:${actor.userId}:`)) return null;
    return read();
  });
}
