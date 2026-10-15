import { describe, expect, test, afterAll } from 'vitest';
import { InMemoryDocumentStore } from '../../packages/document/src/memory.js';
import { type DocumentActor } from '../../packages/document/src/types.js';
import {
  OfficeService,
  ComputeHost,
  type AttachmentsPort,
  type ComputeJob,
  type OfficeInvocationContext
} from '@keeco/office';
import { parseZip, readPartBytes } from '@keeco/office-kernel';

/**
 * E-06 批量下载：1–20 pinned per-file requests compose into one zip with an
 * honest manifest. Per-file failures are manifest entries, never silent drops
 * and never a failed batch; retries are deterministic (same content → same
 * batch attachment id); an aborted batch publishes nothing.
 */

const actor: DocumentActor = { tenantId: 'tenant', userId: 'alice' };

const liveServices: OfficeService[] = [];
afterAll(async () => {
  for (const service of liveServices.splice(0)) await service.close();
});

interface FlakyAttachments extends AttachmentsPort {
  published: string[];
  failNext: () => void;
}

function flakyAttachments(): FlakyAttachments {
  const files = new Map<string, { name: string; content: Uint8Array }>();
  const published: string[] = [];
  let failing = false;
  return {
    published,
    failNext() {
      failing = true;
    },
    async read(_actor, id) {
      const file = files.get(id);
      if (!file) throw new Error('office: attachment not found');
      return { name: file.name, content: file.content };
    },
    async publish(_actor, id, name, content) {
      if (failing) {
        failing = false;
        throw new Error('fetch failed: ECONNREFUSED /var/run/keeco/office-attachments.sock');
      }
      // Production port is replay-safe per (owner, id): a repeat publication
      // of the same content-addressed id returns the existing record.
      const existing = files.get(id);
      if (existing) return { id, name: existing.name };
      files.set(id, { name, content });
      published.push(id);
      return { id, name };
    }
  };
}

/** Compute wrapper: lets a test observe (and abort on) the next compute job. */
interface ProbeCompute {
  run(job: ComputeJob, signal?: AbortSignal): Promise<{ document: Uint8Array; metadata: unknown }>;
  onJob(callback: (job: ComputeJob) => void): void;
}

function probeCompute(): ProbeCompute {
  const host = new ComputeHost();
  let observer: ((job: ComputeJob) => void) | undefined;
  return {
    onJob(callback) {
      observer = callback;
    },
    async run(job, signal) {
      if (observer) observer(job);
      return host.run(job, signal);
    }
  };
}

function makeService(compute: ProbeCompute, attachments: FlakyAttachments): OfficeService {
  const service = new OfficeService({
    store: new InMemoryDocumentStore(),
    attachments,
    compute: (job, signal) => compute.run(job, signal),
    installationAuthorizer: { authorize: async () => true }
  });
  liveServices.push(service);
  return service;
}

function humanContext(signal?: AbortSignal): OfficeInvocationContext {
  return {
    actor,
    installationId: 'install-1',
    callId: 'call-x',
    turnId: 'turn-x',
    source: 'human',
    ...(signal ? { signal } : {})
  };
}

async function createDeck(
  service: OfficeService,
  title: string,
  key: string
): Promise<{ documentId: string; version: number; digest: string }> {
  return (await service.invoke(actor, 'create', JSON.stringify({ title }), key)) as {
    documentId: string;
    version: number;
    digest: string;
  };
}

interface BatchResult {
  attachmentId: string;
  name: string;
  mediaType: string;
  sizeBytes: number;
  contentDigest: string;
  batch: {
    kind: string;
    requested: number;
    exported: number;
    failed: number;
    items: Array<Record<string, unknown>>;
  };
}

function batchBody(items: Array<Record<string, unknown>>): string {
  return JSON.stringify({ items });
}

