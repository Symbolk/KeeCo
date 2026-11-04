import { z } from 'zod';

export const MOBILE_ATTACHMENT_MAX_BYTES = 16 * 1024 * 1024;
export const MOBILE_ATTACHMENT_CHUNK_BYTES = 64 * 1024;
const id = z.string().uuid();
const offset = z.number().int().nonnegative().max(MOBILE_ATTACHMENT_MAX_BYTES);
export const mobileAttachmentPayloads = {
  'attachment.begin': z.strictObject({
    name: z.string().trim().min(1).max(255),
    mediaType: z.string().trim().min(1).max(128),
    sizeBytes: z.number().int().min(1).max(MOBILE_ATTACHMENT_MAX_BYTES)
  }),
  'attachment.append': z.strictObject({
    uploadId: id,
    offset,
    data: z
      .string()
      .min(1)
      .max(Math.ceil(MOBILE_ATTACHMENT_CHUNK_BYTES / 3) * 4)
  }),
  'attachment.commit': z.strictObject({ uploadId: id }),
  'attachment.cancel': z.strictObject({ uploadId: id }),
  'attachment.metadata': z.strictObject({ id }),
  'attachment.read.open': z.strictObject({ id }),
  'attachment.read': z.strictObject({ readId: id, offset }),
  'attachment.read.close': z.strictObject({ readId: id })
};
export type MobileAttachmentOperation = keyof typeof mobileAttachmentPayloads;
