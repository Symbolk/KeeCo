import { join } from 'node:path';
import { FsObjectStore, S3ObjectStore, type S3StoreConfig } from '@keeco/storage';
import { DocumentContentStore } from './content-core.js';
export * from './content-core.js';

/** Reuse the configured storage backend, with a namespace separate from artifact GC. */
export function createDocumentContentStore(
  config:
    | {
        directory: string | null;
        s3: S3StoreConfig | null;
      }
    | null
    | undefined
): DocumentContentStore | undefined {
  if (config?.s3)
    return new DocumentContentStore(
      nodeContentStore(
        new S3ObjectStore({
          ...config.s3,
          prefix: `${config.s3.prefix.replace(/\/$/, '')}/document-content`
        })
      )
    );
  if (config?.directory)
    return new DocumentContentStore(
      nodeContentStore(new FsObjectStore(join(config.directory, 'document-content')))
    );
  return undefined;
}

export function nodeContentStore(objects: import('@keeco/storage').ObjectStore) {
  return {
    get: (key: string) => objects.get(key),
    put: (key: string, bytes: Uint8Array, mediaType: string) =>
      objects.put(key, Buffer.from(bytes), mediaType)
  };
}
