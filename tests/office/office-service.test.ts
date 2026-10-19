import { describe, expect, test, afterAll } from 'vitest';
import { InMemoryDocumentStore } from '../../packages/document/src/memory.js';
import { officeDocumentId, documentDigest } from '@keeco/document';
import {
  parseInvocation,
  requestDigest
} from '../../packages/plugins/src/builtin/office/service/src/arguments.js';
import { type DocumentActor } from '../../packages/document/src/types.js';
import { OfficeService } from '../../packages/plugins/src/builtin/office/service/src/service.js';
import type {
  AttachmentsPort,
  OfficeInvocationContext
} from '../../packages/plugins/src/builtin/office/service/src/service.js';
import type { ReviewScope } from '../../packages/plugins/src/builtin/office/service/src/review-scope.js';
import { ComputeHost } from '../../packages/plugins/src/builtin/office/service/src/worker-host.js';
import { createPresentation } from '../../packages/plugins/src/builtin/office/kernel/src/create.js';
import { DocxFormatEngine } from '../../packages/plugins/src/builtin/office/service/src/docx-format.js';
import { PNG } from 'pngjs';
import { deflateRawSync } from 'node:zlib';
import { parseZip, writeZip } from '../../packages/plugins/src/builtin/office/kernel/src/zip.js';
import { newEntityId, isEntityId } from '@keeco/ids';

const actor: DocumentActor = { tenantId: 'tenant', userId: 'alice' };
const other: DocumentActor = { tenantId: 'tenant', userId: 'mallory' };

const liveServices: OfficeService[] = [];
afterAll(async () => {
  for (const service of liveServices.splice(0)) await service.close();
});

function memoryAttachments(): AttachmentsPort & { published: Map<string, Uint8Array> } {
  const files = new Map<string, { name: string; content: Uint8Array }>();
  const published = new Map<string, Uint8Array>();
  const publications = new Map<string, string>();
  return {
    published,
    async read(_actor, id) {
      const file = files.get(id);
      if (!file) throw new Error('office: attachment not found');
      return { name: file.name, content: file.content };
    },
    async publish(_actor, publicationKey, name, content) {
      const id = publications.get(publicationKey) ?? newEntityId();
      publications.set(publicationKey, id);
      files.set(publicationKey, { name, content });
      files.set(id, { name, content });
      published.set(id, content);
      return { id, name };
    }
  };
}

function makeService(existingStore?: InMemoryDocumentStore): {
  service: OfficeService;
  store: InMemoryDocumentStore;
  attachments: ReturnType<typeof memoryAttachments>;
} {
  const store = existingStore ?? new InMemoryDocumentStore();
  const attachments = memoryAttachments();
  const computeHost = new ComputeHost();
  const service = new OfficeService({
    store,
    attachments,
    compute: (job, signal) => computeHost.run(job, signal),
    installationAuthorizer: { authorize: async () => true }
  });
  liveServices.push(service);
  return { service, store, attachments };
}

/** Direct human invocations (source 'human') with an explicit context. */
function humanContext(base?: Partial<OfficeInvocationContext>): OfficeInvocationContext {
  return {
    actor,
    installationId: 'install-1',
    callId: 'call-x',
    turnId: 'turn-x',
    source: 'human',
    ...base
  };
}

async function createdDeck(): Promise<{
  service: OfficeService;
  store: InMemoryDocumentStore;
  attachments: ReturnType<typeof memoryAttachments>;
  documentId: string;
  version: number;
  digest: string;
}> {
  const context = makeService();
  const created = (await context.service.invoke(
    actor,
    'create',
    JSON.stringify({ title: '季度总结', theme: 'business' }),
    'create-1'
  )) as {
    documentId: string;
    version: number;
    digest: string;
  };
  return {
    ...context,
    documentId: created.documentId,
    version: created.version,
    digest: created.digest
  };
}

