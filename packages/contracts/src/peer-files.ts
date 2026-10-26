import { z } from 'zod';
import { projectFilePathSchema } from './projects.js';
const id = z.uuidv7().regex(/^[a-f0-9-]+$/);
const digest = z.string().regex(/^sha256:[0-9a-f]{64}$/);
export const PeerFilePrefixSchema = z.union([z.literal(''), projectFilePathSchema]);
export const PeerFileLocalListSchema = z.strictObject({
  projectId: id,
  prefix: PeerFilePrefixSchema
});
export const PeerFileAccessSchema = z.strictObject({ pairingId: id, grantId: id });
export const PeerFileListSchema = PeerFileAccessSchema.extend({ prefix: PeerFilePrefixSchema });
export const PeerFileReceiveSchema = PeerFileAccessSchema.extend({
  path: projectFilePathSchema,
  requestKey: z.string().min(1).max(200)
});
export const PeerTransferRefSchema = z.strictObject({ transferId: id });
export const PeerFileWireSchema = z.strictObject({
  version: z.literal(1),
  pairingId: id,
  resourceId: id,
  grantId: id
});
export const PeerFileListWireSchema = PeerFileWireSchema.extend({ prefix: PeerFilePrefixSchema });
export const PeerFileSnapshotSchema = PeerFileWireSchema.extend({
  path: projectFilePathSchema,
  requestKey: z.string().min(1).max(200)
});
export const PeerFileChunkSchema = PeerFileWireSchema.extend({
  transferId: id,
  index: z.number().int().min(0).max(127)
});
export const PeerFileSnapshotRefSchema = PeerFileWireSchema.extend({ transferId: id });
export const PeerMaterialManifestSchema = z.strictObject({
  sourceDeviceId: id,
  resourceId: id,
  path: projectFilePathSchema,
  version: z.number().int().positive(),
  name: z.string().min(1).max(500),
  mediaType: z.string().min(1).max(200),
  sizeBytes: z.number().int().min(0).max(33554432),
  digest,
  chunkBytes: z.literal(262144),
  chunks: z
    .array(
      z.strictObject({
        index: z.number().int().min(0).max(127),
        sizeBytes: z.number().int().positive().max(262144),
        digest
      })
    )
    .max(128)
});
export const PeerFileSnapshotViewSchema = z.strictObject({
  transferId: id,
  manifest: PeerMaterialManifestSchema,
  expiresAt: z.iso.datetime()
});
export const PeerFileListViewSchema = z.strictObject({
  prefix: PeerFilePrefixSchema,
  truncated: z.boolean(),
  entries: z
    .array(
      z.strictObject({
        name: z.string().min(1).max(255),
        kind: z.enum(['file', 'directory']),
        version: z.number().int().nullable(),
        sizeBytes: z.number().int().nonnegative().nullable()
      })
    )
    .max(2000)
});
export interface PeerTransferView {
  id: string;
  pairingId: string;
  name: string;
  path: string;
  version: number;
  sizeBytes: number;
  receivedBytes: number;
  state:
    'prepared' | 'transferring' | 'paused' | 'verified' | 'committing' | 'committed' | 'aborted';
  error: string | null;
  artifactId: string | null;
  material?: { attachmentId: string; contentDigest: string; mediaType: string; purpose: string };
  expiresAt: string;
}
