import { BrandingError, type AssetSlot } from './types.js';

/**
 * Fixed platform asset policy, ported from the legacy Go
 * `branding/domain/asset_policy.go`: byte limits per slot, magic-byte content
 * detection, and full header decoding (PNG/JPEG/WebP/ICO) with bounds-checked
 * reads. Every read offset is validated before access — no format trusts a
 * declared length without checking the buffer actually contains it.
 */

export const MAX_LOGO_BYTES = 2 << 20; // 2 MiB
export const MAX_BACKGROUND_BYTES = 5 << 20; // 5 MiB
export const MAX_FAVICON_BYTES = 512 << 10; // 512 KiB

interface AssetLimits {
  bytes: number;
  width: number;
  height: number;
  maxPixels: number;
}

export interface ValidatedAsset {
  contentType: string;
  byteSize: number;
  width: number;
  height: number;
}

/** Application-enforced byte limit for a fixed slot (HTTP early rejection). */
export function assetByteLimit(slot: AssetSlot): number {
  return limitsFor(slot).bytes;
}

const invalidAsset = (message: string): BrandingError =>
  new BrandingError('invalid', 'branding_asset_invalid', message);

/**
 * ValidateAsset verifies slot, byte limit, canonical MIME, magic bytes and
 * decoded dimensions. SVG and every other non-raster format is excluded; ICO
 * is accepted for the favicon slot only.
 */
export function validateAsset(
  slot: AssetSlot,
  contentType: string,
  content: Uint8Array
): ValidatedAsset {
  const limits = limitsFor(slot);
  if (content.byteLength === 0) {
    throw invalidAsset('branding asset is empty');
  }
  if (content.byteLength > limits.bytes) {
    throw invalidAsset('branding asset exceeds the slot byte limit');
  }

  const detected = detectRasterContentType(content);
  if (slot === 'favicon' && looksLikeICO(content)) {
    if (contentType !== 'image/x-icon') {
      throw invalidAsset('declared image type does not match image content');
    }
    const { width, height } = icoDimensions(content);
    return validateDimensions('image/x-icon', content.byteLength, width, height, limits);
  }

  if (detected !== 'image/png' && detected !== 'image/jpeg' && detected !== 'image/webp') {
    throw invalidAsset('only PNG, JPEG, WebP, or favicon ICO images are supported');
  }
  if (contentType !== detected) {
    throw invalidAsset('declared image type does not match image content');
  }

  let width: number;
  let height: number;
  if (detected === 'image/webp') {
    ({ width, height } = webPDimensions(content));
  } else if (detected === 'image/png') {
    ({ width, height } = pngDimensions(content));
  } else {
    ({ width, height } = jpegDimensions(content));
  }
  return validateDimensions(detected, content.byteLength, width, height, limits);
}

function limitsFor(slot: AssetSlot): AssetLimits {
  switch (slot) {
    case 'favicon':
      return { bytes: MAX_FAVICON_BYTES, width: 512, height: 512, maxPixels: 512 * 512 };
    case 'login_background':
      return { bytes: MAX_BACKGROUND_BYTES, width: 8192, height: 8192, maxPixels: 33554432 };
    case 'logo':
    case 'logo_dark':
    case 'logo_mark':
      return { bytes: MAX_LOGO_BYTES, width: 4096, height: 4096, maxPixels: 16777216 };
  }
}

function validateDimensions(
  contentType: string,
  byteSize: number,
  width: number,
  height: number,
  limits: AssetLimits
): ValidatedAsset {
  if (
    width <= 0 ||
    height <= 0 ||
    width > limits.width ||
    height > limits.height ||
    width * height > limits.maxPixels
  ) {
    throw invalidAsset('image dimensions exceed the slot limit');
  }
  return { contentType, byteSize, width, height };
}

function bytesEqual(content: Uint8Array, offset: number, expected: number[]): boolean {
  if (offset + expected.length > content.byteLength) return false;
  return expected.every((byte, index) => content[offset + index] === byte);
}

