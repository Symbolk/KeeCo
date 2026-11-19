import { createHash } from 'node:crypto';
import { PeerTrustError } from '@keeco/identity';
import { keeReadPageSize } from '@keeco/contracts';

/** Recheck the whole authorized view for each part. No cached copy survives a revocation. */
export function keeReadPage(document: Record<string, unknown>, query: Record<string, string>) {
  const bytes = Buffer.from(JSON.stringify(document));
  if (bytes.length > 16 * 1024 * 1024) throw new PeerTrustError('kee_view_too_large', 413);
  if (!query.digest && bytes.length <= keeReadPageSize) return document;
  const digest = createHash('sha256').update(bytes).digest('hex');
  const parts = Math.ceil(bytes.length / keeReadPageSize);
  if (query.digest) {
    const index = Number(query.part);
    if (query.digest !== digest || !Number.isInteger(index) || index < 0 || index >= parts)
      throw new PeerTrustError('kee_view_changed', 409);
    return {
      data: bytes
        .subarray(index * keeReadPageSize, (index + 1) * keeReadPageSize)
        .toString('base64url')
    };
  }
  return { identity: document.identity, subjectId: document.subjectId, pages: { digest, parts } };
}
