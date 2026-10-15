import { describe, expect, test, afterAll } from 'vitest';
import { InMemoryDocumentStore } from '../../packages/document/src/memory.js';
import { type DocumentActor } from '../../packages/document/src/types.js';
import { OfficeService } from '../../packages/office/src/service.js';
import type {
  AttachmentsPort,
  OfficeInvocationContext
} from '../../packages/office/src/service.js';
import type { ReviewScope } from '../../packages/office/src/review-scope.js';
import { ComputeHost } from '../../packages/office/src/worker-host.js';
import { createPresentation } from '../../packages/office-kernel/src/create.js';
import { DocxFormatEngine } from '../../packages/office/src/docx-format.js';
import { OoxmlPackage } from '../../packages/office/src/ooxml-package.js';
import { PNG } from 'pngjs';

const actor: DocumentActor = { tenantId: 'tenant', userId: 'alice' };
const other: DocumentActor = { tenantId: 'tenant', userId: 'mallory' };

const liveServices: OfficeService[] = [];
afterAll(async () => {
  for (const service of liveServices.splice(0)) await service.close();
});

function memoryAttachments(): AttachmentsPort & { published: Map<string, Uint8Array> } {
  const files = new Map<string, { name: string; content: Uint8Array }>();
  const published = new Map<string, Uint8Array>();
  return {
    published,
    async read(_actor, id) {
      const file = files.get(id);
      if (!file) throw new Error('office: attachment not found');
      return { name: file.name, content: file.content };
    },
    async publish(_actor, id, name, content) {
      files.set(id, { name, content });
      published.set(id, content);
      return { id, name };
    }
  };
}

