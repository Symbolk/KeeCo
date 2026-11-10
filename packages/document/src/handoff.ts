import { decodeBase64Text, encodeBase64Text } from '@keeco/contracts/base64';
import { utf8ByteLength } from '@keeco/contracts/utf8';
import {
  DocumentError,
  validActor,
  validDocumentRevision,
  validProposal,
  validReceipt,
  type DocumentActor,
  type DocumentRevision,
  type DocumentProposal,
  type DocumentReceipt
} from './types.js';

/** Resource history only. No identity, grant, executable instruction or Run state. */
export interface DocumentHandoffSnapshot {
  version: 1;
  documentId: string;
  revisions: (Omit<DocumentRevision, 'id' | 'content'> & { content: string; recordedAt: string })[];
  proposals: (Omit<DocumentProposal, 'content'> & { content: string })[];
  receipts: DocumentReceipt[];
}
export const MAX_DOCUMENT_HANDOFF_BYTES = 32 * 1024 * 1024;
const invalid = (): never => {
  throw new DocumentError('document_invalid', 'document: invalid handoff snapshot');
};
const object = (value: unknown, keys: readonly string[]): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return invalid();
  const row = value as Record<string, unknown>;
  if (Object.keys(row).length !== keys.length || keys.some((k) => !(k in row))) return invalid();
  return row;
};
const bytes = (value: unknown): Uint8Array => {
  if (typeof value !== 'string' || value.length > MAX_DOCUMENT_HANDOFF_BYTES) return invalid();
  const result = decodeBase64Text(value);
  if (encodeBase64Text(result) !== value) return invalid();
  return result;
};
const array = (value: unknown, max: number): unknown[] =>
  Array.isArray(value) && value.length <= max ? value : invalid();

/** Validate the wire boundary before rebuilding internal persistence; never import arbitrary state JSON. */
export function documentHandoffState(
  actor: DocumentActor,
  documentId: string,
  serialized: string
): string {
  if (!validActor(actor) || utf8ByteLength(serialized) > MAX_DOCUMENT_HANDOFF_BYTES)
    return invalid();
  let parsed: unknown;
  try {
    parsed = JSON.parse(serialized);
  } catch {
    return invalid();
  }
  const data = object(parsed, ['version', 'documentId', 'revisions', 'proposals', 'receipts']);
  if (data.version !== 1 || data.documentId !== documentId) return invalid();
  const revisions: [number, DocumentRevision][] = [];
  const times: [number, string][] = [];
  const revisionInputs = array(data.revisions, 256);
  if (!revisionInputs.length) return invalid();
  for (const input of revisionInputs) {
    const row = object(input, [
      'version',
      'content',
      'digest',
      'format',
      'sourceName',
      'recordedAt'
    ]);
    const content = bytes(row.content);
    const revision = { ...row, id: documentId, content } as unknown as DocumentRevision;
    if (
      !Number.isSafeInteger(revision.version) ||
      revision.version !== revisions.length + 1 ||
      typeof revision.digest !== 'string' ||
      typeof revision.format !== 'string' ||
      typeof revision.sourceName !== 'string' ||
      !validDocumentRevision(revision) ||
      typeof row.recordedAt !== 'string' ||
      !Number.isFinite(Date.parse(row.recordedAt))
    )
      return invalid();
    if (
      revisions.length &&
      ((revisions.at(-1)![1].format !== '' && revision.format !== revisions.at(-1)![1].format) ||
        (revisions.at(-1)![1].sourceName !== '' &&
          revision.sourceName !== revisions.at(-1)![1].sourceName))
    )
      return invalid();
    revisions.push([
      revision.version,
      {
        id: documentId,
        version: revision.version,
        content,
        digest: revision.digest,
        format: revision.format,
        sourceName: revision.sourceName
      }
    ]);
    times.push([revision.version, new Date(row.recordedAt).toISOString()]);
  }
  const seen = new Set<string>();
  const proposals = array(data.proposals, 128).map((input) => {
    const row = object(input, ['id', 'baseVersion', 'digest', 'content', 'metadata', 'status']);
    const proposal = { ...row, content: bytes(row.content) } as unknown as DocumentProposal;
    if (
      typeof proposal.id !== 'string' ||
      typeof proposal.digest !== 'string' ||
      !Number.isSafeInteger(proposal.baseVersion) ||
      proposal.baseVersion > revisions.length ||
      !validProposal(proposal) ||
      seen.has(proposal.id) ||
      utf8ByteLength(JSON.stringify(proposal.metadata)) > 1024 * 1024
    )
      return invalid();
    seen.add(proposal.id);
    const { id, ...stored } = proposal;
    return [id, stored];
  });
  seen.clear();
  const receipts = array(data.receipts, 256).map((input) => {
    const row = object(input, ['key', 'digest', 'response']);
    const receipt = row as unknown as DocumentReceipt;
    if (
      typeof receipt.key !== 'string' ||
      typeof receipt.digest !== 'string' ||
      !validReceipt(receipt) ||
      seen.has(receipt.key)
    )
      return invalid();
    seen.add(receipt.key);
    return [receipt.key, receipt];
  });
  const key = JSON.stringify([actor.tenantId, actor.userId, documentId]);
  return JSON.stringify(
    {
      revisions: [[key, revisions]],
      revisionTimes: [[key, times]],
      proposals: [[key, proposals]],
      receipts: [[key, receipts]]
    },
    (_key, value: unknown) =>
      value instanceof Uint8Array ? { type: 'Buffer', data: [...value] } : value
  );
}
