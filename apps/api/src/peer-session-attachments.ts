import type { DocumentHostAttachments } from './document-attachments.js';
import { newEntityId } from '@keeco/ids';
import {
  PEER_SESSION_ATTACHMENT_CHUNK_BYTES,
  peerSessionAttachmentPayloads,
  type PeerSessionAttachmentOperation
} from '@keeco/contracts';
import { PeerTrustError } from '@keeco/identity';
import type { PeerSessionBinding } from '@keeco/connections';
import type { SessionSqliteDatabase } from '@keeco/session';
import { SqliteSessionPeerAccess } from '@keeco/session';
import type { DocumentActor, DocumentAttachments } from '@keeco/document';
import { agentAttachmentView } from './agent-attachments.js';

type Owner = DocumentActor;
type Upload = {
  actor: Owner;
  binding: PeerSessionBinding;
  name: string;
  mediaType: string;
  bytes: Buffer;
  received: number;
  touched: number;
  busy: boolean;
  receipt?: Record<string, unknown>;
  error?: string;
};
const same = (a: PeerSessionBinding, b: PeerSessionBinding) =>
  a.pairingId === b.pairingId &&
  a.grantId === b.grantId &&
  a.revision === b.revision &&
  a.deviceId === b.deviceId &&
  a.sessionId === b.sessionId;