export function detectRasterContentType(content: Uint8Array): string {
  if (bytesEqual(content, 0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return 'image/png';
  }
  if (bytesEqual(content, 0, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (
    bytesEqual(content, 0, [0x52, 0x49, 0x46, 0x46]) && // "RIFF"
    bytesEqual(content, 8, [0x57, 0x45, 0x42, 0x50]) // "WEBP"
  ) {
    return 'image/webp';
  }
  return '';
}

function looksLikeICO(content: Uint8Array): boolean {
  return content.byteLength >= 22 && bytesEqual(content, 0, [0, 0, 1, 0]);
}

function littleEndian16(content: Uint8Array, offset: number): number {
  return content[offset]! | (content[offset + 1]! << 8);
}

function littleEndian24(content: Uint8Array, offset: number): number {
  return content[offset]! | (content[offset + 1]! << 8) | (content[offset + 2]! << 16);
}

function littleEndian32(content: Uint8Array, offset: number): number {
  // >>> 0 keeps the value unsigned like Go's binary.LittleEndian.Uint32.
  return (
    (content[offset]! |
      (content[offset + 1]! << 8) |
      (content[offset + 2]! << 16) |
      (content[offset + 3]! << 24)) >>>
    0
  );
}

function bigEndian16(content: Uint8Array, offset: number): number {
  return (content[offset]! << 8) | content[offset + 1]!;
}

function bigEndian32(content: Uint8Array, offset: number): number {
  return (
    ((content[offset]! << 24) |
      (content[offset + 1]! << 16) |
      (content[offset + 2]! << 8) |
      content[offset + 3]!) >>>
    0
  );
}

/**
 * ICO directory walk, ported from icoDimensions: count bounded to 256, every
 * directory entry and every payload range must fit inside the actual buffer.
 */
function icoDimensions(content: Uint8Array): { width: number; height: number } {
  const malformed = (): BrandingError => invalidAsset('icon content is malformed');
  if (content.byteLength < 6) throw malformed();
  const count = littleEndian16(content, 4);
  const directoryEnd = 6 + count * 16;
  if (count === 0 || count > 256 || directoryEnd > content.byteLength) throw malformed();
  let maxWidth = 0;
  let maxHeight = 0;
  for (let index = 0; index < count; index += 1) {
    const entry = 6 + index * 16;
    const byteSize = littleEndian32(content, entry + 8);
    const offset = littleEndian32(content, entry + 12);
    if (byteSize === 0 || offset < directoryEnd || offset + byteSize > content.byteLength) {
      throw malformed();
    }
    // 0 in the directory means a 256-pixel edge.
    let width = content[entry]!;
    let height = content[entry + 1]!;
    if (width === 0) width = 256;
    if (height === 0) height = 256;
    if (width > maxWidth) maxWidth = width;
    if (height > maxHeight) maxHeight = height;
  }
  return { width: maxWidth, height: maxHeight };
}

/**
 * WebP canvas size, ported from webPDimensions: VP8X (canvas header, 1-based
 * 24-bit little-endian), VP8L (lossless 14-bit fields) and VP8 (lossy key
 * frame start code + 14-bit fields). Structure is verified, not just read:
 * the declared RIFF file size must fit in the actual buffer (a larger claim
 * means truncation), and each chunk's declared size must at least cover the
 * header fields decoded below.
 */
function webPDimensions(content: Uint8Array): { width: number; height: number } {
  const malformed = (): BrandingError => invalidAsset('WebP content is malformed');
  if (content.byteLength < 12 || !bytesEqual(content, 0, [0x52, 0x49, 0x46, 0x46])) {
    throw malformed();
  }
  // RIFF size counts everything after the 8-byte RIFF header; a file shorter
  // than its own claim is truncated, one longer is tolerated (trailing pad).
  const riffSize = littleEndian32(content, 4);
  if (riffSize < 4 || 8 + riffSize > content.byteLength) throw malformed();
  if (!bytesEqual(content, 8, [0x57, 0x45, 0x42, 0x50])) throw malformed();
  const chunk = String.fromCharCode(content[12]!, content[13]!, content[14]!, content[15]!);
  const chunkSize = littleEndian32(content, 16);
  // Chunk payload starts at 20; every format below reads only its fixed header.
  if (20 + chunkSize > content.byteLength) throw malformed();
  switch (chunk) {
    case 'VP8X': {
      // Extended format: 2 reserved + flags + 3 reserved + 24-bit canvas.
      if (chunkSize !== 10) throw malformed();
      return {
        width: 1 + littleEndian24(content, 24),
        height: 1 + littleEndian24(content, 27)
      };
    }
    case 'VP8L': {
      // Lossless: signature byte then 28 packed bits (14+14 size fields).
      if (chunkSize < 5) throw malformed();
      if (content[20] !== 0x2f) throw malformed();
      const bits = littleEndian32(content, 21);
      return { width: 1 + (bits & 0x3fff), height: 1 + ((bits >>> 14) & 0x3fff) };
    }
    case 'VP8 ': {
      // Lossy key frame: 3-byte frame tag, 3-byte start code, 14-bit fields.
      if (chunkSize < 10) throw malformed();
      if (!bytesEqual(content, 23, [0x9d, 0x01, 0x2a])) throw malformed();
      return {
        width: littleEndian16(content, 26) & 0x3fff,
        height: littleEndian16(content, 28) & 0x3fff
      };
    }
    default:
      throw malformed();
  }
}

/** PNG IHDR parse with CRC verification — the header decode Go's
 * image.DecodeConfig performs: signature, IHDR chunk length, color model
 * table, interlace byte and chunk checksum, with no IDAT requirement. */
function pngDimensions(content: Uint8Array): { width: number; height: number } {
  const malformed = (reason: string): BrandingError =>
    invalidAsset(`PNG content is malformed: ${reason}`);
  // Signature (8) + length (4) + "IHDR" (4) + 13 data bytes + CRC (4).
  if (content.byteLength < 33) throw malformed('truncated header');
  const chunkLength = bigEndian32(content, 8);
  if (chunkLength !== 13) throw malformed('first chunk is not IHDR');
  const chunkType = String.fromCharCode(content[12]!, content[13]!, content[14]!, content[15]!);
  if (chunkType !== 'IHDR') throw malformed('first chunk is not IHDR');
  const width = bigEndian32(content, 16);
  const height = bigEndian32(content, 20);
  const bitDepth = content[24]!;
  const colorType = content[25]!;
  const compression = content[26]!;
  const filter = content[27]!;
  const interlace = content[28]!;
  if (compression !== 0 || filter !== 0 || interlace > 1) {
    throw malformed('unsupported header method');
  }
  // Color model table from image/png: valid (bitDepth, colorType) pairs.
  const validDepth = (depths: number[]): boolean => depths.includes(bitDepth);
  let colorOk: boolean;
  switch (colorType) {
    case 0:
      colorOk = validDepth([1, 2, 4, 8, 16]);
      break; // grayscale
    case 2:
      colorOk = validDepth([8, 16]);
      break; // truecolor
    case 3:
      colorOk = validDepth([1, 2, 4, 8]);
      break; // palette
    case 4:
      colorOk = validDepth([8, 16]);
      break; // grayscale + alpha
    case 6:
      colorOk = validDepth([8, 16]);
      break; // truecolor + alpha
    default:
      colorOk = false;
  }
  if (!colorOk) throw malformed('invalid bit depth or color type');
  if (width === 0 || height === 0) throw malformed('invalid image size');
  // Go's png reader verifies the IHDR CRC even for DecodeConfig.
  const expected = crc32(content.subarray(12, 29));
  if (bigEndian32(content, 29) !== expected) throw malformed('bad checksum');
  return { width, height };
}

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = -1;
  for (const byte of bytes) {
    crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ byte) & 0xff]!;
  }
  return (crc ^ -1) >>> 0;
}

