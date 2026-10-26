import { newEntityId } from '@keeco/ids';
import { ArtifactService, SqliteArtifactMetaStore, type ArtifactByteReader } from '@keeco/artifacts/portable';
import { PortableDocumentHostAttachments } from '@keeco/execution-plane/portable';
import { DocumentError, type DocumentActor } from '@keeco/document/portable';
import { decodeBase64Text, encodeBase64Text } from '@keeco/contracts/base64';
import { mobileAttachmentPayloads, MOBILE_ATTACHMENT_CHUNK_BYTES } from '@keeco/contracts/mobile-attachments';
import { MobileArtifactBlobStore } from './artifact-blob-platform.js';
import { TrustedEntryFailure, type TrustedEntryHandler } from './trusted-engine-core.js';
import type { TrustedFileFacility } from '../src/trusted-files.js';
import type { TrustedAccountView } from './trusted-entries.js';

type Actor = DocumentActor & { accountId: string };
type Upload = {
  actor: Actor; name: string; mediaType: string; sizeBytes: number;
  bytes: Uint8Array; received: number; touched: number; busy: boolean;
  receipt?: Record<string, unknown>;
};
type ReadReply = { data: string; offset: number; nextOffset: number; done: boolean };
type Read = {
  actor: Actor; artifactId: string; reader: ArtifactByteReader; sizeBytes: number;
  offset: number; touched: number; busy: boolean; last?: ReadReply;
};
const EXPIRY_MS = 5 * 60 * 1000;
function refusal(statusCode: number, code: string, message: string): never {
  throw Object.assign(new Error(message), { statusCode, code });
}
function sameActor(a: Actor, b: Actor): boolean {
  return a.accountId === b.accountId && a.tenantId === b.tenantId && a.userId === b.userId;
}