describe('16 operations over the Document authority', () => {
  test('renders a pinned historical revision without replacing or relabeling the current document', async () => {
    const context = await createdDeck();
    const slideId = await firstSlideId(context);
    const old = (await context.service.invoke(
      actor,
      'render',
      JSON.stringify({ documentId: context.documentId, slideId, targetVersion: 1 }),
      ''
    )) as { version: number; digest: string; metadata: { svg: string } };
    const saved = (await context.service.invoke(
      actor,
      'transact',
      JSON.stringify({
        documentId: context.documentId,
        baseVersion: 1,
        baseDigest: context.digest,
        commands: [{ type: 'setNotes', slideId, text: '当前版本的备注' }]
      }),
      'snapshot-new-head'
    )) as { version: number; digest: string };
    expect(saved.version).toBe(2);
    const snapshot = (await context.service.invoke(
      actor,
      'render',
      JSON.stringify({ documentId: context.documentId, slideId, targetVersion: 1 }),
      ''
    )) as typeof old;
    expect(snapshot).toMatchObject({ version: 1, digest: context.digest });
    expect(snapshot.metadata.svg).toBe(old.metadata.svg);
    expect(
      await context.service.invoke(
        actor,
        'inspect',
        JSON.stringify({ documentId: context.documentId }),
        ''
      )
    ).toMatchObject({ version: saved.version, digest: saved.digest });
    await expect(
      context.service.invoke(
        other,
        'render',
        JSON.stringify({ documentId: context.documentId, slideId, targetVersion: 1 }),
        ''
      )
    ).rejects.toMatchObject({ code: 'not_found' });
    await expect(
      context.service.invokeWithReviews(
        humanContext({ callId: 'snapshot-scope' }),
        [
          {
            documentId: context.documentId,
            version: saved.version,
            digest: saved.digest,
            format: 'pptx',
            slideId
          }
        ],
        'render',
        JSON.stringify({ documentId: context.documentId, slideId, targetVersion: 1 }),
        ''
      )
    ).rejects.toMatchObject({ code: 'review_scope_denied' });
    expect(() =>
      parseInvocation(
        'render',
        JSON.stringify({
          documentId: context.documentId,
          targetVersion: 1,
          theme: 'business',
          baseVersion: 2,
          baseDigest: saved.digest,
          slideId
        })
      )
    ).toThrow();
  });
  test('create allocates a UUIDv7, version 1 and capability markers', async () => {
    const { service, documentId, version, digest } = await createdDeck();
    expect(isEntityId(documentId)).toBe(true);
    expect(version).toBe(1);
    expect(digest).toBeTypeOf('string');
    const caps = (await service.invoke(actor, 'capabilities', '{}', '')) as {
      formats: Record<string, { available: boolean }>;
      formatCapabilities: Array<{
        format: string;
        commands?: string[];
        commandSchemas?: Record<string, Record<string, unknown>>;
        tableWorkflow?: string;
      }>;
      themes: Record<string, unknown>;
      layouts: string[];
    };
    expect(caps.formats.pptx!.available).toBe(true);
    expect(caps.formats.docx!.available).toBe(true);
    expect(caps.formats.markdown!.available).toBe(true);
    expect(caps.formatCapabilities.find((entry) => entry.format === 'markdown')?.commands).toEqual([
      'patchSourceRange',
      'replaceSourceText'
    ]);
    const docx = caps.formatCapabilities.find((entry) => entry.format === 'docx');
    expect(docx?.commandSchemas?.insertTable).toMatchObject({
      required: ['type', 'rows', 'columns'],
      additionalProperties: false,
      properties: {
        rows: { type: 'integer', minimum: 1, maximum: 20 },
        columns: { type: 'integer', minimum: 1, maximum: 10 }
      }
    });
    expect(docx?.commandSchemas?.setTextBody).toMatchObject({
      required: ['type', 'blockId', 'text'],
      additionalProperties: false
    });
    expect(docx?.tableWorkflow).toContain('Inspect the saved revision');
    expect(caps.themes).toHaveProperty('business');
    expect(caps.layouts).toContain('cover');
  });

  test('create/open replay is idempotent through the store receipt', async () => {
    const { service, documentId } = await createdDeck();
    const again = (await service.invoke(
      actor,
      'create',
      JSON.stringify({ title: '季度总结', theme: 'business' }),
      'create-1'
    )) as { documentId: string };
    expect(again.documentId).toBe(documentId);
    await expect(
      service.invoke(
        actor,
        'create',
        JSON.stringify({ title: '不同内容', theme: 'business' }),
        'create-1'
      )
    ).rejects.toMatchObject({ code: 'idempotency_conflict' });
  });

  test('replays a pre-migration create receipt and preserves its old document ID after remount', async () => {
    const context = makeService();
    const key = 'historical-create';
    const body = JSON.stringify({ title: '历史文档', theme: 'business' });
    const id = officeDocumentId(actor, key);
    const content = Buffer.from(createPresentation('历史文档'));
    const receipt = {
      documentId: id,
      version: 1,
      digest: documentDigest(content),
      format: 'pptx',
      sourceName: '历史文档.pptx'
    };
    await context.store.transact(
      actor,
      id,
      key,
      requestDigest('create', parseInvocation('create', body).args),
      async (tx) => {
        await tx.commit({
          id,
          version: 1,
          content,
          digest: receipt.digest,
          format: 'pptx',
          sourceName: receipt.sourceName
        });
        return receipt;
      }
    );
    expect(await context.service.invoke(actor, 'create', body, key)).toEqual(receipt);
    const remounted = makeService(context.store);
    expect(await remounted.service.invoke(actor, 'create', body, key)).toEqual(receipt);
    await expect(
      remounted.service.invoke(actor, 'create', JSON.stringify({ title: '不同输入' }), key)
    ).rejects.toMatchObject({ code: 'idempotency_conflict' });
    expect((await context.store.readDocument(actor, id, 0)).content).toEqual(content);
  });

  test('reopens a historical attachment document without reimporting over human changes', async () => {
    const context = makeService();
    const attachmentId = 'historical-attachment';
    await context.attachments.publish(
      actor,
      attachmentId,
      '历史.pptx',
      createPresentation('原始附件')
    );
    const id = officeDocumentId(actor, `attachment:${attachmentId}`);
    const content = Buffer.from(createPresentation('人工已经修改的内容'));
    await context.store.insertRevision(actor, {
      id,
      version: 1,
      content,
      digest: documentDigest(content),
      format: 'pptx',
      sourceName: '历史.pptx'
    });
    const body = JSON.stringify({ attachmentId });
    const opened = await context.service.invoke(actor, 'open', body, 'reopen-old');
    expect(opened).toMatchObject({ documentId: id, version: 1, digest: documentDigest(content) });
    expect(JSON.stringify(opened)).toContain('人工已经修改的内容');
    context.attachments.read = async () => {
      throw new Error('Attachment access revoked');
    };
    await expect(context.service.invoke(actor, 'open', body, 'reopen-old')).rejects.toThrow(
      'access revoked'
    );
  });

  test('a new create keeps its UUID across plugin remount and request replay', async () => {
    const first = await createdDeck();
    const remounted = makeService(first.store);
    const replay = await remounted.service.invoke(
      actor,
      'create',
      JSON.stringify({ title: '季度总结', theme: 'business' }),
      'create-1'
    );
    expect(replay).toMatchObject({
      documentId: first.documentId,
      version: 1,
      digest: first.digest
    });
  });

  test('open imports an authorized attachment once and replays without re-import', async () => {
    const context = makeService();
    await context.attachments.publish(actor, 'att-1', 'deck.pptx', deckBytes());
    const opened = (await context.service.invoke(
      actor,
      'open',
      JSON.stringify({ attachmentId: 'att-1' }),
      'open-1'
    )) as { documentId: string; version: number };
    expect(opened.version).toBe(1);
    const replay = (await context.service.invoke(
      actor,
      'open',
      JSON.stringify({ attachmentId: 'att-1' }),
      'open-1'
    )) as { version: number };
    expect(replay.version).toBe(1);
  });

  test('inspect and render cover the current revision', async () => {
    const context = await createdDeck();
    const inspect = (await context.service.invoke(
      actor,
      'inspect',
      JSON.stringify({ documentId: context.documentId }),
      ''
    )) as { metadata: { slides: Array<{ slideId: string }> } };
    expect(inspect.metadata.slides.length).toBeGreaterThan(0);
    const slideId = inspect.metadata.slides[0]!.slideId;
    // Legacy render contract: one slide per call, svg inline; an omitted
    // slideId defaults to the first slide.
    const render = (await context.service.invoke(
      actor,
      'render',
      JSON.stringify({ documentId: context.documentId }),
      ''
    )) as {
      metadata: { svg: string; slideId: string; f3: string };
      preview: {
        attachmentId: string;
        mediaType: string;
        sizeBytes: number;
        digest: string;
      };
    };
    expect(render.metadata.svg).toMatch(/<svg/);
    expect(render.metadata.slideId).toBe(slideId);
    expect(render.preview.mediaType).toBe('image/svg+xml');
    expect(isEntityId(render.preview.attachmentId)).toBe(true);
    expect(render.preview.sizeBytes).toBe(Buffer.byteLength(render.metadata.svg, 'utf8'));
    expect(context.attachments.published.get(render.preview.attachmentId)?.length).toBe(
      render.preview.sizeBytes
    );
    // The same holds with an explicit slideId (the PG integration path).
    const targeted = (await context.service.invoke(
      actor,
      'render',
      JSON.stringify({ documentId: context.documentId, slideId }),
      ''
    )) as { metadata: { svg: string; slideId: string } };
    expect(targeted.metadata.svg).toMatch(/<svg/);
    expect(targeted.metadata.slideId).toBe(slideId);
    // An unknown slide is target_missing, never an empty vector.
    await expect(
      context.service.invoke(
        actor,
        'render',
        JSON.stringify({ documentId: context.documentId, slideId: 'slide-nonexistent' }),
        ''
      )
    ).rejects.toMatchObject({ code: 'target_missing' });
  });

  test('transact applies a batch atomically and bumps version/digest', async () => {
    const context = await createdDeck();
    const slideId = await firstSlideId(context);
    const before = (await context.service.invoke(
      actor,
      'inspect',
      JSON.stringify({ documentId: context.documentId }),
      ''
    )) as { version: number };
    const result = (await context.service.invoke(
      actor,
      'transact',
      JSON.stringify({
        documentId: context.documentId,
        baseVersion: before.version,
        baseDigest: context.digest,
        commands: JSON.stringify([{ type: 'setNotes', slideId, text: '备注' }])
      }),
      'tx-1'
    )) as { version: number; digest: string };
    expect(result.version).toBe(before.version + 1);
    expect(result.digest).not.toBe(context.digest);
  });

  test('propose does not change the current version; confirm commits it; reject keeps it', async () => {
    const context = await createdDeck();
    const slideId = await firstSlideId(context);
    const proposed = (await context.service.invoke(
      actor,
      'propose',
      JSON.stringify({
        documentId: context.documentId,
        baseVersion: context.version,
        baseDigest: context.digest,
        commands: JSON.stringify([{ type: 'setNotes', slideId, text: '提案' }])
      }),
      'propose-1'
    )) as { proposalId: string; proposalDigest: string };
    expect(isEntityId(proposed.proposalId)).toBe(true);
    expect(
      (await context.service.invoke(
        actor,
        'inspect',
        JSON.stringify({ documentId: context.documentId }),
        ''
      )) as { version: number }
    ).toMatchObject({ version: context.version });
    const rejected = (await context.service.invoke(
      actor,
      'reject',
      JSON.stringify({
        documentId: context.documentId,
        baseVersion: context.version,
        baseDigest: context.digest,
        proposalId: proposed.proposalId
      }),
      'reject-1'
    )) as { status: string };
    expect(rejected.status).toBe('rejected');
    const proposed2 = (await context.service.invoke(
      actor,
      'propose',
      JSON.stringify({
        documentId: context.documentId,
        baseVersion: context.version,
        baseDigest: context.digest,
        commands: JSON.stringify([{ type: 'setNotes', slideId, text: '提案二' }])
      }),
      'propose-2'
    )) as { proposalId: string; proposalDigest: string };
    const confirmed = (await context.service.invoke(
      actor,
      'confirm',
      JSON.stringify({
        documentId: context.documentId,
        baseVersion: context.version,
        baseDigest: context.digest,
        proposalId: proposed2.proposalId,
        proposalDigest: proposed2.proposalDigest
      }),
      'confirm-2'
    )) as { version: number; status: string };
    expect(confirmed.version).toBe(context.version + 1);
    expect(confirmed.status).toBe('committed');
  });

  test('confirm with a wrong proposal digest is a conflict', async () => {
    const context = await createdDeck();
    const slideId = await firstSlideId(context);
    const proposed = (await context.service.invoke(
      actor,
      'propose',
      JSON.stringify({
        documentId: context.documentId,
        baseVersion: context.version,
        baseDigest: context.digest,
        commands: JSON.stringify([{ type: 'setNotes', slideId, text: 'x' }])
      }),
      'propose-3'
    )) as { proposalId: string };
    await expect(
      context.service.invoke(
        actor,
        'confirm',
        JSON.stringify({
          documentId: context.documentId,
          baseVersion: context.version,
          baseDigest: context.digest,
          proposalId: proposed.proposalId,
          proposalDigest: '0'.repeat(64)
        }),
        'confirm-3'
      )
    ).rejects.toMatchObject({ code: 'version_conflict' });
  });

  test('undo restores previous content as a new version without deleting history', async () => {
    const context = await createdDeck();
    const slideId = await firstSlideId(context);
    const saved = (await context.service.invoke(
      actor,
      'transact',
      JSON.stringify({
        documentId: context.documentId,
        baseVersion: context.version,
        baseDigest: context.digest,
        commands: JSON.stringify([{ type: 'setNotes', slideId, text: '撤销我' }])
      }),
      'tx-undo'
    )) as { version: number; digest: string };
    const undone = (await context.service.invoke(
      actor,
      'undo',
      JSON.stringify({
        documentId: context.documentId,
        targetVersion: context.version,
        baseVersion: saved.version,
        baseDigest: saved.digest
      }),
      'undo-1'
    )) as { version: number; restoredVersion: number };
    expect(undone.version).toBe(saved.version + 1);
    expect(undone.restoredVersion).toBe(context.version);
    const history = await (
      context.service as unknown as {
        options: {
          store: { readDocument(a: DocumentActor, d: string, v: number): Promise<unknown> };
        };
      }
    ).options.store.readDocument(actor, context.documentId, saved.version);
    expect(history).toBeTruthy(); // history survives undo
  });

  test('export binds the requested version and publishes a stable artifact id', async () => {
    const context = await createdDeck();
    const exported = (await context.service.invoke(
      actor,
      'export',
      JSON.stringify({ documentId: context.documentId, targetVersion: context.version }),
      'export-1'
    )) as { attachmentId: string; contentDigest: string };
    expect(isEntityId(exported.attachmentId)).toBe(true);
    expect(exported.contentDigest).toMatch(/^sha256:[0-9a-f]{64}$/);
    await expect(
      context.service.invoke(
        actor,
        'export',
        JSON.stringify({ documentId: context.documentId, targetVersion: 99 }),
        'export-2'
      )
    ).rejects.toMatchObject({ code: 'version_conflict' });
  });

  test('cross-subject access is document_not_found, and revocation is not needed for isolation', async () => {
    const context = await createdDeck();
    await expect(
      context.service.invoke(
        other,
        'inspect',
        JSON.stringify({ documentId: context.documentId }),
        ''
      )
    ).rejects.toMatchObject({ code: 'not_found' });
  });

  test('listproposals reflects the durable queue', async () => {
    const context = await createdDeck();
    const slideId = await firstSlideId(context);
    await context.service.invoke(
      actor,
      'propose',
      JSON.stringify({
        documentId: context.documentId,
        baseVersion: context.version,
        baseDigest: context.digest,
        commands: JSON.stringify([{ type: 'setNotes', slideId, text: '队列' }])
      }),
      'propose-list'
    );
    const listed = (await context.service.invoke(
      actor,
      'listproposals',
      JSON.stringify({ documentId: context.documentId }),
      ''
    )) as { proposals: Array<{ status: string }> };
    expect(listed.proposals.some((proposal) => proposal.status === 'pending')).toBe(true);
  });

  test('startgeneration/updateoutline/generatepage persist state in the document and survive a restart', async () => {
    const { service, store, documentId } = await createdDeck();
    const outline = {
      title: '分步生成',
      designMode: 'newTheme',
      theme: 'business',
      replaceExisting: true,
      pages: [
        { title: '第一页', purpose: '封面', layout: 'cover' },
        { title: '第二页', purpose: '要点', layout: 'bullets' }
      ]
    };
    const started = (await service.invoke(
      actor,
      'startgeneration',
      JSON.stringify({ documentId, outline }),
      'gen-1'
    )) as {
      metadata: { generation: { id: string; status: string } };
    };
    const generationId = started.metadata.generation.id;
    const updated = (await service.invoke(
      actor,
      'updateoutline',
      JSON.stringify({
        documentId,
        outline: { ...outline, pages: [...outline.pages, { title: '第三页', purpose: '结尾' }] }
      }),
      'gen-2'
    )) as { metadata: { generation: { pages: unknown[] } } };
    expect(updated.metadata.generation.pages.length).toBe(3);
    // Restart: a brand-new service over the same store recovers the generation.
    const revived = new OfficeService({
      store,
      attachments: memoryAttachments(),
      compute: (job, signal) => new ComputeHost().run(job, signal),
      installationAuthorizer: { authorize: async () => true }
    });
    liveServices.push(revived);
    const page1 = (await revived.invoke(
      actor,
      'generatepage',
      JSON.stringify({
        documentId,
        generationId,
        pageIndex: 1,
        plan: JSON.stringify({ slides: [{ bullets: ['内容'] }] })
      }),
      'page-1'
    )) as { metadata: { generation: { completedPages: number; status: string } } };
    expect(page1.metadata.generation.completedPages).toBe(1);
    expect(page1.metadata.generation.status).toBe('generating');
    void updated;
  });

  test('unknown operations and unknown fields are invalid', async () => {
    const context = await createdDeck();
    await expect(
      context.service.invoke(
        actor,
        'teleport',
        JSON.stringify({ documentId: context.documentId }),
        'k'
      )
    ).rejects.toMatchObject({ code: 'invalid_request' });
    await expect(
      context.service.invoke(
        actor,
        'inspect',
        JSON.stringify({ documentId: context.documentId, tenantId: 'other' }),
        ''
      )
    ).rejects.toMatchObject({ code: 'invalid_request' });
  });
});

