import { decodeBase64Text, encodeBase64Text } from '@keeco/contracts/base64';
import { createSha256Hasher } from '@keeco/contracts/sha256';
import { z } from 'zod';
import { resourceBindingSchema } from '@keeco/interaction-contracts';

export const deviceFrameSchema = z
  .strictObject({
    kind: z.literal('device-frame'),
    binding: resourceBindingSchema,
    frameHandle: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    byteSize: z.number().int().min(1).max(786432),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
    mimeType: z.literal('image/jpeg'),
    widthPx: z.number().int().min(1).max(1600),
    heightPx: z.number().int().min(1).max(1600),
    logicalWidth: z.number().int().min(1).max(4096),
    logicalHeight: z.number().int().min(1).max(4096),
    rotation: z.enum(['0', '90', '180', '270']),
    revision: z.number().int().positive(),
    frameRef: z.string().min(1).max(256),
    targetRef: z.string().min(1).max(256),
    capturedAt: z.iso.datetime()
  })
  .refine(
    (frame) =>
      frame.logicalWidth * frame.logicalHeight <= 4_000_000 &&
      Math.abs(frame.widthPx / frame.logicalWidth - frame.heightPx / frame.logicalHeight) <= 0.002,
    'device_frame_geometry_invalid'
  );
export type DeviceFrame = z.infer<typeof deviceFrameSchema>;

export interface DeviceFrameReader {
  readFrame(handle: number, offset: number): string;
  releaseFrame(handle: number): void;
}
export interface DeviceFrameBytes {
  frameHandle: number;
  byteSize: number;
  sha256: string;
}

/** One requested chunk at a time; publication belongs to the original ArtifactService. */
export async function* deviceFrameStream(
  facility: DeviceFrameReader,
  frame: DeviceFrameBytes,
  authorize: () => Promise<void>
): AsyncGenerator<Uint8Array> {
  if (!Number.isSafeInteger(frame.frameHandle) || frame.frameHandle <= 0)
    throw new Error('device_frame_handle_invalid');
  try {
    if (
      !Number.isSafeInteger(frame.byteSize) ||
      frame.byteSize < 1 ||
      frame.byteSize > 786432 ||
      !/^[0-9a-f]{64}$/.test(frame.sha256)
    )
      throw new Error('device_frame_metadata_invalid');
    const hash = createSha256Hasher();
    for (let offset = 0; offset < frame.byteSize;) {
      await authorize();
      const raw = facility.readFrame(frame.frameHandle, offset);
      if (typeof raw !== 'string' || raw.length > 87384)
        throw new Error('device_frame_chunk_invalid');
      const bytes = decodeBase64Text(raw);
      if (
        bytes.length !== Math.min(65536, frame.byteSize - offset) ||
        encodeBase64Text(bytes) !== raw
      )
        throw new Error('device_frame_chunk_invalid');
      await authorize();
      hash.update(bytes);
      offset += bytes.length;
      yield bytes;
    }
    if (hash.digestHex() !== frame.sha256) throw new Error('device_frame_digest_mismatch');
    await authorize();
  } finally {
    facility.releaseFrame(frame.frameHandle);
  }
}
