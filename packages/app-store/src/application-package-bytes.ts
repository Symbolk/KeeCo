import { z } from 'zod';
import { appPackagePathSchema, type AppPackageUpload } from '@keeco/contracts';
import { encodeBase64Text } from '@keeco/contracts/base64';
import { type AppPackageFile } from './app-package.js';
import { ApplicationError } from './application-catalog.js';

// Internal encrypted-storage encoding, not a manifest or public intake format.
const headerSchema = z.strictObject({
  format: z.literal('keeco-app-storage-v1'),
  files: z
    .array(z.strictObject({ path: appPackagePathSchema, size: z.number().int().nonnegative() }))
    .min(1)
    .max(4096)
});
export const MAX_STORED_PACKAGE_BYTES = 68 * 1024 * 1024;
export function packApplicationBytes(files: readonly AppPackageFile[]): Uint8Array {
  const header = new TextEncoder().encode(
    JSON.stringify({
      format: 'keeco-app-storage-v1',
      files: files.map(({ path, bytes }) => ({ path, size: bytes.byteLength }))
    })
  );
  const size =
    4 + header.byteLength + files.reduce((total, file) => total + file.bytes.byteLength, 0);
  if (size > MAX_STORED_PACKAGE_BYTES) throw new ApplicationError('app_invalid');
  const result = new Uint8Array(size);
  new DataView(result.buffer).setUint32(0, header.byteLength);
  result.set(header, 4);
  let offset = 4 + header.byteLength;
  for (const file of files) {
    result.set(file.bytes, offset);
    offset += file.bytes.byteLength;
  }
  return result;
}
export function unpackApplicationBytes(bytes: Uint8Array): AppPackageUpload {
  if (bytes.byteLength < 4 || bytes.byteLength > MAX_STORED_PACKAGE_BYTES)
    throw new ApplicationError('app_invalid');
  const length = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0);
  if (length > 4 * 1024 * 1024 || 4 + length > bytes.byteLength)
    throw new ApplicationError('app_invalid');
  const header = headerSchema.parse(
    JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(4, 4 + length)))
  );
  let offset = 4 + length;
  const files = header.files.map(({ path, size }) => {
    if (offset + size > bytes.byteLength) throw new ApplicationError('app_invalid');
    const content = bytes.subarray(offset, offset + size);
    offset += size;
    const chunks: string[] = [];
    for (let start = 0; start < content.byteLength; start += 24576)
      chunks.push(encodeBase64Text(content.subarray(start, start + 24576)));
    return { path, base64: chunks.join('') };
  });
  if (offset !== bytes.byteLength) throw new ApplicationError('app_invalid');
  return { files };
}