async function firstSlideId(context: {
  service: OfficeService;
  documentId: string;
}): Promise<string> {
  const inspect = (await context.service.invoke(
    actor,
    'inspect',
    JSON.stringify({ documentId: context.documentId }),
    ''
  )) as {
    metadata: { slides: Array<{ slideId: string }> };
  };
  return inspect.metadata.slides[0]!.slideId;
}

function deckBytes(): Uint8Array {
  return createPresentation('导入测试', 'business');
}

async function inspectView(context: { service: OfficeService; documentId: string }): Promise<{
  version: number;
  digest: string;
  metadata: { slides: Array<{ slideId: string; notes?: string; elements: unknown[] }> };
}> {
  return (await context.service.invoke(
    actor,
    'inspect',
    JSON.stringify({ documentId: context.documentId }),
    ''
  )) as {
    version: number;
    digest: string;
    metadata: { slides: Array<{ slideId: string; notes?: string; elements: unknown[] }> };
  };
}

function tinyPng(width = 8, height = 8, corruptCrc = false): Buffer {
  const png = new PNG({ width, height });
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const idx = (png.width * y + x) << 2;
      png.data[idx] = 30;
      png.data[idx + 1] = 144;
      png.data[idx + 2] = 255;
      png.data[idx + 3] = 255;
    }
  const buffer = PNG.sync.write(png);
  if (corruptCrc) {
    for (let i = 8; i < buffer.length - 4; i++) {
      if (buffer.toString('latin1', i, i + 4) === 'IDAT') {
        buffer[i + 4] = (buffer[i + 4] ?? 0) ^ 0xff;
        break;
      }
    }
  }
  return buffer;
}