/** Bounded attachment transport. Publication and access remain with the shared owner. */
export async function openTrustedAttachments(
  driver: ConstructorParameters<typeof SqliteArtifactMetaStore>[0],
  files: TrustedFileFacility,
  resolveCurrent: () => Promise<TrustedAccountView | null>,
  now: () => number = Date.now
) {
  const meta = new SqliteArtifactMetaStore(driver);
  await meta.initialize();
  const blobs = new MobileArtifactBlobStore(files);
  const attachments = new PortableDocumentHostAttachments(new ArtifactService(meta, blobs), meta);
  const uploads = new Map<string, Upload>();
  const reads = new Map<string, Read>();
  const active = new Set<Promise<unknown>>();
  let closed = false;
  const actor = async (): Promise<Actor> => {
    if (closed) refusal(503, 'attachment_unavailable', '附件服务已关闭。');
    const account = await resolveCurrent();
    if (!account?.ownerUser || account.ownerUser.status !== 'active') refusal(401, 'authentication_required', '请重新打开 KeeCo。');
    return { accountId: account.accountId, tenantId: account.ownerUser.tenantId, userId: account.ownerUser.userId };
  };
  const revalidate = async (expected: Actor) => {
    if (!sameActor(expected, await actor())) refusal(403, 'permission_denied', '无权访问该附件。');
  };
  const prune = async () => {
    for (const [id, upload] of uploads) if (!upload.busy && now() - upload.touched > EXPIRY_MS) uploads.delete(id);
    for (const [id, read] of reads) if (!read.busy && now() - read.touched > EXPIRY_MS) {
      await read.reader.close(); reads.delete(id);
    }
  };
  const entries = new Map<string, TrustedEntryHandler>();
  const register = <K extends keyof typeof mobileAttachmentPayloads>(
    operation: K,
    handle: (raw: unknown, current: Actor) => Promise<unknown>
  ) => entries.set(operation, raw => {
    const work = (async () => {
    const parsed = mobileAttachmentPayloads[operation].safeParse(raw);
    if (!parsed.success) throw new TrustedEntryFailure('trusted_payload_invalid', 'invalid attachment request');
    try {
      const current = await actor();
      await prune();
      return await handle(parsed.data, current);
    } catch (error) {
      if (error instanceof DocumentError) return {
        ok: false, status: error.code === 'document_not_found' ? 404 : error.code === 'document_idempotency_conflict' ? 409 : 400,
        code: error.code, message: error.code === 'document_not_found' ? '附件不存在。' : '附件请求无效。'
      };
      if (error instanceof Error && 'statusCode' in error) return {
        ok: false, status: error.statusCode, code: 'code' in error ? error.code : 'attachment_request_failed', message: error.message
      };
      throw error;
    }
    })();
    active.add(work);
    void work.then(() => active.delete(work), () => active.delete(work));
    return work;
  });
  const ownedUpload = (id: string, current: Actor) => {
    const upload = uploads.get(id);
    if (!upload || !sameActor(upload.actor, current)) refusal(404, 'attachment_upload_missing', '上传已过期，请重新选择文件。');
    if (upload.busy) refusal(409, 'attachment_busy', '附件正在保存，请稍后重试。');
    upload.touched = now(); return upload;
  };
  const ownedRead = (id: string, current: Actor) => {
    const read = reads.get(id);
    if (!read || !sameActor(read.actor, current)) refusal(404, 'attachment_read_missing', '附件读取已结束，请重新打开。');
    if (read.busy) refusal(409, 'attachment_busy', '附件正在读取，请稍后重试。');
    read.touched = now(); return read;
  };
  register('attachment.begin', async (raw, current) => {
    const input = mobileAttachmentPayloads['attachment.begin'].parse(raw);
    if ([...uploads.values()].filter(upload => !upload.receipt).length >= 2) refusal(429, 'attachment_upload_limit', '请等待当前文件上传完成。');
    // Receipts support transport retry, but never grow the in-memory operation ledger unboundedly.
    while (uploads.size >= 10) {
      const completed = [...uploads].find(([, upload]) => upload.receipt && !upload.busy);
      if (!completed) break;
      uploads.delete(completed[0]);
    }
    const uploadId = newEntityId();
    uploads.set(uploadId, { ...input, actor: current, bytes: new Uint8Array(input.sizeBytes), received: 0, touched: now(), busy: false });
    return { uploadId, chunkBytes: MOBILE_ATTACHMENT_CHUNK_BYTES };
  });
  register('attachment.append', async (raw, current) => {
    const input = mobileAttachmentPayloads['attachment.append'].parse(raw);
    const upload = ownedUpload(input.uploadId, current);
    if (upload.receipt) refusal(409, 'attachment_already_committed', '附件已保存。');
    const chunk = decodeBase64Text(input.data);
    if (!chunk.length || chunk.length > MOBILE_ATTACHMENT_CHUNK_BYTES || encodeBase64Text(chunk) !== input.data)
      refusal(400, 'attachment_chunk_invalid', '文件分块无效。');
    const end = input.offset + chunk.length;
    if (input.offset < upload.received && end <= upload.received
      && chunk.every((value, index) => upload.bytes[input.offset + index] === value)) return { receivedBytes: upload.received };
    if (input.offset !== upload.received || end > upload.sizeBytes) refusal(409, 'attachment_offset_conflict', '文件上传进度不一致，请重试。');
    upload.bytes.set(chunk, input.offset); upload.received = end;
    return { receivedBytes: end };
  });
  register('attachment.commit', async (raw, current) => {
    const { uploadId } = mobileAttachmentPayloads['attachment.commit'].parse(raw);
    const upload = ownedUpload(uploadId, current);
    if (upload.receipt) return upload.receipt;
    if (upload.received !== upload.sizeBytes) refusal(409, 'attachment_incomplete', '文件尚未上传完整。');
    upload.busy = true;
    try {
      const published = await attachments.publish(current, { id: uploadId, name: upload.name, mediaType: upload.mediaType, content: upload.bytes });
      await revalidate(current);
      const saved = await attachments.metadata(current, published.artifactId!);
      const nativeInputReady = /^(image|audio|video)\//u.test(saved.mediaType) || saved.mediaType === 'application/pdf';
      upload.receipt = {
        id: saved.artifactId, name: saved.name, mediaType: saved.mediaType, sizeBytes: saved.sizeBytes,
        contentDigest: saved.digest, storedCharacters: 0, extractedCharacters: 0, truncated: false,
        status: nativeInputReady ? 'ready' : 'pending', nativeInputReady,
        textExtractionStatus: 'not_required', createdAt: new Date(now()).toISOString()
      };
      upload.bytes = new Uint8Array();
      return upload.receipt;
    } finally { upload.busy = false; }
  });
  register('attachment.cancel', async (raw, current) => {
    const { uploadId } = mobileAttachmentPayloads['attachment.cancel'].parse(raw);
    const upload = ownedUpload(uploadId, current);
    if (upload.receipt) refusal(409, 'attachment_already_committed', '附件已保存。');
    uploads.delete(uploadId); return { canceled: true };
  });
  register('attachment.metadata', async (raw, current) => attachments.metadata(current, mobileAttachmentPayloads['attachment.metadata'].parse(raw).id));
  register('attachment.read.open', async (raw, current) => {
    if (reads.size >= 4) refusal(429, 'attachment_read_limit', '请关闭其他附件后重试。');
    const { id } = mobileAttachmentPayloads['attachment.read.open'].parse(raw);
    const { metadata, reader } = await attachments.openReader(current, id);
    try {
      await revalidate(current);
      if (reads.size >= 4) refusal(429, 'attachment_read_limit', '请关闭其他附件后重试。');
      const readId = newEntityId();
      reads.set(readId, { actor: current, artifactId: metadata.artifactId, reader, sizeBytes: metadata.sizeBytes, offset: 0, touched: now(), busy: false });
      return { readId, sizeBytes: metadata.sizeBytes, name: metadata.name, mediaType: metadata.mediaType };
    } catch (error) { await reader.close(); throw error; }
  });
  register('attachment.read', async (raw, current) => {
    const { readId, offset } = mobileAttachmentPayloads['attachment.read'].parse(raw);
    const read = ownedRead(readId, current); read.busy = true;
    try {
      await attachments.metadata(current, read.artifactId);
      if (read.last?.offset === offset) return read.last;
      if (offset !== read.offset || read.last?.done) refusal(409, 'attachment_offset_conflict', '附件读取进度不一致，请重新打开。');
      const chunk = await read.reader.next();
      await revalidate(current);
      const bytes = chunk.done ? new Uint8Array() : chunk.value;
      const nextOffset = offset + bytes.length;
      if (nextOffset > read.sizeBytes || (chunk.done && nextOffset !== read.sizeBytes)) throw new Error('attachment_read_truncated');
      const done = chunk.done || nextOffset === read.sizeBytes;
      if (done) await read.reader.close();
      read.offset = nextOffset;
      read.last = { offset, nextOffset, done, data: encodeBase64Text(bytes) };
      return read.last;
    } catch (error) { await read.reader.close(); reads.delete(readId); throw error; }
    finally { read.busy = false; }
  });
  register('attachment.read.close', async (raw, current) => {
    const { readId } = mobileAttachmentPayloads['attachment.read.close'].parse(raw);
    const read = ownedRead(readId, current);
    await read.reader.close(); reads.delete(readId); return { closed: true };
  });
  return {
    entries, attachments,
    async dispose() {
      closed = true;
      await Promise.allSettled([...active]);
      uploads.clear();
      await blobs.close(); reads.clear();
    }
  };
}
