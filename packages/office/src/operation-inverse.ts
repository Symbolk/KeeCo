import type { DocumentOperation, DocumentRevision } from '@keeco/document';
import { MAX_CONTROL_BYTES } from '@keeco/document';
import { decodeTextSource } from './text-format.js';
import { conflict, OfficeServiceError } from './errors.js';

type Patch = {
  type: 'patchSourceRange';
  startCharacter: number;
  endCharacter: number;
  expectedText: string;
  replacement: string;
};
export function sourceDifference(before: DocumentRevision, after: DocumentRevision): Patch[] {
  const a = [...decodeTextSource(before.content).text],
    b = [...decodeTextSource(after.content).text];
  let start = 0;
  while (start < Math.min(a.length, b.length) && a[start] === b[start]) start++;
  if (start === a.length && start === b.length) return [];
  let suffix = 0;
  while (
    suffix < Math.min(a.length, b.length) - start &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  )
    suffix++;
  return [
    {
      type: 'patchSourceRange',
      startCharacter: start,
      endCharacter: a.length - suffix,
      expectedText: a.slice(start, a.length - suffix).join(''),
      replacement: b.slice(start, b.length - suffix).join('')
    }
  ];
}
function patches(value: readonly unknown[] | undefined): Patch[] | undefined {
  if (!value?.length) return undefined;
  if (value.some((item) => typeof item !== 'object' || item === null || Array.isArray(item)))
    return undefined;
  const rows = value as Record<string, unknown>[];
  if (
    rows.some(
      (row) =>
        row['type'] !== 'patchSourceRange' ||
        !Number.isSafeInteger(row['startCharacter']) ||
        !Number.isSafeInteger(row['endCharacter']) ||
        typeof row['expectedText'] !== 'string' ||
        typeof row['replacement'] !== 'string'
    )
  )
    return undefined;
  return structuredClone(value) as Patch[];
}

/** Mappings are proved against immutable bytes; model prose never determines
 * independence. Unknown structural changes reject the whole inverse group. */
export async function sourceOperationInverse(
  original: DocumentOperation,
  current: DocumentRevision,
  revision: (version: number) => Promise<DocumentRevision>,
  operationAt: (version: number) => Promise<DocumentOperation | undefined>,
  apply: (content: Buffer, commands: Patch[]) => Promise<Uint8Array>
): Promise<Patch[]> {
  if (current.version - original.resultVersion > 50)
    throw new OfficeServiceError(
      'unsupported_feature',
      'office: inverse history exceeds verification budget'
    );
  const before = await revision(original.baseVersion),
    after = await revision(original.resultVersion);
  if (before.digest !== original.baseDigest || after.digest !== original.resultDigest)
    throw conflict();
  const verified = async (
    base: DocumentRevision,
    result: DocumentRevision,
    record: DocumentOperation | undefined
  ) => {
    const proposed = patches(record?.commands);
    if (proposed && Buffer.from(await apply(base.content, proposed)).equals(result.content))
      return proposed.sort((a, b) => a.startCharacter - b.startCharacter);
    return sourceDifference(base, result);
  };
  const forward = await verified(before, after, original);
  let delta = 0;
  const inverse = forward.map((patch) => {
    const start = patch.startCharacter + delta;
    delta += [...patch.replacement].length - (patch.endCharacter - patch.startCharacter);
    return {
      type: 'patchSourceRange' as const,
      startCharacter: start,
      endCharacter: start + [...patch.replacement].length,
      expectedText: patch.replacement,
      replacement: patch.expectedText
    };
  });
  let prior = after;
  for (let version = original.resultVersion + 1; version <= current.version; version++) {
    const next = await revision(version);
    const edits = await verified(prior, next, await operationAt(version));
    for (const patch of inverse) {
      let shift = 0;
      for (const edit of edits) {
        if (
          edit.endCharacter < patch.startCharacter ||
          (edit.endCharacter === patch.startCharacter && edit.startCharacter !== edit.endCharacter)
        )
          shift += [...edit.replacement].length - (edit.endCharacter - edit.startCharacter);
        else if (
          edit.startCharacter > patch.endCharacter ||
          (edit.startCharacter === patch.endCharacter &&
            edit.startCharacter !== edit.endCharacter &&
            patch.startCharacter !== patch.endCharacter)
        )
          continue;
        else
          throw conflict(
            'office: a later operation overlaps this inverse group; all edits retained'
          );
      }
      patch.startCharacter += shift;
      patch.endCharacter += shift;
    }
    prior = next;
  }
  if (Buffer.byteLength(JSON.stringify(inverse)) > MAX_CONTROL_BYTES)
    throw new OfficeServiceError(
      'unsupported_feature',
      'office: inverse command group exceeds control budget'
    );
  const text = [...decodeTextSource(current.content).text];
  for (const patch of inverse)
    if (text.slice(patch.startCharacter, patch.endCharacter).join('') !== patch.expectedText)
      throw conflict('office: inverse anchor no longer matches');
  return inverse;
}