describe('installation authorization and actor boundaries', () => {
  test('a denied installation/operation pair refuses before any document access', async () => {
    const store = new InMemoryDocumentStore();
    const computeHost = new ComputeHost();
    const service = new OfficeService({
      store,
      attachments: memoryAttachments(),
      compute: (job, signal) => computeHost.run(job, signal),
      installationAuthorizer: {
        authorize: async ({ installationId, operation }) =>
          installationId === 'allowed' && ['create', 'inspect'].includes(operation)
      }
    });
    liveServices.push(service);
    const created = (await service.invokeWithContext(
      humanContext({ installationId: 'allowed', callId: 'c1' }),
      'create',
      JSON.stringify({ title: '受限' }),
      'auth-create'
    )) as { documentId: string };
    // Same installation, denied operation: refusal, not silence.
    await expect(
      service.invokeWithContext(
        humanContext({ installationId: 'allowed', callId: 'c2' }),
        'transact',
        JSON.stringify({ documentId: created.documentId, commands: '[]' }),
        'auth-tx'
      )
    ).rejects.toMatchObject({ code: 'permission_denied' });
    // Unknown installation: refused before touching the store.
    await expect(
      service.invokeWithContext(
        humanContext({ installationId: 'unknown', callId: 'c3' }),
        'inspect',
        JSON.stringify({ documentId: created.documentId }),
        ''
      )
    ).rejects.toMatchObject({ code: 'permission_denied' });
  });

  test('a missing authorization port is a constructor refusal', () => {
    expect(
      () =>
        new OfficeService({
          store: new InMemoryDocumentStore(),
          attachments: memoryAttachments(),
          compute: (() => null) as never,
          installationAuthorizer: undefined as never
        })
    ).toThrow(/installation authorizer/);
  });
});

describe('Word operations over the Document authority', () => {
  test('requires the exact saved Word baseline for text and format changes and replays a lost receipt', async () => {
    const { service, store } = makeService();
    const created = (await service.invoke(
      actor,
      'create',
      JSON.stringify({
        format: 'docx',
        title: 'Concurrent Word',
        theme: 'blank'
      }),
      'cas-word-create'
    )) as {
      documentId: string;
      version: number;
      digest: string;
      metadata: { blocks: Array<{ blockId: string }> };
    };
    const blockId = created.metadata.blocks[0]!.blockId;
    const input = {
      documentId: created.documentId,
      baseVersion: created.version,
      baseDigest: created.digest,
      commands: [{ type: 'setTextBody', blockId, text: 'Human latest' }]
    };
    const saved = await service.invoke(actor, 'transact', JSON.stringify(input), 'human-cas');
    expect(await service.invoke(actor, 'transact', JSON.stringify(input), 'human-cas')).toEqual(
      saved
    );
    for (const commands of [
      [{ type: 'setTextBody', blockId, text: 'Old Agent write' }],
      [{ type: 'setRunStyle', blockId, bold: true }]
    ]) {
      await expect(
        service.invoke(
          actor,
          'transact',
          JSON.stringify({ ...input, commands }),
          `stale-${commands[0]!.type}`
        )
      ).rejects.toMatchObject({ code: 'version_conflict' });
    }
    await expect(
      service.invoke(
        actor,
        'transact',
        JSON.stringify({ documentId: created.documentId, commands: input.commands }),
        'missing-word-base'
      )
    ).rejects.toMatchObject({ code: 'version_conflict' });
    expect((await store.readDocument(actor, created.documentId, 0)).version).toBe(2);
  });

  test('recovers the report argument failures and saves complete sections with revision receipts', async () => {
    const { service, store, attachments } = makeService();
    await expect(
      service.invoke(
        actor,
        'create',
        JSON.stringify({
          title: 'Memory report',
          format: 'docx',
          plan: {
            kind: 'docx',
            title: 'Memory report',
            blocks: [{ type: 'table', rows: 5, columns: 3 }]
          }
        }),
        'invalid-table'
      )
    ).rejects.toThrow('string cells');
    const created = (await service.invoke(
      actor,
      'create',
      JSON.stringify({
        title: 'Memory report',
        format: 'docx'
      }),
      'report-title'
    )) as { documentId: string; version: number; digest: string };
    const plan = {
      kind: 'docx',
      title: 'Memory report',
      replaceExisting: true,
      blocks: [
        { type: 'paragraph', style: 'Heading1', text: '1. Concepts' },
        {
          type: 'table',
          rows: [
            ['Type', 'Purpose'],
            ['Episodic', 'Evidence']
          ]
        }
      ]
    };
    const baseline = {
      documentId: created.documentId,
      baseVersion: created.version,
      baseDigest: created.digest
    };
    await expect(
      service.invoke(
        actor,
        'compose',
        JSON.stringify({ ...baseline, replaceExisting: true, plan }),
        'invalid-compose'
      )
    ).rejects.toThrow('accept only');
    const saved = (await service.invoke(
      actor,
      'compose',
      JSON.stringify({ ...baseline, plan }),
      'first-section'
    )) as typeof created;
    const resumed = makeService(store).service;
    const input = {
      documentId: created.documentId,
      baseVersion: saved.version,
      baseDigest: saved.digest,
      commands: [
        { type: 'insertParagraph', style: 'Heading1', text: '2. Evaluation' },
        { type: 'insertParagraph', text: 'Verify source attribution, updates and deletion.' }
      ]
    };
    const final = (await resumed.invoke(
      actor,
      'transact',
      JSON.stringify(input),
      'second-section'
    )) as typeof created;
    expect(
      await resumed.invoke(actor, 'transact', JSON.stringify(input), 'second-section')
    ).toMatchObject({ version: final.version });
    const inspected = (await resumed.invoke(
      actor,
      'inspect',
      JSON.stringify({ documentId: created.documentId }),
      ''
    )) as { metadata: { blocks: Array<{ text?: string }> } };
    const text = inspected.metadata.blocks.map((b) => b.text).filter(Boolean);
    expect(text).toEqual([
      'Memory report',
      '1. Concepts',
      'Type',
      'Purpose',
      'Episodic',
      'Evidence',
      '2. Evaluation',
      'Verify source attribution, updates and deletion.'
    ]);
    expect(final.version).toBe(3);
    const exported = (await service.invoke(
      actor,
      'export',
      JSON.stringify({ documentId: created.documentId }),
      'report-export'
    )) as { attachmentId: string };
    expect(attachments.published.get(exported.attachmentId)?.length).toBeGreaterThan(1000);
  });

  test('creates, edits, searches, composes, renders and exports a Word document', async () => {
    const { service, attachments } = makeService();
    const created = (await service.invoke(
      actor,
      'create',
      JSON.stringify({ format: 'docx', title: 'Quarterly Word', theme: 'blank' }),
      'word-create'
    )) as {
      documentId: string;
      version: number;
      digest: string;
      metadata: { blocks: Array<{ blockId: string; text: string }> };
    };
    expect(created.metadata.blocks[0]?.text).toBe('Quarterly Word');
    const id = created.metadata.blocks[0]!.blockId;
    const saved = (await service.invoke(
      actor,
      'transact',
      JSON.stringify({
        documentId: created.documentId,
        commands: [{ type: 'setTextBody', blockId: id, text: 'Edited Word' }],
        baseVersion: created.version,
        baseDigest: created.digest
      }),
      'word-edit'
    )) as { version: number; digest: string; metadata: { blocks: Array<{ text: string }> } };
    expect(saved.version).toBe(2);
    expect(saved.metadata.blocks[0]?.text).toBe('Edited Word');
    const searched = (await service.invoke(
      actor,
      'inspect',
      JSON.stringify({
        documentId: created.documentId,
        textSearch: 'Edited',
        target: { blockId: id }
      }),
      ''
    )) as { metadata: { textSearch: { matchCount: number } } };
    expect(searched.metadata.textSearch.matchCount).toBe(1);
    const composed = (await service.invoke(
      actor,
      'compose',
      JSON.stringify({
        documentId: created.documentId,
        plan: {
          kind: 'docx',
          title: 'Final',
          replaceExisting: true,
          blocks: [{ type: 'paragraph', text: 'Approved text' }]
        },
        baseVersion: saved.version,
        baseDigest: saved.digest
      }),
      'word-compose'
    )) as { metadata: { blocks: Array<{ text: string }> } };
    expect(composed.metadata.blocks.some((block) => block.text === 'Approved text')).toBe(true);
    const rendered = (await service.invoke(
      actor,
      'render',
      JSON.stringify({ documentId: created.documentId }),
      ''
    )) as { metadata: { kind: string }; preview?: unknown };
    expect(rendered.metadata.kind).toBe('docx');
    expect(rendered.preview).toBeUndefined();
    const exported = (await service.invoke(
      actor,
      'export',
      JSON.stringify({ documentId: created.documentId }),
      'word-export'
    )) as { attachmentId: string; mediaType: string };
    expect(exported.mediaType).toContain('wordprocessingml.document');
    expect(attachments.published.get(exported.attachmentId)).toBeDefined();
  });

  test('imports a Word attachment and enforces paragraph-scoped proposals', async () => {
    const { service, attachments } = makeService();
    const original = new DocxFormatEngine().create('Imported Word', 'blank').document;
    await attachments.publish(actor, 'word-source', 'original.docx', original);
    const opened = (await service.invoke(
      actor,
      'open',
      JSON.stringify({ attachmentId: 'word-source' }),
      'word-open'
    )) as {
      documentId: string;
      version: number;
      digest: string;
      metadata: { blocks: Array<{ blockId: string }> };
    };
    const blockId = opened.metadata.blocks[0]!.blockId;
    const scope: ReviewScope = {
      documentId: opened.documentId,
      version: opened.version,
      digest: opened.digest,
      format: 'docx',
      blockId
    };
    const context = humanContext({ reviews: [scope] });
    await expect(
      service.invokeWithContext(
        context,
        'propose',
        JSON.stringify({
          documentId: opened.documentId,
          baseVersion: opened.version,
          baseDigest: opened.digest,
          commands: [{ type: 'setPageLayout', pageLayout: { pageSize: 'Letter' } }]
        }),
        'word-scope-denied'
      )
    ).rejects.toMatchObject({ code: 'review_scope_denied' });
    const proposed = (await service.invokeWithContext(
      context,
      'propose',
      JSON.stringify({
        documentId: opened.documentId,
        baseVersion: opened.version,
        baseDigest: opened.digest,
        commands: [{ type: 'setTextBody', blockId, text: 'Reviewed Word' }]
      }),
      'word-scope-propose'
    )) as { proposalId: string; reviewScopes: ReviewScope[] };
    expect(proposed.reviewScopes).toMatchObject([{ blockId }]);
    const confirmed = (await service.invoke(
      actor,
      'confirm',
      JSON.stringify({ documentId: opened.documentId, proposalId: proposed.proposalId }),
      'word-confirm'
    )) as { version: number; metadata: { blocks: Array<{ text: string }> } };
    expect(confirmed.version).toBe(2);
    expect(confirmed.metadata.blocks[0]?.text).toBe('Reviewed Word');
  });

  test('keeps remaining Word commands in a partial-confirm continuation', async () => {
    const { service } = makeService();
    const created = (await service.invoke(
      actor,
      'create',
      JSON.stringify({ format: 'docx', title: 'Partial Word', theme: 'blank' }),
      'word-partial-create'
    )) as {
      documentId: string;
      version: number;
      digest: string;
      metadata: { blocks: Array<{ blockId: string }> };
    };
    const blockId = created.metadata.blocks[0]!.blockId;
    const proposal = (await service.invoke(
      actor,
      'propose',
      JSON.stringify({
        documentId: created.documentId,
        baseVersion: created.version,
        baseDigest: created.digest,
        commands: [
          { type: 'setTextBody', blockId, text: 'First accepted' },
          { type: 'setParagraphStyle', blockId, align: 'center' }
        ]
      }),
      'word-partial-propose'
    )) as { proposalId: string; proposalDigest: string };
    const partial = (await service.invoke(
      actor,
      'confirm',
      JSON.stringify({
        documentId: created.documentId,
        proposalId: proposal.proposalId,
        proposalDigest: proposal.proposalDigest,
        baseVersion: created.version,
        baseDigest: created.digest,
        acceptedCommandIndexes: [0]
      }),
      'word-partial-accept'
    )) as {
      version: number;
      continuationProposalId: string;
      metadata: { blocks: Array<{ text: string; format: { align?: string } }> };
    };
    expect(partial.version).toBe(2);
    expect(partial.metadata.blocks[0]?.text).toBe('First accepted');
    expect(partial.metadata.blocks[0]?.format.align).not.toBe('center');
    const completed = (await service.invoke(
      actor,
      'confirm',
      JSON.stringify({
        documentId: created.documentId,
        proposalId: partial.continuationProposalId
      }),
      'word-partial-finish'
    )) as {
      version: number;
      metadata: { blocks: Array<{ text: string; format: { align?: string } }> };
    };
    expect(completed.version).toBe(3);
    expect(completed.metadata.blocks[0]).toMatchObject({
      text: 'First accepted',
      format: { align: 'center' }
    });
  });
});

