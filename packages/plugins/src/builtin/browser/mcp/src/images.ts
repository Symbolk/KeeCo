/**
 * Bounded image intake for the Playwright MCP provider (WP09, design §17/A12).
 *
 * browser_take_screenshot answers with an MCP image content block (base64).
 * The provider never forwards raw base64: the bytes are decoded, bounded
 * against the WP02 image budget, dimension-parsed from the encoded header
 * (never from self-reported metadata) and landed in the owned attachment
 * store before anything references them. MCP image transport needs a
 * provider-level frame/result profile on the McpClientRuntime (design L642:
 * 768 KiB base64 exceeds the 1 MiB default result budget with envelope) — the
 * composition root sets those limits; this module enforces the CONTRACT bound
 * regardless of what arrived.
 */

import {
  OBSERVATION_IMAGE_MAX_BYTES,
  OBSERVATION_IMAGE_MAX_EDGE_PX,
  type CoordinateTransform,
  interactionError
} from '@keeco/interaction-contracts';

/** Decoded screenshot with header-verified dimensions. */
export interface BoundedImage {
  readonly bytes: Uint8Array;
  readonly digest: string;
  readonly byteSize: number;
  readonly mimeType: 'image/png' | 'image/jpeg' | 'image/webp';
  readonly widthPx: number;
  readonly heightPx: number;
}

/**
 * Decode and bound one MCP image block. Refuses (never truncates silently):
 * wrong MIME, oversized payload, undecodable base64, absurd or unparsable
 * dimensions, or an edge beyond the contract bound.
 */
export async function decodeBoundedImage(
  mimeType: string,
  base64: string
): Promise<BoundedImage | ReturnType<typeof interactionError>> {
  if (mimeType !== 'image/png' && mimeType !== 'image/jpeg' && mimeType !== 'image/webp')
    return interactionError(
      'capability_unavailable',
      `unsupported screenshot mime ${mimeType}`,
      false
    );
  const approxBytes = Math.floor((base64.length * 3) / 4);
  if (approxBytes > OBSERVATION_IMAGE_MAX_BYTES)
    return interactionError(
      'result_too_large',
      `screenshot exceeds the ${OBSERVATION_IMAGE_MAX_BYTES}-byte observation budget`,
      false
    );
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(Buffer.from(base64, 'base64'));
  } catch {
    return interactionError('capability_unavailable', 'screenshot base64 undecodable', false);
  }
  if (bytes.byteLength === 0 || bytes.byteLength > OBSERVATION_IMAGE_MAX_BYTES)
    return interactionError(
      'result_too_large',
      'screenshot payload outside the observation budget',
      false
    );
  const dimensions =
    mimeType === 'image/png'
      ? pngDimensions(bytes)
      : mimeType === 'image/jpeg'
        ? jpegDimensions(bytes)
        : webpDimensions(bytes);
  if (!dimensions)
    return interactionError('capability_unavailable', 'screenshot header unparsable', false);
  const [widthPx, heightPx] = dimensions;
  if (
    widthPx < 1 ||
    heightPx < 1 ||
    widthPx > 16_384 ||
    heightPx > 16_384 ||
    Math.max(widthPx, heightPx) > OBSERVATION_IMAGE_MAX_EDGE_PX
  )
    return interactionError(
      'result_too_large',
      `screenshot dimensions ${widthPx}x${heightPx} outside the observation bound`,
      false
    );
  const digest = await sha256Hex(bytes);
  return {
    bytes,
    digest,
    byteSize: bytes.byteLength,
    mimeType,
    widthPx,
    heightPx
  };
}

/** The identity transform for a full-viewport capture at its own revision. */
export function identityTransform(
  revision: number,
  widthPx: number,
  heightPx: number
): CoordinateTransform {
  return {
    transformRevision: revision,
    origin: { x: 0, y: 0 },
    scale: 1,
    rotation: '0',
    capturedWidthPx: widthPx,
    capturedHeightPx: heightPx,
    logicalWidth: widthPx,
    logicalHeight: heightPx
  };
}

function pngDimensions(bytes: Uint8Array): [number, number] | null {
  // Signature (8) + IHDR length/type (8); width/height are big-endian at 16/20.
  if (bytes.length < 24) return null;
  if (bytes[0] !== 0x89 || bytes[1] !== 0x50 || bytes[2] !== 0x4e || bytes[3] !== 0x47) return null;
  return [viewUint32(bytes, 16), viewUint32(bytes, 20)];
}

function jpegDimensions(bytes: Uint8Array): [number, number] | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let offset = 2;
  while (offset + 9 < bytes.length) {
    if (bytes[offset] !== 0xff) {
      offset++;
      continue;
    }
    const marker = bytes[offset + 1]!;
    // SOF0..SOF15 except DHT (0xc4), JPG (0xc8), DAC (0xcc).
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      const height = (bytes[offset + 5]! << 8) | bytes[offset + 6]!;
      const width = (bytes[offset + 7]! << 8) | bytes[offset + 8]!;
      return [width, height];
    }
    const length = (bytes[offset + 2]! << 8) | bytes[offset + 3]!;
    offset += 2 + length;
  }
  return null;
}

function webpDimensions(bytes: Uint8Array): [number, number] | null {
  // RIFF....WEBP + VP8/VP8L/VP8X chunk; VP8X (lossless/extended) carries
  // canvas minus one as 24-bit little-endian at offset 24/27.
  if (bytes.length < 30) return null;
  if (bytes.subarray(0, 4).some((byte, index) => byte !== [0x52, 0x49, 0x46, 0x46][index]))
    return null;
  const chunk = String.fromCharCode(...bytes.subarray(12, 16));
  if (chunk === 'VP8X')
    return [
      1 + (bytes[24]! | (bytes[25]! << 8) | (bytes[26]! << 16)),
      1 + (bytes[27]! | (bytes[28]! << 8) | (bytes[29]! << 16))
    ];
  if (chunk === 'VP8 ') {
    const width = bytes[26]! | ((bytes[27]! & 0x3f) << 8);
    const height = bytes[28]! | ((bytes[29]! & 0x3f) << 8);
    return [width, height];
  }
  if (chunk === 'VP8L') {
    const bits = bytes[21]! | (bytes[22]! << 8) | (bytes[23]! << 16) | (bytes[24]! << 24);
    return [1 + (bits & 0x3fff), 1 + ((bits >> 14) & 0x3fff)];
  }
  return null;
}

function viewUint32(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset]! << 24) |
      (bytes[offset + 1]! << 16) |
      (bytes[offset + 2]! << 8) |
      bytes[offset + 3]!) >>>
    0
  );
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const { createHash } = await import('node:crypto');
  return `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
}