describe('E-06 batch export', () => {
  test('mixed outcomes land in one readable zip with an honest manifest', async () => {
    const compute = probeCompute();
    const attachments = flakyAttachments();
    const service = makeService(compute, attachments);
    const first = await createDeck(service, '批量甲', 'create-e06-a');
    const second = await createDeck(service, '批量乙', 'create-e06-b');

    const result = (await service.invokeWithContext(
      humanContext(),
      'exportbatch',
      batchBody([
        { documentId: first.documentId },
        { documentId: second.documentId, targetFormat: 'pdf' },
        { documentId: 'missing-document' }
      ]),
      'e06-mix'
    )) as BatchResult;

    expect(result.attachmentId).toMatch(/^office-export-batch-[0-9a-f]{40}$/);
    expect(result.mediaType).toBe('application/zip');
    expect(result.contentDigest).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(result.sizeBytes).toBeGreaterThan(0);
    expect(result.batch.kind).toBe('office-export-batch');
    expect(result.batch.requested).toBe(3);
    expect(result.batch.exported).toBe(2);
    expect(result.batch.failed).toBe(1);

    const okEntries = result.batch.items.filter((item) => item['status'] === 'ok');
    expect(okEntries.map((item) => item['file'])).toEqual(['批量甲.pptx', '批量乙.pdf']);
    expect(okEntries[0]!['version']).toBe(first.version);
    expect(okEntries[0]!['digest']).toBe(first.digest);
    expect(typeof okEntries[0]!['attachmentId']).toBe('string');
    expect(okEntries[0]!['sizeBytes']).toBeGreaterThan(0);
    const failedEntry = result.batch.items.find((item) => item['status'] === 'failed')!;
    expect(failedEntry['code']).toBe('not_found');
    expect(typeof failedEntry['message']).toBe('string');

    // The archive is a real zip: every file entry plus manifest.json, and the
    // embedded manifest is byte-identical to the returned one.
    const archive = await attachments.read(actor, result.attachmentId);
    const zip = parseZip(archive.content);
    expect(zip.entries.map((entry) => entry.name).sort()).toEqual([
      'manifest.json',
      '批量乙.pdf',
      '批量甲.pptx'
    ]);
    // Batch archives are stored (method 0), so extraction needs no inflate.
    const noInflate = {
      sha256: (): string => '',
      inflate: (): Uint8Array => {
        throw new Error('stored archives never inflate');
      }
    };
    const embedded = JSON.parse(
      new TextDecoder().decode(
        readPartBytes(
          zip.entries.find((e) => e.name === 'manifest.json')!,
          noInflate
        )
      )
    );
    expect(embedded).toEqual(result.batch);
    // Publication list: two per-item artifacts plus the one batch archive.
    expect(attachments.published).toHaveLength(3);
    expect(attachments.published.filter((id) => id.startsWith('office-export-batch-'))).toEqual([
      result.attachmentId
    ]);
  });

  test('a stale version pin fails that item honestly; current pins share the revision', async () => {
    const compute = probeCompute();
    const attachments = flakyAttachments();
    const service = makeService(compute, attachments);
    const deck = await createDeck(service, '钉住版本', 'create-e06-pin');
    const edited = (await service.invokeWithContext(
      humanContext(),
      'transact',
      JSON.stringify({
        documentId: deck.documentId,
        baseVersion: deck.version,
        baseDigest: deck.digest,
        commands: [{ type: 'insertSlide', clientRef: 'pin-edit', title: '第二版' }]
      }),
      'transact-e06-pin'
    )) as { version: number; digest: string };

    const result = (await service.invokeWithContext(
      humanContext(),
      'exportbatch',
      batchBody([
        { documentId: deck.documentId, targetVersion: deck.version },
        { documentId: deck.documentId, targetVersion: edited.version },
        { documentId: deck.documentId }
      ]),
      'e06-pin'
    )) as BatchResult;

    expect(result.batch.exported).toBe(2);
    expect(result.batch.failed).toBe(1);
    // The stale pin (version 1 after the document moved to 2) is an honest
    // per-item failure — the export anti-stale contract is not weakened by
    // the batch shape.
    const stale = result.batch.items[0]!;
    expect(stale['status']).toBe('failed');
    expect(stale['code']).toBe('version_conflict');
    // Current pin and unpinned both exported revision 2: same artifact, one
    // shared zip entry.
    const pinned = result.batch.items[1]!;
    const unpinned = result.batch.items[2]!;
    expect(pinned['version']).toBe(edited.version);
    expect(pinned['digest']).toBe(edited.digest);
    expect(unpinned['version']).toBe(edited.version);
    expect(unpinned['attachmentId']).toBe(pinned['attachmentId']);
    expect(unpinned['file']).toBe(pinned['file']);
    const names = parseZip((await attachments.read(actor, result.attachmentId)).content)
      .entries.map((entry) => entry.name)
      .sort();
    expect(names).toEqual(['manifest.json', '钉住版本.pptx']);
  });

  test('two documents exporting under the same filename get deduped names', async () => {
    const compute = probeCompute();
    const attachments = flakyAttachments();
    const service = makeService(compute, attachments);
    const left = await createDeck(service, '同名文件', 'create-e06-dedup-l');
    const right = await createDeck(service, '同名文件', 'create-e06-dedup-r');

    const result = (await service.invokeWithContext(
      humanContext(),
      'exportbatch',
      batchBody([{ documentId: left.documentId }, { documentId: right.documentId }]),
      'e06-dedup'
    )) as BatchResult;

    expect(result.batch.exported).toBe(2);
    const [firstItem, secondItem] = result.batch.items;
    expect(firstItem!['attachmentId']).not.toBe(secondItem!['attachmentId']);
    expect(firstItem!['file']).toBe('同名文件.pptx');
    expect(secondItem!['file']).toBe('同名文件 (2).pptx');
    const names = parseZip((await attachments.read(actor, result.attachmentId)).content)
      .entries.map((entry) => entry.name)
      .sort();
    expect(names).toEqual(['manifest.json', '同名文件 (2).pptx', '同名文件.pptx']);
  });

  test('retries are deterministic: same items → same batch attachment id, no duplicates', async () => {
    const compute = probeCompute();
    const attachments = flakyAttachments();
    const service = makeService(compute, attachments);
    const deck = await createDeck(service, '重试一致', 'create-e06-retry');
    const items = [{ documentId: deck.documentId }];

    const first = (await service.invokeWithContext(
      humanContext(),
      'exportbatch',
      batchBody(items),
      'e06-retry-a'
    )) as BatchResult;
    // Same key (transport retry) replays the whole batch receipt.
    const replay = (await service.invokeWithContext(
      humanContext(),
      'exportbatch',
      batchBody(items),
      'e06-retry-a'
    )) as BatchResult;
    // Different key (user retries) recomputes — the content-addressed batch
    // publication id and the per-item publications stay identical anyway.
    const rekeyed = (await service.invokeWithContext(
      humanContext(),
      'exportbatch',
      batchBody(items),
      'e06-retry-b'
    )) as BatchResult;

    expect(replay.attachmentId).toBe(first.attachmentId);
    expect(rekeyed.attachmentId).toBe(first.attachmentId);
    expect(rekeyed.batch).toEqual(first.batch);
    // One per-item artifact and one archive — retries published nothing new.
    expect(attachments.published).toHaveLength(2);
  });

  test('an aborted batch publishes no archive (cancel honesty)', async () => {
    const compute = probeCompute();
    const attachments = flakyAttachments();
    const service = makeService(compute, attachments);
    const deck = await createDeck(service, '取消批量', 'create-e06-cancel');

    const caller = new AbortController();
    compute.onJob(() => caller.abort(new Error('user navigated away')));
    const failure = await service
      .invokeWithContext(
        humanContext(caller.signal),
        'exportbatch',
        batchBody([{ documentId: deck.documentId }]),
        'e06-cancel'
      )
      .then(
        () => undefined,
        (error: unknown) => error
      );
    const error = failure as { code: string; message: string; details: Record<string, unknown> };
    expect(error.code).toBe('compute_unavailable');
    expect(error.message).toBe(
      'office: batch export cancelled before completion; nothing was published'
    );
    expect(error.details).toMatchObject({
      operation: 'exportbatch',
      diagnosis: 'cancelled',
      retryable: true
    });
    expect(attachments.published).toEqual([]);
  });

  test('duplicate items share one zip entry and both manifest rows point at it', async () => {
    const compute = probeCompute();
    const attachments = flakyAttachments();
    const service = makeService(compute, attachments);
    const deck = await createDeck(service, '重复条目', 'create-e06-dup');

    const result = (await service.invokeWithContext(
      humanContext(),
      'exportbatch',
      batchBody([
        { documentId: deck.documentId },
        { documentId: deck.documentId, targetVersion: deck.version }
      ]),
      'e06-dup'
    )) as BatchResult;

    expect(result.batch.exported).toBe(2);
    const [left, right] = result.batch.items;
    expect(left!['attachmentId']).toBe(right!['attachmentId']);
    expect(left!['file']).toBe(right!['file']);
    const names = parseZip((await attachments.read(actor, result.attachmentId)).content)
      .entries.map((entry) => entry.name)
      .sort();
    expect(names).toEqual(['manifest.json', '重复条目.pptx']);
  });

  test('items are validated as sealed document controls only', async () => {
    const compute = probeCompute();
    const attachments = flakyAttachments();
    const service = makeService(compute, attachments);

    const empty = await service
      .invokeWithContext(
        humanContext(),
        'exportbatch',
        JSON.stringify({ items: [] }),
        'e06-v-empty'
      )
      .then(
        () => undefined,
        (error: unknown) => error as { code: string; message: string }
      );
    expect(empty!.code).toBe('invalid_request');
    expect(empty!.message).toMatch(/1–20/);

    const tooMany = Array.from({ length: 21 }, () => ({ documentId: 'd' }));
    const overflow = await service
      .invokeWithContext(
        humanContext(),
        'exportbatch',
        JSON.stringify({ items: tooMany }),
        'e06-v-many'
      )
      .then(
        () => undefined,
        (error: unknown) => error as { code: string; message: string }
      );
    expect(overflow!.code).toBe('invalid_request');

    const rogue = await service
      .invokeWithContext(
        humanContext(),
        'exportbatch',
        JSON.stringify({ items: [{ documentId: 'd', fileName: 'x.pdf' }] }),
        'e06-v-rogue'
      )
      .then(
        () => undefined,
        (error: unknown) => error as { code: string; message: string }
      );
    expect(rogue!.code).toBe('invalid_request');
    expect(rogue!.message).toContain('fileName');

    const badFormat = await service
      .invokeWithContext(
        humanContext(),
        'exportbatch',
        JSON.stringify({ items: [{ documentId: 'd', targetFormat: 'docx' }] }),
        'e06-v-format'
      )
      .then(
        () => undefined,
        (error: unknown) => error as { code: string; message: string }
      );
    expect(badFormat!.code).toBe('invalid_request');

    expect(attachments.published).toEqual([]);
  });
});