describe('sealed human review scopes', () => {
  test('validates compressed imported PPTX selections in the bounded worker before saving', async () => {
    const context = makeService();
    const archive = parseZip(createPresentation('压缩附件'));
    archive.entries = archive.entries.map((entry) => {
      const compressed = deflateRawSync(entry.compressedData);
      const header = entry.localRecord.slice(0, 30 + entry.nameBytes.length);
      const view = new DataView(header.buffer, header.byteOffset, header.byteLength);
      view.setUint16(8, 8, true);
      view.setUint32(18, compressed.length, true);
      const localRecord = new Uint8Array(header.length + compressed.length);
      localRecord.set(header);
      localRecord.set(compressed, header.length);
      return {
        ...entry,
        compressionMethod: 8,
        compressedSize: compressed.length,
        compressedData: compressed,
        localRecord
      };
    });
    const attachmentId = newEntityId();
    await context.attachments.publish(actor, attachmentId, '压缩附件.pptx', writeZip(archive));
    const imported = (await context.service.invoke(
      actor,
      'open',
      JSON.stringify({ attachmentId }),
      'import-compressed'
    )) as {
      documentId: string;
      version: number;
      digest: string;
      metadata: { slides: { slideId: string }[] };
    };
    const slideId = imported.metadata.slides[0]!.slideId;
    const saved = (await scopedCall(
      context.service,
      [
        {
          documentId: imported.documentId,
          version: imported.version,
          digest: imported.digest,
          format: 'pptx',
          slideId
        }
      ],
      'transact',
      {
        documentId: imported.documentId,
        baseVersion: imported.version,
        baseDigest: imported.digest,
        commands: [{ type: 'setNotes', slideId, text: '范围内已保存' }]
      },
      'compressed-scope'
    )) as { version: number };
    expect(saved.version).toBe(imported.version + 1);
  });

  async function deckWithTwoSlides(): Promise<{
    service: OfficeService;
    documentId: string;
    version: number;
    digest: string;
    slideIds: string[];
  }> {
    const context = await createdDeck();
    const first = await firstSlideId(context);
    const view = await inspectView(context);
    const slideIds = view.metadata.slides.map((slide) => slide.slideId);
    void first;
    return { ...context, version: view.version, digest: view.digest, slideIds };
  }

  function scopedCall(
    service: OfficeService,
    reviews: ReviewScope[],
    operation: string,
    body: unknown,
    key: string
  ): Promise<unknown> {
    return service.invokeWithReviews(
      humanContext({ callId: `scoped-${key}` }),
      reviews,
      operation,
      JSON.stringify(body),
      key
    );
  }

  test('a scope for another document never authorizes anything', async () => {
    const context = await deckWithTwoSlides();
    const scope: ReviewScope = {
      documentId: 'office-elsewhere',
      version: 1,
      digest: 'a'.repeat(64),
      format: 'pptx'
    };
    await expect(
      scopedCall(context.service, [scope], 'inspect', { documentId: context.documentId }, '')
    ).rejects.toMatchObject({ code: 'review_scope_denied' });
  });

  test('a stale scope (older version) is rejected for inspect and render', async () => {
    const context = await deckWithTwoSlides();
    const stale: ReviewScope = {
      documentId: context.documentId,
      version: 99,
      digest: context.digest,
      format: 'pptx'
    };
    await expect(
      scopedCall(context.service, [stale], 'inspect', { documentId: context.documentId }, '')
    ).rejects.toMatchObject({ code: 'review_scope_denied' });
    await expect(
      scopedCall(
        context.service,
        [stale],
        'render',
        { documentId: context.documentId, slideId: context.slideIds[0] },
        ''
      )
    ).rejects.toMatchObject({ code: 'review_scope_denied' });
  });

  test('a scoped transact outside the selected slide is denied; inside it commits', async () => {
    const context = await deckWithTwoSlides();
    const scope: ReviewScope = {
      documentId: context.documentId,
      version: context.version,
      digest: context.digest,
      format: 'pptx',
      slideId: context.slideIds[0]!
    };
    // Outside the sealed slide: denied before any mutation.
    await expect(
      scopedCall(
        context.service,
        [scope],
        'transact',
        {
          documentId: context.documentId,
          baseVersion: context.version,
          baseDigest: context.digest,
          commands: [{ type: 'setNotes', slideId: context.slideIds[1], text: '越权' }]
        },
        'scope-out'
      )
    ).rejects.toMatchObject({ code: 'review_scope_denied' });
    // Inside the sealed slide: commits as a new version.
    const saved = (await scopedCall(
      context.service,
      [scope],
      'transact',
      {
        documentId: context.documentId,
        baseVersion: context.version,
        baseDigest: context.digest,
        commands: [{ type: 'setNotes', slideId: context.slideIds[0], text: '范围内' }]
      },
      'scope-in'
    )) as { version: number };
    expect(saved.version).toBe(context.version + 1);
  });

  test('scoped propose seals covered reviewScopes; scoped listing filters; scoped confirm is denied', async () => {
    const context = await deckWithTwoSlides();
    const scope: ReviewScope = {
      documentId: context.documentId,
      version: context.version,
      digest: context.digest,
      format: 'pptx',
      slideId: context.slideIds[0]!
    };
    const proposed = (await scopedCall(
      context.service,
      [scope],
      'propose',
      {
        documentId: context.documentId,
        baseVersion: context.version,
        baseDigest: context.digest,
        commands: [{ type: 'setNotes', slideId: context.slideIds[0], text: '提案备注' }]
      },
      'scope-propose'
    )) as { proposalId: string; reviewScopes: ReviewScope[]; candidate: { reviewScopes: unknown } };
    expect(proposed.reviewScopes).toHaveLength(1);
    expect(proposed.reviewScopes[0]).toMatchObject({ slideId: context.slideIds[0] });
    expect(proposed.candidate.reviewScopes).toEqual(proposed.reviewScopes);
    // The sealed selection rides on the stored proposal: a scoped human sees it.
    const scopedList = (await scopedCall(
      context.service,
      [scope],
      'listproposals',
      { documentId: context.documentId },
      ''
    )) as {
      proposals: Array<{ proposalId: string; reviewScopes?: ReviewScope[]; candidate?: unknown }>;
    };
    const entry = scopedList.proposals.find((item) => item.proposalId === proposed.proposalId);
    expect(entry).toBeTruthy();
    expect(entry!.reviewScopes).toEqual(proposed.reviewScopes);
    expect(entry!.candidate).toBeUndefined(); // scoped listing hides full candidates
    // confirm/reject/create/export are human operations outside any scope.
    await expect(
      scopedCall(
        context.service,
        [scope],
        'confirm',
        { documentId: context.documentId, proposalId: proposed.proposalId },
        'scope-confirm'
      )
    ).rejects.toMatchObject({ code: 'review_scope_denied' });
    await expect(
      scopedCall(
        context.service,
        [scope],
        'export',
        { documentId: context.documentId },
        'scope-export'
      )
    ).rejects.toMatchObject({ code: 'review_scope_denied' });
  });

  test('review scope validation: duplicates, invalid shapes and >16 scopes are refused', async () => {
    const context = await deckWithTwoSlides();
    const scope: ReviewScope = {
      documentId: context.documentId,
      version: context.version,
      digest: context.digest,
      format: 'pptx'
    };
    await expect(
      scopedCall(context.service, [scope, scope], 'inspect', { documentId: context.documentId }, '')
    ).rejects.toMatchObject({ code: 'invalid_request' });
    await expect(
      scopedCall(
        context.service,
        [{ ...scope, digest: 'not-hex' }],
        'inspect',
        { documentId: context.documentId },
        ''
      )
    ).rejects.toMatchObject({ code: 'invalid_request' });
    await expect(
      scopedCall(
        context.service,
        Array.from({ length: 17 }, () => ({ ...scope })),
        'inspect',
        { documentId: context.documentId },
        ''
      )
    ).rejects.toMatchObject({ code: 'invalid_request' });
  });
});

