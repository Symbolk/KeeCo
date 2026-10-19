import { PNG } from 'pngjs';
import jpeg from 'jpeg-js';

/**
 * Approved image validation (P14-5b). Production budgets: PNG/JPEG only,
 * side length <= 16384, pixels <= 16,000,000, and a FULL decode (PNG includes
 * IDAT CRC checking via pngjs; jpeg-js runs with tolerant:false) so a lying
 * header cannot smuggle undecodable bytes. Dimension pre-checks run before
 * any pixel allocation.
 */

export const MAX_IMAGE_SIDE = 16384;
export const MAX_IMAGE_PIXELS = 16_000_000;

export class ImageValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ImageValidationError';
  }
}

function pngDimensions(bytes: Uint8Array): { width: number; height: number } | null {
  // 8-byte signature + IHDR chunk (length, type, width u32, height u32).
  if (bytes.length < 24) return null;
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  for (let index = 0; index < 8; index += 1) {
    if (bytes[index] !== signature[index]) return null;
  }
  const type = String.fromCharCode(bytes[12]!, bytes[13]!, bytes[14]!, bytes[15]!);
  if (type !== 'IHDR') return null;
  const width = (bytes[16]! << 24) | (bytes[17]! << 16) | (bytes[18]! << 8) | bytes[19]!;
  const height = (bytes[20]! << 24) | (bytes[21]! << 16) | (bytes[22]! << 8) | bytes[23]!;
  return { width: width >>> 0, height: height >>> 0 };
}

function jpegDimensions(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let cursor = 2;
  while (cursor + 4 <= bytes.length) {
    if (bytes[cursor] !== 0xff) {
      cursor += 1;
      continue;
    }
    const marker = bytes[cursor + 1]!;
    // SOF0–SOF15 except DHT (C4) / DAC (CC) / JPG (C8) carry dimensions.
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      if (cursor + 9 > bytes.length) return null;
      const height = (bytes[cursor + 5]! << 8) | bytes[cursor + 6]!;
      const width = (bytes[cursor + 7]! << 8) | bytes[cursor + 8]!;
      return { width, height };
    }
    const length = (bytes[cursor + 2]! << 8) | bytes[cursor + 3]!;
    if (length < 2) return null;
    cursor += 2 + length;
  }
  return null;
}

function precheckDimensions(width: number, height: number): void {
  if (width > MAX_IMAGE_SIDE || height > MAX_IMAGE_SIDE)
    throw new ImageValidationError(
      `image side exceeds the ${MAX_IMAGE_SIDE}px limit (${width}x${height})`
    );
  if (width * height > MAX_IMAGE_PIXELS)
    throw new ImageValidationError(
      `image exceeds the ${MAX_IMAGE_PIXELS}-pixel limit (${width}x${height})`
    );
}

export function isPng(bytes: Uint8Array): boolean {
  return pngDimensions(bytes) !== null;
}

export function isJpeg(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8 && jpegDimensions(bytes) !== null
  );
}

/**
 * Full decode of an approved image. Throws ImageValidationError for anything
 * that is not a decodable PNG/JPEG within the platform budgets.
 */
export function validateImage(bytes: Uint8Array): {
  format: 'png' | 'jpeg';
  width: number;
  height: number;
} {
  const pngHeader = pngDimensions(bytes);
  const jpegHeader = pngHeader === null ? jpegDimensions(bytes) : null;
  if (pngHeader) {
    precheckDimensions(pngHeader.width, pngHeader.height);
    // pngjs verifies every chunk CRC while decoding (checkCRC defaults on).
    const decoded = PNG.sync.read(Buffer.from(bytes), { checkCRC: true });
    if (!decoded.width || !decoded.height || decoded.data.length === 0)
      throw new ImageValidationError('PNG failed to decode');
    return { format: 'png', width: decoded.width, height: decoded.height };
  }
  if (jpegHeader) {
    precheckDimensions(jpegHeader.width, jpegHeader.height);
    const decoded = jpeg.decode(Buffer.from(bytes), {
      useTArray: true,
      tolerantDecoding: false,
      maxMemoryUsageInMB: 512
    });
    if (!decoded.width || !decoded.height || decoded.data.length === 0)
      throw new ImageValidationError('JPEG failed to decode');
    return { format: 'jpeg', width: decoded.width, height: decoded.height };
  }
  throw new ImageValidationError('image is not a decodable PNG or JPEG');
}