function makeService(): {
  service: OfficeService;
  store: InMemoryDocumentStore;
  attachments: ReturnType<typeof memoryAttachments>;
} {
  const store = new InMemoryDocumentStore();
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
  test('create allocates an owner-scoped UUIDv7, version 1 and capability markers', async () => {
    const { service, documentId, version, digest } = await createdDeck();
    expect(documentId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
    );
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
    expect(render.preview.attachmentId).toMatch(/^document-preview-[0-9a-f]{40}$/);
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
    expect(proposed.proposalId).toBeTruthy();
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

  test('explicit whole-document restoration creates a new version without deleting history', async () => {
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
      'restoreversion',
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
    expect(exported.attachmentId).toMatch(/^office-export-/);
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
        baseVersion: created.version,
        baseDigest: created.digest,
        commands: [{ type: 'setTextBody', blockId: id, text: 'Edited Word' }]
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
        baseVersion: saved.version,
        baseDigest: saved.digest,
        plan: {
          kind: 'docx',
          title: 'Final',
          replaceExisting: true,
          blocks: [{ type: 'paragraph', text: 'Approved text' }]
        }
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

  test('export targetFormat pdf publishes a laid-out PDF copy and leaves the source revision untouched', async () => {
    const { service, attachments } = makeService();
    const created = (await service.invoke(
      actor,
      'create',
      JSON.stringify({ format: 'docx', title: '合同定稿', theme: 'blank' }),
      'pdf-create'
    )) as { documentId: string; version: number; digest: string };
    const composed = (await service.invoke(
      actor,
      'compose',
      JSON.stringify({
        documentId: created.documentId,
        baseVersion: created.version,
        baseDigest: created.digest,
        plan: {
          kind: 'docx',
          title: '合同定稿',
          replaceExisting: true,
          blocks: [{ type: 'paragraph', text: '第一部分 条款正文。' }]
        }
      }),
      'pdf-compose'
    )) as { version: number; digest: string };
    const exported = (await service.invoke(
      actor,
      'export',
      JSON.stringify({ documentId: created.documentId, targetFormat: 'pdf' }),
      'pdf-export'
    )) as {
      attachmentId: string;
      name: string;
      mediaType: string;
      version: number;
      digest: string;
      pdf: { pageCount: number; substitutedFonts: string[]; unsupported: string[] };
    };
    expect(exported.mediaType).toBe('application/pdf');
    expect(exported.name.endsWith('.pdf')).toBe(true);
    expect(exported.pdf.pageCount).toBe(1);
    expect(Array.isArray(exported.pdf.substitutedFonts)).toBe(true);
    expect(exported.pdf.unsupported).toEqual([]);
    // The published copy is a real PDF with the laid-out content.
    const bytes = attachments.published.get(exported.attachmentId)!;
    expect(bytes[0]).toBe(0x25); // %PDF
    // FLOW-AT-10: the export is read-only — the docx revision and its font
    // declarations are exactly what they were before the export.
    expect(exported.version).toBe(composed.version);
    expect(exported.digest).toBe(composed.digest);
    const reopened = (await service.invoke(
      actor,
      'inspect',
      JSON.stringify({ documentId: created.documentId }),
      ''
    )) as { version: number; digest: string; metadata: { kind: string } };
    expect(reopened.version).toBe(composed.version);
    expect(reopened.digest).toBe(composed.digest);
    expect(reopened.metadata.kind).toBe('docx');
    // Repeated exports of the same revision converge on one publication id.
    const again = (await service.invoke(
      actor,
      'export',
      JSON.stringify({ documentId: created.documentId, targetFormat: 'pdf' }),
      'pdf-export-again'
    )) as { attachmentId: string };
    expect(again.attachmentId).toBe(exported.attachmentId);
    // D-05: PowerPoint decks lay out to PDF through the same publication path
    // (one rasterized page per visible slide); the source stays untouched.
    const deck = (await service.invoke(
      actor,
      'create',
      JSON.stringify({ format: 'pptx', title: 'Deck', theme: 'business' }),
      'pdf-deck-create'
    )) as { documentId: string; version: number; digest: string };
    const deckExported = (await service.invoke(
      actor,
      'export',
      JSON.stringify({ documentId: deck.documentId, targetFormat: 'pdf' }),
      'pdf-deck-export'
    )) as {
      attachmentId: string;
      name: string;
      mediaType: string;
      version: number;
      digest: string;
      pdf: { pageCount: number; rasterized: boolean; unsupported: string[] };
    };
    expect(deckExported.mediaType).toBe('application/pdf');
    expect(deckExported.name).toBe('Deck.pdf');
    expect(attachments.published.get(deckExported.attachmentId)![0]).toBe(0x25);
    expect(deckExported.pdf.pageCount).toBeGreaterThanOrEqual(1);
    expect(deckExported.pdf.rasterized).toBe(true);
    expect(deckExported.pdf.unsupported).toEqual([]);
    expect(deckExported.version).toBe(deck.version);
    expect(deckExported.digest).toBe(deck.digest);
    // D-05: workbooks export their visible grid the same way — the receipt
    // carries a per-sheet summary of what was laid out.
    const book = (await service.invoke(
      actor,
      'create',
      JSON.stringify({ format: 'xlsx', title: 'Budget' }),
      'pdf-book-create'
    )) as { documentId: string };
    const bookView = (await service.invoke(
      actor,
      'inspect',
      JSON.stringify({ documentId: book.documentId }),
      ''
    )) as {
      version: number;
      digest: string;
      metadata: { sheets: Array<{ sheetId: string; name: string }> };
    };
    const firstSheet = bookView.metadata.sheets[0]!;
    const bookEdited = (await service.invoke(
      actor,
      'transact',
      JSON.stringify({
        documentId: book.documentId,
        baseVersion: bookView.version,
        baseDigest: bookView.digest,
        commands: [
          { type: 'setTableCell', sheetId: firstSheet.sheetId, cell: 'A1', value: '预算' },
          { type: 'setTableCell', sheetId: firstSheet.sheetId, cell: 'B2', number: 42 }
        ]
      }),
      'pdf-book-edit'
    )) as { version: number; digest: string };
    const bookExported = (await service.invoke(
      actor,
      'export',
      JSON.stringify({ documentId: book.documentId, targetFormat: 'pdf' }),
      'pdf-book-export'
    )) as {
      attachmentId: string;
      name: string;
      mediaType: string;
      version: number;
      digest: string;
      pdf: { pageCount: number; sheets: Array<{ name: string; rows: number }> };
    };
    expect(bookExported.mediaType).toBe('application/pdf');
    expect(bookExported.name.endsWith('.pdf')).toBe(true);
    expect(attachments.published.get(bookExported.attachmentId)![0]).toBe(0x25);
    expect(bookExported.pdf.pageCount).toBeGreaterThanOrEqual(1);
    expect(bookExported.pdf.sheets[0]!.name).toBe(firstSheet.name);
    expect(bookExported.pdf.sheets[0]!.rows).toBeGreaterThanOrEqual(2);
    expect(bookExported.version).toBe(bookEdited.version);
    expect(bookExported.digest).toBe(bookEdited.digest);
    // Only the three layout formats export to PDF; a text document fails
    // honestly instead of inventing a layout, and non-PDF targets stay
    // request errors.
    const note = (await service.invoke(
      actor,
      'create',
      JSON.stringify({ format: 'text', title: 'Note' }),
      'pdf-note-create'
    )) as { documentId: string };
    await expect(
      service.invoke(
        actor,
        'export',
        JSON.stringify({ documentId: note.documentId, targetFormat: 'pdf' }),
        'pdf-note-export'
      )
    ).rejects.toMatchObject({ code: 'unsupported_feature' });
    await expect(
      service.invoke(
        actor,
        'export',
        JSON.stringify({ documentId: created.documentId, targetFormat: 'xlsx' }),
        'pdf-xlsx-export'
      )
    ).rejects.toMatchObject({ code: 'invalid_request' });
  });

  // FLOW-AT-10 后半句: the exported PDF itself is copied and reopened.
  test('exported PDF copy reopens read-only with pagination while the source keeps fonts and content', async () => {
    const { service, attachments } = makeService();
    const created = (await service.invoke(
      actor,
      'create',
      JSON.stringify({ format: 'docx', title: '缺字分页重开', theme: 'blank' }),
      'cr-create'
    )) as { documentId: string; version: number; digest: string };
    const composed = (await service.invoke(
      actor,
      'compose',
      JSON.stringify({
        documentId: created.documentId,
        baseVersion: created.version,
        baseDigest: created.digest,
        plan: {
          kind: 'docx',
          title: '缺字分页重开',
          replaceExisting: true,
          blocks: [
            { type: 'paragraph', text: '缺字页第一段正文。' },
            { type: 'paragraph', text: '分页后第二段正文。' }
          ]
        }
      }),
      'cr-compose'
    )) as {
      version: number;
      digest: string;
      metadata: { blocks: Array<{ blockId: string; text: string }> };
    };
    const first = composed.metadata.blocks.find((block) => block.text === '缺字页第一段正文。')!;
    const second = composed.metadata.blocks.find((block) => block.text === '分页后第二段正文。')!;
    expect(first.blockId).toMatch(/^p[1-9]\d{0,9}$/);
    expect(second.blockId).toMatch(/^p[1-9]\d{0,9}$/);
    await attachments.publish(actor, 'cr-img', 'logo.png', tinyPng());
    const saved = (await service.invoke(
      actor,
      'transact',
      JSON.stringify({
        documentId: created.documentId,
        baseVersion: composed.version,
        baseDigest: composed.digest,
        commands: [
          { type: 'setRunStyle', blockId: first.blockId, fontEa: 'KeeCo缺字替代体' },
          {
            type: 'insertImage',
            assetId: 'cr-img',
            name: 'Logo',
            afterBlockId: first.blockId,
            widthPt: 60,
            heightPt: 40
          },
          { type: 'setParagraphStyle', blockId: second.blockId, pageBreakBefore: true }
        ]
      }),
      'cr-save'
    )) as { version: number; digest: string };
    const exported = (await service.invoke(
      actor,
      'export',
      JSON.stringify({ documentId: created.documentId, targetFormat: 'pdf' }),
      'cr-pdf'
    )) as {
      attachmentId: string;
      version: number;
      digest: string;
      pdf: { pageCount: number; substitutedFonts: string[]; availableFonts: string[] };
    };
    // 缺字与分页在导出结果上可见: the made-up font lands in substitutedFonts
    // deterministically and the break yields two laid-out pages.
    expect(exported.pdf.pageCount).toBe(2);
    expect(exported.pdf.substitutedFonts).toContain('KeeCo缺字替代体');
    // The receipt also names host-verified replacement candidates (batch 32:
    // the client offers them as the substitution picker) — none substituted.
    expect(Array.isArray(exported.pdf.availableFonts)).toBe(true);
    expect(exported.pdf.availableFonts).not.toContain('KeeCo缺字替代体');
    // 复制后再重开: duplicate the published PDF and open the copy read-only.
    const pdfBytes = attachments.published.get(exported.attachmentId)!;
    await attachments.publish(actor, 'cr-pdf-copy', '缺字分页重开-副本.pdf', pdfBytes);
    const opened = (await service.invoke(
      actor,
      'open',
      JSON.stringify({ attachmentId: 'cr-pdf-copy' }),
      'cr-open'
    )) as { documentId: string; metadata: Record<string, unknown> };
    const meta = opened.metadata as {
      kind: string;
      pageCount: number;
      editable: boolean;
      text: string;
    };
    expect(meta.kind).toBe('pdf');
    expect(meta.pageCount).toBe(2);
    expect(meta.editable).toBe(false);
    // Skia ToUnicode may map same-form CJK to Kangxi radical codepoints, so
    // fold both sides with NFKC before comparing (batch 26 lesson).
    const text = meta.text.normalize('NFKC');
    expect(text).toContain('缺字页第一段正文'.normalize('NFKC'));
    expect(text).toContain('分页后第二段正文'.normalize('NFKC'));
    // Reopening the same copy converges on one document identity.
    const reopened = (await service.invoke(
      actor,
      'open',
      JSON.stringify({ attachmentId: 'cr-pdf-copy' }),
      'cr-open-again'
    )) as { documentId: string };
    expect(reopened.documentId).toBe(opened.documentId);
    // 源字体声明和未选内容保留: the export is read-only — the Word source
    // still carries its declared font, page break and image byte-for-byte.
    expect(exported.version).toBe(saved.version);
    expect(exported.digest).toBe(saved.digest);
    expect(composed.version).toBeGreaterThan(0);
    const word = (await service.invoke(
      actor,
      'export',
      JSON.stringify({ documentId: created.documentId }),
      'cr-word'
    )) as { attachmentId: string };
    const pkg = new OoxmlPackage(attachments.published.get(word.attachmentId)!);
    const xml = new TextDecoder().decode(pkg.part('word/document.xml'));
    expect(xml).toContain('KeeCo缺字替代体');
    expect(xml).toContain('pageBreakBefore');
    expect(pkg.has('word/media/image1.png')).toBe(true);
  });

  // W-08 收尾证据片: per-page text distribution of the reopened PDF copy.
  // The copy must carry every page's own slice — the forced break, the
  // batch-33 line-by-line table split and the live PAGE field digits — not
  // merely "the text appears somewhere in the file".
  test('reopened PDF copy keeps per-page text distribution across breaks, split tables and page numbers', async () => {
    const { service, attachments } = makeService();
    const created = (await service.invoke(
      actor,
      'create',
      JSON.stringify({ format: 'docx', title: '逐页分布', theme: 'blank' }),
      'ppd-create'
    )) as { documentId: string; version: number; digest: string };
    // A4 with 288pt top/bottom margins leaves 265.9pt of content: the Title
    // (44.4pt) plus one paragraph close page 1; twelve one-line rows plus a
    // paragraph (21.65 + 211.8 = 233.45pt) leave 32.45pt on page 2 — exactly
    // two of the tall row's seven 38-char lines — so the row splits 拆头 /
    // 拆尾 across the boundary and the closing row lands on page 3.
    const fillers = [
      '子行',
      '丑行',
      '寅行',
      '卯行',
      '辰行',
      '巳行',
      '午行',
      '未行',
      '申行',
      '酉行',
      '戌行',
      '亥行'
    ];
    const tallCell = `拆头甲乙丙丁${'容'.repeat(250)}拆尾戌亥子丑`;
    const composed = (await service.invoke(
      actor,
      'compose',
      JSON.stringify({
        documentId: created.documentId,
        baseVersion: created.version,
        baseDigest: created.digest,
        plan: {
          kind: 'docx',
          title: '逐页分布',
          replaceExisting: true,
          blocks: [
            { type: 'paragraph', text: '逐页分布', style: 'Title' },
            { type: 'paragraph', text: '第一页正文甲。' },
            { type: 'paragraph', text: '第二页表格前段。' },
            { type: 'table', rows: [...fillers.map((label) => [label]), [tallCell], ['收尾行']] }
          ]
        }
      }),
      'ppd-compose'
    )) as {
      version: number;
      digest: string;
      metadata: { blocks: Array<{ blockId: string; text: string }> };
    };
    const secondPage = composed.metadata.blocks.find((block) => block.text === '第二页表格前段。')!;
    expect(secondPage.blockId).toMatch(/^p[1-9]\d{0,9}$/);
    await service.invoke(
      actor,
      'transact',
      JSON.stringify({
        documentId: created.documentId,
        baseVersion: composed.version,
        baseDigest: composed.digest,
        commands: [
          {
            type: 'setPageLayout',
            pageLayout: { pageSize: 'A4', marginTopPt: 288, marginBottomPt: 288 }
          },
          { type: 'setParagraphStyle', blockId: secondPage.blockId, pageBreakBefore: true },
          {
            type: 'setPageDecorations',
            header: { text: '逐页页眉', align: 'center' },
            footer: { text: '', align: 'left', pageNumbers: true }
          }
        ]
      }),
      'ppd-layout'
    );
    const exported = (await service.invoke(
      actor,
      'export',
      JSON.stringify({ documentId: created.documentId, targetFormat: 'pdf' }),
      'ppd-pdf'
    )) as { attachmentId: string; pdf: { pageCount: number } };
    expect(exported.pdf.pageCount).toBe(3);
    // 复制后再重开: the published PDF is duplicated and the copy reopened.
    await attachments.publish(
      actor,
      'ppd-copy',
      '逐页分布-副本.pdf',
      attachments.published.get(exported.attachmentId)!
    );
    const opened = (await service.invoke(
      actor,
      'open',
      JSON.stringify({ attachmentId: 'ppd-copy' }),
      'ppd-open'
    )) as { documentId: string; metadata: Record<string, unknown> };
    expect((opened.metadata as { kind: string; pageCount: number }).kind).toBe('pdf');
    expect((opened.metadata as { pageCount: number }).pageCount).toBe(3);
    const pageOf = async (page: number): Promise<string> => {
      const inspected = (await service.invoke(
        actor,
        'inspect',
        JSON.stringify({ documentId: opened.documentId, target: { page } }),
        `ppd-page-${page}`
      )) as { metadata: { pages: Array<{ page: number; text: string }> } };
      const selected = inspected.metadata.pages.find((item) => item.page === page)!;
      // Skia ToUnicode may fold same-form CJK to Kangxi radicals (batch 26).
      return selected.text.normalize('NFKC');
    };
    const first = await pageOf(1);
    const second = await pageOf(2);
    const third = await pageOf(3);
    // Page 1: its own paragraph plus the repeated header and the live digit 1.
    expect(first).toContain('逐页页眉'.normalize('NFKC'));
    expect(first).toContain('第一页正文甲'.normalize('NFKC'));
    expect(first).toContain('1');
    expect(first).not.toContain('第二页表格前段'.normalize('NFKC'));
    expect(first).not.toContain('亥行'.normalize('NFKC'));
    expect(first).not.toContain('拆头'.normalize('NFKC'));
    expect(first).not.toContain('2');
    expect(first).not.toContain('3');
    // Page 2: the break target, all twelve fillers and the tall row's head
    // lines — never its tail or the closing row.
    expect(second).toContain('第二页表格前段'.normalize('NFKC'));
    expect(second).toContain('亥行'.normalize('NFKC'));
    expect(second).toContain('拆头甲乙丙丁'.normalize('NFKC'));
    expect(second).toContain('2');
    expect(second).not.toContain('第一页正文甲'.normalize('NFKC'));
    expect(second).not.toContain('拆尾'.normalize('NFKC'));
    expect(second).not.toContain('收尾行'.normalize('NFKC'));
    expect(second).not.toContain('1');
    expect(second).not.toContain('3');
    // Page 3: the continued tail plus the closing row — never the head lines.
    expect(third).toContain('拆尾戌亥子丑'.normalize('NFKC'));
    expect(third).toContain('收尾行'.normalize('NFKC'));
    expect(third).toContain('3');
    expect(third).not.toContain('拆头'.normalize('NFKC'));
    expect(third).not.toContain('亥行'.normalize('NFKC'));
    expect(third).not.toContain('第二页表格前段'.normalize('NFKC'));
    expect(third).not.toContain('1');
    expect(third).not.toContain('2');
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

  // W-07: a whole-document replace is one ledger operation, so one undo must
  // restore every hit in the group while a later edit to an untouched
  // paragraph survives, and undoing the revert restores the replacement.
  test('replaceAllText is a single undoable group across paragraphs', async () => {
    const { service } = makeService();
    const created = (await service.invoke(
      actor,
      'create',
      JSON.stringify({ format: 'docx', title: 'Replace Group', theme: 'blank' }),
      'rg-create'
    )) as { documentId: string; version: number; digest: string };
    const built = (await service.invoke(
      actor,
      'compose',
      JSON.stringify({
        documentId: created.documentId,
        baseVersion: created.version,
        baseDigest: created.digest,
        plan: {
          kind: 'docx',
          title: 'Replace Group',
          replaceExisting: true,
          blocks: [
            { type: 'paragraph', text: '旧词 开头' },
            { type: 'paragraph', text: '中间含有 旧词 的长段' },
            { type: 'paragraph', text: '结尾 旧词' },
            { type: 'paragraph', text: '无关段落' }
          ]
        }
      }),
      'rg-compose'
    )) as {
      version: number;
      digest: string;
      metadata: { blocks: Array<{ blockId: string; text: string }> };
    };
    const untouched = built.metadata.blocks.find((block) => block.text === '无关段落')!;
    const replaced = (await service.invoke(
      actor,
      'transact',
      JSON.stringify({
        documentId: created.documentId,
        baseVersion: built.version,
        baseDigest: built.digest,
        commands: [
          { type: 'replaceAllText', find: '旧词', replacement: '新词', expectedMatches: 3 }
        ]
      }),
      'rg-replace'
    )) as {
      version: number;
      digest: string;
      operationId: string;
      metadata: { blocks: Array<{ text: string }> };
    };
    expect(replaced.metadata.blocks.map((block) => block.text)).toEqual([
      'Replace Group',
      '新词 开头',
      '中间含有 新词 的长段',
      '结尾 新词',
      '无关段落'
    ]);
    const later = (await service.invoke(
      actor,
      'transact',
      JSON.stringify({
        documentId: created.documentId,
        baseVersion: replaced.version,
        baseDigest: replaced.digest,
        commands: [{ type: 'setTextBody', blockId: untouched.blockId, text: '无关段落 改后' }]
      }),
      'rg-later'
    )) as { version: number; digest: string; operationId: string };
    const reverted = (await service.invoke(
      actor,
      'undo',
      JSON.stringify({
        documentId: created.documentId,
        baseVersion: later.version,
        baseDigest: later.digest,
        operationId: replaced.operationId
      }),
      'rg-undo'
    )) as {
      version: number;
      digest: string;
      operationId: string;
      metadata: { blocks: Array<{ text: string }> };
    };
    expect(reverted.metadata.blocks.map((block) => block.text)).toEqual([
      'Replace Group',
      '旧词 开头',
      '中间含有 旧词 的长段',
      '结尾 旧词',
      '无关段落 改后'
    ]);
    // Undoing the revert (redo) lands back on the replaced-with-later state.
    const redone = (await service.invoke(
      actor,
      'undo',
      JSON.stringify({
        documentId: created.documentId,
        baseVersion: reverted.version,
        baseDigest: reverted.digest,
        operationId: reverted.operationId
      }),
      'rg-redo'
    )) as { digest: string };
    expect(redone.digest).toBe(later.digest);
  });

  // W-06 / FLOW-AT-10: links and images must stay alive in the exported copy —
  // a fresh document opened from the exported bytes re-resolves the same
  // relationships, media part and EMU size, and the media bytes are unchanged.
  test('export keeps links and images alive through a copy-and-reopen cycle', async () => {
    const { service, attachments } = makeService();
    const created = (await service.invoke(
      actor,
      'create',
      JSON.stringify({ format: 'docx', title: 'Resource Cycle', theme: 'blank' }),
      'rc-create'
    )) as {
      documentId: string;
      version: number;
      digest: string;
      metadata: { blocks: Array<{ blockId: string; text: string }> };
    };
    const first = created.metadata.blocks[0]!;
    const logo = tinyPng();
    await attachments.publish(actor, 'rc-img', 'logo.png', logo);
    const saved = (await service.invoke(
      actor,
      'transact',
      JSON.stringify({
        documentId: created.documentId,
        baseVersion: created.version,
        baseDigest: created.digest,
        commands: [
          {
            type: 'insertHyperlink',
            blockId: first.blockId,
            start: 0,
            count: 8,
            url: 'https://example.com/docs'
          },
          {
            type: 'insertImage',
            assetId: 'rc-img',
            name: 'Logo',
            afterBlockId: first.blockId,
            widthPt: 60,
            heightPt: 40
          }
        ]
      }),
      'rc-save'
    )) as {
      version: number;
      metadata: {
        blocks: Array<{
          text: string;
          links?: Array<{ start: number; count: number; url: string }>;
          images?: Array<{ name: string; widthEmu: number; heightEmu: number; media: string }>;
        }>;
      };
    };
    const linkBlock = saved.metadata.blocks.find((block) => (block.links ?? []).length > 0)!;
    const imageBlock = saved.metadata.blocks.find((block) => (block.images ?? []).length > 0)!;
    expect(linkBlock.links![0]).toMatchObject({
      start: 0,
      count: 8,
      url: 'https://example.com/docs'
    });
    expect(imageBlock.images![0]).toMatchObject({
      name: 'Logo',
      widthEmu: 762_000,
      heightEmu: 508_000,
      media: 'word/media/image1.png'
    });
    const exported = (await service.invoke(
      actor,
      'export',
      JSON.stringify({ documentId: created.documentId, targetVersion: saved.version }),
      'rc-export'
    )) as { attachmentId: string };
    const exportedBytes = attachments.published.get(exported.attachmentId)!;
    const pkg = new OoxmlPackage(exportedBytes);
    expect(Buffer.from(pkg.part('word/media/image1.png')).equals(Buffer.from(logo))).toBe(true);
    const rels = new TextDecoder().decode(pkg.part('word/_rels/document.xml.rels'));
    expect(rels).toContain('rIdOfficeImage1');
    expect(rels).toContain('https://example.com/docs');
    // The exported copy reopens as a fresh document with resources intact.
    await attachments.publish(actor, 'rc-copy', 'copy.docx', exportedBytes);
    const reopened = (await service.invoke(
      actor,
      'open',
      JSON.stringify({ attachmentId: 'rc-copy' }),
      'rc-open'
    )) as {
      metadata: {
        blocks: Array<{
          links?: Array<{ start: number; count: number; url: string }>;
          images?: Array<{ name: string; widthEmu: number; heightEmu: number; media: string }>;
        }>;
      };
    };
    const reopenedLink = reopened.metadata.blocks.find((block) => (block.links ?? []).length > 0)!;
    const reopenedImage = reopened.metadata.blocks.find(
      (block) => (block.images ?? []).length > 0
    )!;
    expect(reopenedLink.links![0]).toMatchObject({
      start: 0,
      count: 8,
      url: 'https://example.com/docs'
    });
    expect(reopenedImage.images![0]).toMatchObject({
      name: 'Logo',
      widthEmu: 762_000,
      heightEmu: 508_000,
      media: 'word/media/image1.png'
    });
  });

  test('page decorations round-trip through the service and undo removes them', async () => {
    const { service } = makeService();
    const created = (await service.invoke(
      actor,
      'create',
      JSON.stringify({ format: 'docx', title: 'Decorations', theme: 'blank' }),
      'pd-create'
    )) as { documentId: string; version: number; digest: string };
    const decorated = (await service.invoke(
      actor,
      'transact',
      JSON.stringify({
        documentId: created.documentId,
        baseVersion: created.version,
        baseDigest: created.digest,
        commands: [
          {
            type: 'setPageDecorations',
            header: { text: '公司文件', align: 'center' },
            footer: { pageNumbers: true }
          }
        ]
      }),
      'pd-set'
    )) as {
      version: number;
      digest: string;
      operationId: string;
      metadata: {
        decorations: {
          header: { text: string; align: string; pageNumbers: boolean } | null;
          footer: { text: string; align: string; pageNumbers: boolean } | null;
        };
      };
    };
    expect(decorated.metadata.decorations).toEqual({
      header: { text: '公司文件', align: 'center', pageNumbers: false },
      footer: { text: '', align: 'left', pageNumbers: true },
      firstHeader: null,
      firstFooter: null,
      evenHeader: null,
      evenFooter: null,
      differentFirstPage: false,
      evenAndOddHeaders: false
    });
    const reverted = (await service.invoke(
      actor,
      'undo',
      JSON.stringify({
        documentId: created.documentId,
        baseVersion: decorated.version,
        baseDigest: decorated.digest,
        operationId: decorated.operationId
      }),
      'pd-undo'
    )) as {
      version: number;
      metadata: { decorations: { header: unknown; footer: unknown } };
    };
    // Undo writes a new revision that carries the pre-decoration content.
    expect(reverted.version).toBe(decorated.version + 1);
    expect(reverted.metadata.decorations).toEqual({
      header: null,
      footer: null,
      firstHeader: null,
      firstFooter: null,
      evenHeader: null,
      evenFooter: null,
      differentFirstPage: false,
      evenAndOddHeaders: false
    });
  });

  test('different first page survives the service round-trip and a reopen', async () => {
    const { service } = makeService();
    const created = (await service.invoke(
      actor,
      'create',
      JSON.stringify({ format: 'docx', title: '首页不同', theme: 'blank' }),
      'fp-create'
    )) as { documentId: string; version: number; digest: string };
    const decorated = (await service.invoke(
      actor,
      'transact',
      JSON.stringify({
        documentId: created.documentId,
        baseVersion: created.version,
        baseDigest: created.digest,
        commands: [
          {
            type: 'setPageDecorations',
            header: { text: '默认页眉' },
            differentFirstPage: true,
            firstHeader: { text: '首页页眉', align: 'center' }
          }
        ]
      }),
      'fp-set'
    )) as {
      documentId: string;
      version: number;
      digest: string;
      metadata: {
        decorations: {
          firstHeader: { text: string; align: string; pageNumbers: boolean } | null;
          differentFirstPage: boolean;
        };
      };
    };
    expect(decorated.metadata.decorations.differentFirstPage).toBe(true);
    expect(decorated.metadata.decorations.firstHeader).toEqual({
      text: '首页页眉',
      align: 'center',
      pageNumbers: false
    });
    // A fresh read of the same revision sees the same first-page state —
    // the titlePg switch and the first reference are persisted, not cached.
    const reopened = (await service.invoke(
      actor,
      'inspect',
      JSON.stringify({ documentId: decorated.documentId, targetVersion: decorated.version }),
      ''
    )) as {
      metadata: {
        decorations: {
          header: { text: string } | null;
          firstHeader: { text: string; align: string } | null;
          differentFirstPage: boolean;
        };
      };
    };
    expect(reopened.metadata.decorations).toEqual({
      header: { text: '默认页眉', align: 'left', pageNumbers: false },
      footer: null,
      firstHeader: { text: '首页页眉', align: 'center', pageNumbers: false },
      firstFooter: null,
      evenHeader: null,
      evenFooter: null,
      differentFirstPage: true,
      evenAndOddHeaders: false
    });
  });

  test('even and odd headers survive the service round-trip and a reopen', async () => {
    const { service } = makeService();
    const created = (await service.invoke(
      actor,
      'create',
      JSON.stringify({ format: 'docx', title: '奇偶不同', theme: 'blank' }),
      'eo-create'
    )) as { documentId: string; version: number; digest: string };
    const decorated = (await service.invoke(
      actor,
      'transact',
      JSON.stringify({
        documentId: created.documentId,
        baseVersion: created.version,
        baseDigest: created.digest,
        commands: [
          {
            type: 'setPageDecorations',
            header: { text: '默认页眉' },
            evenAndOddHeaders: true,
            evenHeader: { text: '偶数页页眉', align: 'right' },
            evenFooter: { pageNumbers: true }
          }
        ]
      }),
      'eo-set'
    )) as {
      documentId: string;
      version: number;
      digest: string;
      metadata: {
        decorations: {
          evenHeader: { text: string; align: string; pageNumbers: boolean } | null;
          evenAndOddHeaders: boolean;
        };
      };
    };
    expect(decorated.metadata.decorations.evenAndOddHeaders).toBe(true);
    expect(decorated.metadata.decorations.evenHeader).toEqual({
      text: '偶数页页眉',
      align: 'right',
      pageNumbers: false
    });
    // A fresh read of the same revision sees the same even/odd state — the
    // settings.xml switch and the even references are persisted, not cached.
    const reopened = (await service.invoke(
      actor,
      'inspect',
      JSON.stringify({ documentId: decorated.documentId, targetVersion: decorated.version }),
      ''
    )) as {
      metadata: {
        decorations: Record<string, unknown>;
      };
    };
    expect(reopened.metadata.decorations).toEqual({
      header: { text: '默认页眉', align: 'left', pageNumbers: false },
      footer: null,
      firstHeader: null,
      firstFooter: null,
      evenHeader: { text: '偶数页页眉', align: 'right', pageNumbers: false },
      evenFooter: { text: '', align: 'left', pageNumbers: true },
      differentFirstPage: false,
      evenAndOddHeaders: true
    });
  });
});

describe('sealed human review scopes', () => {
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
    expect(partial.continuationProposalId).toBeTruthy();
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
    )) as { version: number; digest: string };
    expect(moved.version).toBe(context.version + 1);
    const confirmed = (await context.service.invoke(
      actor,
      'confirm',
      JSON.stringify({
        documentId: context.documentId,
        baseVersion: moved.version,
        baseDigest: moved.digest,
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