describe('propose/confirm approval semantics on real bytes', () => {
  test('confirm commits the candidate content: notes change in the real package', async () => {
    const context = await createdDeck();
    const slideId = await firstSlideId(context);
    const proposed = (await context.service.invoke(
      actor,
      'propose',
      JSON.stringify({
        documentId: context.documentId,
        baseVersion: context.version,
        baseDigest: context.digest,
        commands: [{ type: 'setNotes', slideId, text: '人类批准的备注' }]
      }),
      'approve-propose'
    )) as { proposalId: string; proposalDigest: string; status: string };
    expect(proposed.status).toBe('pending');
    // Current document does not yet carry the note.
    const before = await inspectView(context);
    expect(before.metadata.slides[0]!.notes ?? '').not.toContain('人类批准的备注');
    const confirmed = (await context.service.invoke(
      actor,
      'confirm',
      JSON.stringify({
        documentId: context.documentId,
        proposalId: proposed.proposalId,
        proposalDigest: proposed.proposalDigest
      }),
      'approve-confirm'
    )) as { version: number; status: string };
    expect(confirmed.status).toBe('committed');
    expect(confirmed.version).toBe(context.version + 1);
    // The actual bytes changed: inspect reads the committed package.
    const after = await inspectView(context);
    expect(after.version).toBe(confirmed.version);
    expect(after.metadata.slides[0]!.notes ?? '').toContain('人类批准的备注');
    // Re-confirm is a conflict (already terminal).
    await expect(
      context.service.invoke(
        actor,
        'confirm',
        JSON.stringify({
          documentId: context.documentId,
          proposalId: proposed.proposalId,
          proposalDigest: proposed.proposalDigest
        }),
        'approve-reconfirm'
      )
    ).rejects.toMatchObject({ code: 'version_conflict' });
  });

  test('model invocations cannot self-approve; they may propose', async () => {
    const context = await createdDeck();
    const slideId = await firstSlideId(context);
    const model = humanContext({ source: 'model', callId: 'model-1' });
    const proposed = (await context.service.invokeWithContext(
      model,
      'propose',
      JSON.stringify({
        documentId: context.documentId,
        baseVersion: context.version,
        baseDigest: context.digest,
        commands: [{ type: 'setNotes', slideId, text: '模型提案' }]
      }),
      'model-propose'
    )) as { proposalId: string };
    await expect(
      context.service.invokeWithContext(
        humanContext({ source: 'model', callId: 'model-2' }),
        'confirm',
        JSON.stringify({ documentId: context.documentId, proposalId: proposed.proposalId }),
        'model-confirm'
      )
    ).rejects.toMatchObject({ code: 'invalid_request' });
  });

  test('partial confirm applies only the selected commands and keeps a continuation', async () => {
    const context = await createdDeck();
    const slideId = await firstSlideId(context);
    const proposed = (await context.service.invoke(
      actor,
      'propose',
      JSON.stringify({
        documentId: context.documentId,
        baseVersion: context.version,
        baseDigest: context.digest,
        commands: [
          { type: 'setNotes', slideId, text: '第一条' },
          { type: 'setNotes', slideId, text: '第二条' }
        ]
      }),
      'partial-propose'
    )) as { proposalId: string; proposalDigest: string };
    const partial = (await context.service.invoke(
      actor,
      'confirm',
      JSON.stringify({
        documentId: context.documentId,
        baseVersion: context.version,
        baseDigest: context.digest,
        proposalId: proposed.proposalId,
        proposalDigest: proposed.proposalDigest,
        acceptedCommandIndexes: [1]
      }),
      'partial-confirm'
    )) as { status: string; continuationProposalId: string; version: number };
    expect(partial.status).toBe('partially_committed');
    expect(partial.version).toBe(context.version + 1);
    expect(isEntityId(partial.continuationProposalId)).toBe(true);
    const after = await inspectView(context);
    expect(after.metadata.slides[0]!.notes ?? '').toContain('第二条');
    expect(after.metadata.slides[0]!.notes ?? '').not.toContain('第一条');
    const listed = (await context.service.invoke(
      actor,
      'listproposals',
      JSON.stringify({ documentId: context.documentId }),
      ''
    )) as { proposals: Array<{ proposalId: string; status: string }> };
    expect(
      listed.proposals.find((item) => item.proposalId === partial.continuationProposalId)
    ).toMatchObject({ status: 'pending' });
  });

  test('confirm after the document moved on merges the candidate into the current revision', async () => {
    const context = await createdDeck();
    const slideId = await firstSlideId(context);
    const proposed = (await context.service.invoke(
      actor,
      'propose',
      JSON.stringify({
        documentId: context.documentId,
        baseVersion: context.version,
        baseDigest: context.digest,
        commands: [{ type: 'setNotes', slideId, text: '合并提案' }]
      }),
      'merge-propose'
    )) as { proposalId: string; proposalDigest: string };
    // A direct transact moves the document forward after the propose.
    const moved = (await context.service.invoke(
      actor,
      'transact',
      JSON.stringify({
        documentId: context.documentId,
        baseVersion: context.version,
        baseDigest: context.digest,
        commands: [{ type: 'insertSlide', clientRef: 'later', title: '后到的页' }]
      }),
      'merge-transact'
    )) as { version: number };
    expect(moved.version).toBe(context.version + 1);
    const confirmed = (await context.service.invoke(
      actor,
      'confirm',
      JSON.stringify({
        documentId: context.documentId,
        proposalId: proposed.proposalId,
        proposalDigest: proposed.proposalDigest
      }),
      'merge-confirm'
    )) as { version: number; status: string };
    expect(confirmed.status).toBe('committed');
    const view = await inspectView(context);
    // Both effects present: the later slide AND the proposal's note.
    expect(view.metadata.slides.length).toBe(2);
    expect(view.metadata.slides[0]!.notes ?? '').toContain('合并提案');
  });
});

