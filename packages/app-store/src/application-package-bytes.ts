import { z } from 'zod';
import { sha256BytesHex, sha256Hex } from '@keeco/contracts/sha256';
import { appPackagePathSchema, type ArchivedPackageBytes } from '@keeco/contracts';
import { encodeBase64Text } from '@keeco/contracts/base64';

// Internal encrypted-storage encoding, not a manifest or public intake format.
const headerSchema = z.strictObject({
  format: z.literal('keeco-app-storage-v1'),
  files: z
    .array(z.strictObject({ path: appPackagePathSchema, size: z.number().int().nonnegative() }))
    .min(1)
    .max(4096)
});
export const MAX_STORED_PACKAGE_BYTES = 68 * 1024 * 1024;
export function unpackApplicationBytes(
  bytes: Uint8Array,
  expectedDigest: string
): ArchivedPackageBytes {
  if (bytes.byteLength < 4 || bytes.byteLength > MAX_STORED_PACKAGE_BYTES)
    throw Error('package_archive_invalid');
  const length = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0);
  if (length > 4 * 1024 * 1024 || 4 + length > bytes.byteLength)
    throw Error('package_archive_invalid');
  const header = headerSchema.parse(
    JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(4, 4 + length)))
  );
  let offset = 4 + length;
  const inventory: { path: string; size: number; digest: string }[] = [];
  const files = header.files.map(({ path, size }) => {
    if (offset + size > bytes.byteLength) throw Error('package_archive_invalid');
    const content = bytes.subarray(offset, offset + size);
    offset += size;
    inventory.push({ path, size, digest: `sha256:${sha256BytesHex(content)}` });
    const chunks: string[] = [];
    for (let start = 0; start < content.byteLength; start += 24576)
      chunks.push(encodeBase64Text(content.subarray(start, start + 24576)));
    return { path, base64: chunks.join('') };
  });
  if (offset !== bytes.byteLength) throw Error('package_archive_invalid');
  // This inventory is the identity used by the historical writer, independent of storage order.
  inventory.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const digest = sha256Hex(JSON.stringify({ format: 'keeco-app-package-v1', files: inventory }));
  if (expectedDigest !== 'sha256:' + digest) throw Error('package_archive_invalid');
  return { files };
}