/**
 * JPEG dimension scan, ported from Go jpeg.DecodeConfig: SOI, then a marker
 * walk with fill bytes over the known marker set until a frame header (SOFn)
 * yields height/width. Dimensions never come from a forged header: the SOF
 * segment is validated as a complete structure — declared length exactly
 * 8 + 3·ncomp and fully inside the buffer, 8-bit precision, a component
 * count Go itself accepts (1 grayscale / 3 YCbCr / 4 CMYK), and only the
 * encodings this platform serves (baseline SOF0, extended SOF1,
 * progressive SOF2 — no arithmetic, lossless or differential frames).
 * SOS before a frame is malformed; unknown markers are not skipped past.
 */
function jpegDimensions(content: Uint8Array): { width: number; height: number } {
  const malformed = (reason: string): BrandingError =>
    invalidAsset(`JPEG content is malformed: ${reason}`);
  if (content.byteLength < 4 || !bytesEqual(content, 0, [0xff, 0xd8])) {
    throw malformed('missing SOI');
  }
  // SOF markers whose payload carries the frame header. Only Huffman-coded
  // sequential/progressive frames are supported; C3/C5–C7/C9–CB/CD–CF
  // (lossless, differential, arithmetic) are rejected with the file.
  const SUPPORTED_SOF = new Set([0xc0, 0xc1, 0xc2]);
  const ANY_SOF = new Set([
    0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf
  ]);
  // Segment markers a valid stream may carry before the frame: DHT/DAC/DQT/
  // DRI, APPn, COM. Anything else (including 0x00 byte-stuffing) is corrupt.
  const KNOWN_SEGMENT = (marker: number): boolean =>
    marker === 0xc4 ||
    marker === 0xcc ||
    marker === 0xdb ||
    marker === 0xdd ||
    marker === 0xda ||
    (marker >= 0xe0 && marker <= 0xef) ||
    marker === 0xfe;
  let offset = 2;
  while (offset < content.byteLength) {
    if (content[offset] !== 0xff) throw malformed('expected marker');
    // Skip fill bytes between markers.
    while (offset < content.byteLength && content[offset] === 0xff) offset += 1;
    if (offset >= content.byteLength) throw malformed('truncated marker');
    const marker = content[offset]!;
    offset += 1;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      // TEM and standalone RST markers carry no payload.
      continue;
    }
    if (marker === 0xd9) throw malformed('EOI before frame'); // EOI before any SOF
    if (marker === 0xda) throw malformed('scan before frame'); // SOS before any SOF
    if (ANY_SOF.has(marker)) {
      if (!SUPPORTED_SOF.has(marker)) {
        throw malformed('unsupported JPEG coding process');
      }
      // [length:2][precision:1][height:2][width:2][ncomp:1][3·ncomp bytes]
      if (offset + 8 > content.byteLength) throw malformed('truncated frame header');
      const segmentLength = bigEndian16(content, offset);
      const precision = content[offset + 2]!;
      const height = bigEndian16(content, offset + 3);
      const width = bigEndian16(content, offset + 5);
      const componentCount = content[offset + 7]!;
      if (precision !== 8) throw malformed('unsupported sample precision');
      if (componentCount !== 1 && componentCount !== 3 && componentCount !== 4) {
        throw malformed('unsupported component count');
      }
      if (segmentLength !== 8 + 3 * componentCount) {
        throw malformed('frame length does not match component data');
      }
      // The complete component table must actually be present.
      if (offset + segmentLength > content.byteLength) {
        throw malformed('truncated frame segment');
      }
      if (width === 0 || height === 0) throw malformed('invalid image size');
      return { width, height };
    }
    if (!KNOWN_SEGMENT(marker)) throw malformed('unknown marker');
    if (offset + 2 > content.byteLength) throw malformed('truncated segment length');
    const segmentLength = bigEndian16(content, offset);
    if (segmentLength < 2) throw malformed('invalid segment length');
    offset += segmentLength;
    if (offset > content.byteLength) throw malformed('truncated segment');
  }
  throw malformed('no frame header');
}