describe('CAS version conflicts and idempotent receipt replay', () => {
  test.each(['docx', 'xlsx', 'pptx'] as const)(
    '%s refuses missing and stale save baselines without losing the newer human revision',
    async (format) => {
      const { service } = makeService();
      const created = (await service.invoke(
        actor,
        'create',
        JSON.stringify({ format, title: '版本保护' }),
        `cas-create-${format}`
      )) as { documentId: string; version: number; digest: string };
      const commands =
        format === 'docx'
          ? [{ type: 'insertParagraph', text: '已保存的人工作业' }]
          : format === 'xlsx'
            ? [{ type: 'setTableCell', sheetId: 's1', cell: 'B2', value: '已保存的人工作业' }]
            : [{ type: 'insertSlide', clientRef: 'human-page', title: '已保存的人工作业' }];
      for (const operation of ['transact', 'propose', 'undo']) {
        await expect(
          service.invoke(
            actor,
            operation,
            JSON.stringify({
              documentId: created.documentId,
              ...(operation === 'undo' ? {} : { commands })
            }),
            `missing-${operation}`
          )
        ).rejects.toMatchObject({ code: 'version_conflict' });
      }
      const body = JSON.stringify({
        documentId: created.documentId,
        baseVersion: created.version,
        baseDigest: created.digest,
        commands
      });
      const saved = await service.invoke(actor, 'transact', body, 'human-save');
      expect(saved).toMatchObject({ version: 2 });
      // A lost response must replay its committed receipt, even with an old baseline.
      expect(await service.invoke(actor, 'transact', body, 'human-save')).toEqual(saved);
      await expect(
        service.invoke(actor, 'transact', body, 'stale-agent-save')
      ).rejects.toMatchObject({ code: 'version_conflict' });
      await expect(
        service.invoke(
          actor,
          'undo',
          JSON.stringify({
            documentId: created.documentId,
            baseVersion: created.version,
            baseDigest: created.digest
          }),
          'stale-undo'
        )
      ).rejects.toMatchObject({ code: 'version_conflict' });
      const reopened = await service.invoke(
        actor,
        'inspect',
        JSON.stringify({
          documentId: created.documentId
        }),
        ''
      );
      expect(reopened).toMatchObject({ version: 2, digest: (saved as { digest: string }).digest });
    }
  );

  test('a theme transact with a stale base is a version_conflict and never commits', async () => {
    const context = await createdDeck();
    await expect(
      context.service.invoke(
        actor,
        'transact',
        JSON.stringify({
          documentId: context.documentId,
          baseVersion: 99,
          baseDigest: 'b'.repeat(64),
          commands: [{ type: 'applyTheme', theme: 'business' }]
        }),
        'cas-theme'
      )
    ).rejects.toMatchObject({ code: 'version_conflict' });
    const view = await inspectView(context);
    expect(view.version).toBe(context.version); // untouched
  });

  test('render preview with a stale base is a version_conflict', async () => {
    const context = await createdDeck();
    const slideId = await firstSlideId(context);
    await expect(
      context.service.invoke(
        actor,
        'render',
        JSON.stringify({
          documentId: context.documentId,
          slideId,
          baseVersion: 99,
          baseDigest: 'b'.repeat(64),
          theme: 'business'
        }),
        ''
      )
    ).rejects.toMatchObject({ code: 'version_conflict' });
  });

  test('transact replay with the same key and body replays the receipt without re-applying', async () => {
    const context = await createdDeck();
    const slideId = await firstSlideId(context);
    const body = JSON.stringify({
      documentId: context.documentId,
      baseVersion: context.version,
      baseDigest: context.digest,
      commands: [{ type: 'setNotes', slideId, text: '只改一次' }]
    });
    const first = (await context.service.invoke(actor, 'transact', body, 'replay-1')) as {
      version: number;
      digest: string;
    };
    const replay = (await context.service.invoke(actor, 'transact', body, 'replay-1')) as {
      version: number;
      digest: string;
    };
    expect(replay.version).toBe(first.version);
    expect(replay.digest).toBe(first.digest);
    // Same key, different input: explicit conflict, still no third mutation.
    await expect(
      context.service.invoke(
        actor,
        'transact',
        JSON.stringify({
          documentId: context.documentId,
          baseVersion: context.version,
          baseDigest: context.digest,
          commands: [{ type: 'setNotes', slideId, text: '别的输入' }]
        }),
        'replay-1'
      )
    ).rejects.toMatchObject({ code: 'idempotency_conflict' });
    const view = await inspectView(context);
    expect(view.version).toBe(first.version);
  });

  test('create replay maps the domain idempotency error to the tool contract', async () => {
    const context = await createdDeck();
    await expect(
      context.service.invoke(
        actor,
        'create',
        JSON.stringify({ title: '不同内容', theme: 'business' }),
        'create-1'
      )
    ).rejects.toMatchObject({ code: 'idempotency_conflict' });
  });
});