/** Transport buffers only; the existing attachment owner publishes and reads bytes. */
export class PeerSessionAttachments {
  private readonly uploads = new Map<string, Upload>();
  private readonly commits = new Set<Promise<void>>();
  private readonly reads = new Map<string, { bytes: Buffer; touched: number; digest: string }>();
  constructor(
    private readonly db: SessionSqliteDatabase,
    private readonly owner: DocumentAttachments & Pick<DocumentHostAttachments, 'metadata'>
  ) {}
  async initialize() {
    await this.db.migrate('session-peer-attachments', 1, [
      {
        sql: `CREATE TABLE session_peer_attachments (
      tenant_id TEXT NOT NULL, actor_id TEXT NOT NULL, artifact_id TEXT NOT NULL,
      binding TEXT NOT NULL CHECK(json_valid(binding)), created_at TEXT NOT NULL,
      PRIMARY KEY(tenant_id,actor_id,artifact_id))`
      }
    ]);
  }
  async close() {
    await Promise.allSettled(this.commits);
    this.uploads.clear();
    this.reads.clear();
  }
  async permits(actor: Owner, binding: PeerSessionBinding, ids: readonly string[]) {
    for (const id of ids) {
      const row = (
        await this.db.query(
          'SELECT binding FROM session_peer_attachments WHERE tenant_id=? AND actor_id=? AND artifact_id=?',
          [actor.tenantId, actor.userId, id]
        )
      ).rows[0];
      if (!row || !same(JSON.parse(String(row.binding)), binding))
        throw new PeerTrustError('peer_resource_denied');
    }
  }
  private async permitsRead(actor: Owner, binding: PeerSessionBinding, id: string) {
    const uploaded = (await this.db.query(`SELECT 1 FROM session_peer_attachments
      WHERE tenant_id=? AND actor_id=? AND artifact_id=? AND json_extract(binding,'$.sessionId')=?`,
      [actor.tenantId, actor.userId, id, binding.sessionId])).rows[0];
    if (uploaded) return;
    const tables = new Set((await this.db.query("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('session_inputs','session_resource_links')")).rows.map((row) => row.name));
    if (tables.has('session_inputs') && (await this.db.query(`SELECT 1 FROM session_inputs i, json_each(i.attachment_version_ids) a
      WHERE i.tenant_id=? AND i.session_id=? AND a.value=? LIMIT 1`, [actor.tenantId, binding.sessionId, id])).rows.length) return;
    if (tables.has('session_resource_links') && (await this.db.query(`SELECT 1 FROM session_resource_links
      WHERE tenant_id=? AND session_id=? AND unlinked_at IS NULL AND (resource_id=? OR version_ref=?) LIMIT 1`,
      [actor.tenantId, binding.sessionId, id, id])).rows.length) return;
    throw new PeerTrustError('peer_resource_denied');
  }
  async request(
    actor: Owner,
    binding: PeerSessionBinding,
    operation: PeerSessionAttachmentOperation,
    raw: unknown
  ) {
    const parsed = peerSessionAttachmentPayloads[operation].safeParse(raw);
    if (!parsed.success) throw new PeerTrustError('peer_request_invalid', 400);
    const now = Date.now();
    for (const [id, upload] of this.uploads)
      if (!upload.busy && now - upload.touched > 300000) this.uploads.delete(id);
    for (const [id, read] of this.reads) if (now - read.touched > 300000) this.reads.delete(id);
    if (operation === 'read') {
      const { attachmentId, offset } = peerSessionAttachmentPayloads.read.parse(raw);
      await this.permitsRead(actor, binding, attachmentId);
      const metadata = await this.owner.metadata(actor, attachmentId);
      const key = `${actor.tenantId}:${actor.userId}:${attachmentId}`;
      let cached = this.reads.get(key);
      if (!cached || cached.digest !== metadata.digest) {
        if (this.reads.size >= 4) this.reads.delete(this.reads.keys().next().value!);
        const file = await this.owner.read(actor, attachmentId);
        cached = { bytes: file.content, digest: metadata.digest, touched: now };
        this.reads.set(key, cached);
      }
      cached.touched = now;
      if (offset > cached.bytes.length) throw new PeerTrustError('peer_request_invalid', 400);
      const end = Math.min(offset + 65536, cached.bytes.length);
      return {
        offset,
        nextOffset: end,
        done: end === cached.bytes.length,
        sizeBytes: cached.bytes.length,
        mediaType: metadata.mediaType,
        data: cached.bytes.subarray(offset, end).toString('base64')
      };
    }
    if (operation === 'begin') {
      const input = peerSessionAttachmentPayloads.begin.parse(raw);
      if ([...this.uploads.values()].filter((value) => !value.receipt && !value.error).length >= 4)
        throw new PeerTrustError('peer_attachment_busy', 429);
      while (this.uploads.size >= 16) {
        const old = [...this.uploads].find(([, value]) => (value.receipt || value.error) && !value.busy);
        if (!old) break;
        this.uploads.delete(old[0]);
      }
      const uploadId = newEntityId();
      this.uploads.set(uploadId, {
        actor,
        binding,
        name: input.name,
        mediaType: input.mediaType,
        bytes: Buffer.alloc(input.sizeBytes),
        received: 0,
        touched: now,
        busy: false
      });
      return { uploadId, chunkBytes: PEER_SESSION_ATTACHMENT_CHUNK_BYTES };
    }
    if (operation === 'detail') {
      const { attachmentId } = peerSessionAttachmentPayloads.detail.parse(raw);
      await this.permitsRead(actor, binding, attachmentId);
      return agentAttachmentView(await this.owner.read(actor, attachmentId));
    }
    const { uploadId } = raw as { uploadId: string };
    const upload = this.uploads.get(uploadId);
    if (
      !upload ||
      upload.actor.tenantId !== actor.tenantId ||
      upload.actor.userId !== actor.userId ||
      !same(upload.binding, binding)
    )
      throw new PeerTrustError('peer_attachment_missing', 404);
    upload.touched = now;
    if (operation === 'status' || (operation === 'commit' && (upload.busy || upload.receipt || upload.error)))
      return upload.receipt ? { state: 'completed', attachment: upload.receipt } : upload.error ? { state: 'failed', code: upload.error } : { state: 'pending' };
    if (upload.busy) throw new PeerTrustError('peer_attachment_busy', 409);
    upload.touched = now;
    if (operation === 'cancel') {
      if (upload.receipt) throw new PeerTrustError('peer_attachment_committed', 409);
      this.uploads.delete(uploadId);
      return { canceled: true };
    }
    if (operation === 'append') {
      if (upload.receipt) throw new PeerTrustError('peer_attachment_committed', 409);
      const { offset, data } = peerSessionAttachmentPayloads.append.parse(raw);
      const bytes = Buffer.from(data, 'base64');
      if (
        !bytes.length ||
        bytes.length > PEER_SESSION_ATTACHMENT_CHUNK_BYTES ||
        bytes.toString('base64') !== data
      )
        throw new PeerTrustError('peer_request_invalid', 400);
      const end = offset + bytes.length;
      if (
        offset < upload.received &&
        end <= upload.received &&
        upload.bytes.subarray(offset, end).equals(bytes)
      )
        return { receivedBytes: upload.received };
      if (offset !== upload.received || end > upload.bytes.length)
        throw new PeerTrustError('peer_attachment_offset_conflict', 409);
      bytes.copy(upload.bytes, offset);
      upload.received = end;
      return { receivedBytes: end };
    }
    if (upload.received !== upload.bytes.length)
      throw new PeerTrustError('peer_attachment_incomplete', 409);
    upload.busy = true;
    // Keep a separate commit authorization scope alive until publication ends.
    const commit = new SqliteSessionPeerAccess(this.db).guard(binding, 'attachment.submit', () => this.publish(actor, binding, uploadId, upload, now))
      .catch(() => { upload.error = 'peer_attachment_commit_failed'; })
      .finally(() => { upload.busy = false; this.commits.delete(commit); });
    this.commits.add(commit);
    return { state: 'pending' };
  }
  private async publish(actor: Owner, binding: PeerSessionBinding, uploadId: string, upload: Upload, now: number) {
    try {
      const published = await this.owner.publish(actor, {
        id: uploadId,
        name: upload.name,
        mediaType: upload.mediaType,
        content: upload.bytes
      });
      const artifactId = published.artifactId ?? published.id;
      await this.db.transaction([
        {
          sql: 'INSERT INTO session_peer_attachments(tenant_id,actor_id,artifact_id,binding,created_at) VALUES(?,?,?,?,?) ON CONFLICT(tenant_id,actor_id,artifact_id) DO NOTHING',
          params: [
            actor.tenantId,
            actor.userId,
            artifactId,
            JSON.stringify(binding),
            new Date(now).toISOString()
          ]
        }
      ]);
      await this.permits(actor, binding, [artifactId]);
      upload.receipt = agentAttachmentView({ ...published, id: artifactId, content: upload.bytes });
      upload.bytes = Buffer.alloc(0);
    } finally {
      upload.busy = false;
      upload.touched = Date.now();
    }
  }
}
