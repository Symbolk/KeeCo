import { z } from 'zod';

export const PEER_SESSION_ATTACHMENT_MAX_BYTES = 16 * 1024 * 1024;
export const PEER_SESSION_ATTACHMENT_CHUNK_BYTES = 256 * 1024;
export const PEER_SESSION_ATTACHMENT_REQUEST_BYTES = 384 * 1024;
const id = z.uuidv7().regex(/^[a-f0-9-]+$/);
export const peerSessionAttachmentPayloads = {
  begin: z.strictObject({
    name: z.string().trim().min(1).max(255),
    mediaType: z.string().trim().min(1).max(128),
    sizeBytes: z.number().int().positive().max(PEER_SESSION_ATTACHMENT_MAX_BYTES)
  }),
  append: z.strictObject({
    uploadId: id,
    offset: z.number().int().nonnegative().max(PEER_SESSION_ATTACHMENT_MAX_BYTES),
    data: z
      .string()
      .min(1)
      .max(Math.ceil(PEER_SESSION_ATTACHMENT_CHUNK_BYTES / 3) * 4)
  }),
  commit: z.strictObject({ uploadId: id }),
  status: z.strictObject({ uploadId: id }),
  cancel: z.strictObject({ uploadId: id }),
  detail: z.strictObject({ attachmentId: id }),
  read: z.strictObject({
    attachmentId: id,
    offset: z.number().int().nonnegative().max(PEER_SESSION_ATTACHMENT_MAX_BYTES)
  })
};
export type PeerSessionAttachmentOperation = keyof typeof peerSessionAttachmentPayloads;