describe('input budgets and authorized image assets', () => {
  test('opening an attachment above 20 MiB is refused', async () => {
    const context = makeService();
    const huge = new Uint8Array(20 * 1024 * 1024 + 1);
    await context.attachments.publish(actor, 'att-huge', 'huge.pptx', huge);
    await expect(
      context.service.invoke(
        actor,
        'open',
        JSON.stringify({ attachmentId: 'att-huge' }),
        'open-huge'
      )
    ).rejects.toMatchObject({ code: 'invalid_request' });
  });

  test('a control body above 1 MiB is refused', async () => {
    const context = await createdDeck();
    await expect(
      context.service.invoke(
        actor,
        'inspect',
        JSON.stringify({ documentId: context.documentId, textSearch: 'x'.repeat(1_100_000) }),
        ''
      )
    ).rejects.toMatchObject({ code: 'invalid_request' });
  });

  test('insertImage resolves an authorized attachment; a corrupt PNG is rejected by full decode', async () => {
    const context = await createdDeck();
    const slideId = await firstSlideId(context);
    await context.attachments.publish(actor, 'img-good', 'ok.png', tinyPng());
    await context.attachments.publish(actor, 'img-bad', 'bad.png', tinyPng(16, 16, true));
    const saved = (await context.service.invoke(
      actor,
      'transact',
      JSON.stringify({
        documentId: context.documentId,
        baseVersion: context.version,
        baseDigest: context.digest,
        commands: [{ type: 'insertImage', slideId, clientRef: 'hero', assetId: 'img-good' }]
      }),
      'img-good'
    )) as { version: number; digest: string };
    expect(saved.version).toBe(context.version + 1);
    // Corrupt IDAT CRC: the worker's full decode rejects before any commit.
    await expect(
      context.service.invoke(
        actor,
        'transact',
        JSON.stringify({
          documentId: context.documentId,
          baseVersion: saved.version,
          baseDigest: saved.digest,
          commands: [{ type: 'insertImage', slideId, clientRef: 'hero2', assetId: 'img-bad' }]
        }),
        'img-bad'
      )
    ).rejects.toThrow();
    // An asset the actor never published is not authorized.
    await expect(
      context.service.invoke(
        actor,
        'transact',
        JSON.stringify({
          documentId: context.documentId,
          baseVersion: saved.version,
          baseDigest: saved.digest,
          commands: [{ type: 'insertImage', slideId, clientRef: 'hero3', assetId: 'img-missing' }]
        }),
        'img-missing'
      )
    ).rejects.toThrow(/not found/);
  });
});

describe('generation state machine', () => {
  async function startedGeneration(): Promise<{
    service: OfficeService;
    store: InMemoryDocumentStore;
    documentId: string;
    generationId: string;
  }> {
    const context = await createdDeck();
    const started = (await context.service.invoke(
      actor,
      'startgeneration',
      JSON.stringify({
        documentId: context.documentId,
        outline: {
          title: '生成流程',
          designMode: 'newTheme',
          theme: 'business',
          pages: [
            { title: '第一页', purpose: '封面', layout: 'cover' },
            { title: '第二页', purpose: '要点', layout: 'bullets' },
            { title: '第三页', purpose: '结尾', layout: 'bullets' }
          ]
        }
      }),
      'gen-start'
    )) as { metadata: { generation: { id: string } } };
    return {
      ...context,
      generationId: started.metadata.generation.id
    };
  }

  test('pages generate in outline order; skipping ahead is refused', async () => {
    const context = await startedGeneration();
    await expect(
      context.service.invoke(
        actor,
        'generatepage',
        JSON.stringify({
          documentId: context.documentId,
          generationId: context.generationId,
          pageIndex: 3,
          plan: { slides: [{ bullets: ['跳页'] }] }
        }),
        'gen-skip'
      )
    ).rejects.toMatchObject({ code: 'invalid_request' });
    const page1 = (await context.service.invoke(
      actor,
      'generatepage',
      JSON.stringify({
        documentId: context.documentId,
        generationId: context.generationId,
        pageIndex: 1,
        plan: { slides: [{ bullets: ['封面内容'] }] }
      }),
      'gen-p1'
    )) as { metadata: { generation: { completedPages: number; status: string } } };
    expect(page1.metadata.generation.completedPages).toBe(1);
    expect(page1.metadata.generation.status).toBe('generating');
  });

  test('a mismatched generationId is refused; completed outline pages are immutable', async () => {
    const context = await startedGeneration();
    await expect(
      context.service.invoke(
        actor,
        'generatepage',
        JSON.stringify({
          documentId: context.documentId,
          generationId: 'generation-other',
          pageIndex: 1,
          plan: { slides: [{ bullets: ['x'] }] }
        }),
        'gen-wrong-id'
      )
    ).rejects.toMatchObject({ code: 'invalid_request' });
    // Generate page 1, then rewriting its outline entry is refused.
    await context.service.invoke(
      actor,
      'generatepage',
      JSON.stringify({
        documentId: context.documentId,
        generationId: context.generationId,
        pageIndex: 1,
        plan: { slides: [{ bullets: ['内容'] }] }
      }),
      'gen-first'
    );
    await expect(
      context.service.invoke(
        actor,
        'updateoutline',
        JSON.stringify({
          documentId: context.documentId,
          outline: {
            title: '生成流程',
            designMode: 'newTheme',
            theme: 'business',
            pages: [{ title: '改写完成页', purpose: '不许', layout: 'cover' }]
          }
        }),
        'gen-rewrite'
      )
    ).rejects.toMatchObject({ code: 'invalid_request' });
  });

  test('a completed page can be regenerated, replacing its slide', async () => {
    const context = await startedGeneration();
    await context.service.invoke(
      actor,
      'generatepage',
      JSON.stringify({
        documentId: context.documentId,
        generationId: context.generationId,
        pageIndex: 1,
        plan: { slides: [{ bullets: ['第一版'] }] }
      }),
      'gen-v1'
    );
    const before = await inspectView(context);
    const regenerated = (await context.service.invoke(
      actor,
      'generatepage',
      JSON.stringify({
        documentId: context.documentId,
        generationId: context.generationId,
        pageIndex: 1,
        plan: { slides: [{ bullets: ['第二版'] }] }
      }),
      'gen-v2'
    )) as { metadata: { generation: { completedPages: number } } };
    // completedPages does not double count on regeneration.
    expect(regenerated.metadata.generation.completedPages).toBe(1);
    const after = await inspectView(context);
    expect(after.metadata.slides.length).toBe(before.metadata.slides.length);
  });

  test('restart recovery: a new service instance continues from the stored state', async () => {
    const context = await startedGeneration();
    await context.service.invoke(
      actor,
      'generatepage',
      JSON.stringify({
        documentId: context.documentId,
        generationId: context.generationId,
        pageIndex: 1,
        plan: { slides: [{ bullets: ['第一页'] }] }
      }),
      'gen-restart-1'
    );
    const revived = new OfficeService({
      store: context.store,
      attachments: memoryAttachments(),
      compute: (job, signal) => new ComputeHost().run(job, signal),
      installationAuthorizer: { authorize: async () => true }
    });
    liveServices.push(revived);
    const page2 = (await revived.invoke(
      actor,
      'generatepage',
      JSON.stringify({
        documentId: context.documentId,
        generationId: context.generationId,
        pageIndex: 2,
        plan: { slides: [{ bullets: ['第二页'] }] }
      }),
      'gen-restart-2'
    )) as { metadata: { generation: { completedPages: number; status: string } } };
    expect(page2.metadata.generation.completedPages).toBe(2);
    expect(page2.metadata.generation.status).toBe('generating');
  });
});
