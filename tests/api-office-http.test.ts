import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import {
  DocumentError,
  InMemoryDocumentStore,
  type DocumentActor,
  type DocumentAttachment,
  type DocumentAttachments
} from '@keeco/document';
import { ComputeHost, OfficeService, createOfficePlugin, type ComputeJob } from '@keeco/office';
import { Context } from '@keeco/cordis';
import { DocxFormatEngine } from '../packages/office/src/docx-format.js';
import { KernelComputeError } from '../packages/office/src/errors.js';
import {
  registerAgentAttachmentRoutes,
  type AgentAttachmentRouteOptions
} from '../apps/api/src/agent-attachments.js';
import {
  OFFICE_HTTP_INSTALLATION,
  createOfficePluginToolInvoker,
  firstPartyOfficeAuthorizer,
  officeAttachmentsFromDocumentHost,
  officeHttpEnvelope
} from '../apps/api/src/office-invoker.js';
import { registerPluginToolRoutes } from '../apps/api/src/plugin-tools.js';
import type { SessionPrincipal } from '../apps/api/src/session-auth.js';

/**
 * P14-5b production HTTP: frontend invokeOffice
 * POST /api/self/v1/plugins/deployment:keeco.office.office/tools/{op}
 * is a human caller over the Document authority. Other installations 404.
 * Render preview bytes download through GET /api/self/v1/agent-attachments/download.
 */

const cleanup: Array<() => Promise<unknown>> = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

const PRINCIPAL = {
  user: { tenantId: 'tenant-1', id: 'user-1' }
} as unknown as SessionPrincipal;

function memoryDocumentAttachments(): DocumentAttachments {
  const files = new Map<string, DocumentAttachment>();
  const key = (actor: DocumentActor, id: string): string =>
    `${actor.tenantId}:${actor.userId}:${id}`;
  return {
    async read(actor, id) {
      const file = files.get(key(actor, id));
      if (!file) throw new DocumentError('document_not_found', 'document: not found');
      return file;
    },
    async publish(actor, attachment) {
      files.set(key(actor, attachment.id), {
        ...attachment,
        content: Buffer.from(attachment.content)
      });
      return { ...attachment, content: Buffer.alloc(0) };
    }
  };
}

async function officeApp(
  attachments: DocumentAttachments | null = memoryDocumentAttachments(),
  callbacks?: {
    revision: Parameters<typeof createOfficePluginToolInvoker>[1];
    failure: () => void;
  },
  extractAttachmentText?: NonNullable<AgentAttachmentRouteOptions['extractAttachmentText']>,
  computeOverride?: (job: ComputeJob, signal?: AbortSignal) => ReturnType<ComputeHost['run']>
): Promise<FastifyInstance> {
  const computeHost = new ComputeHost();
  const service =
    attachments === null
      ? null
      : new OfficeService({
          store: new InMemoryDocumentStore(),
          attachments: officeAttachmentsFromDocumentHost(attachments),
          compute: computeOverride ?? ((job, signal) => computeHost.run(job, signal)),
          installationAuthorizer: firstPartyOfficeAuthorizer({
            installations: [OFFICE_HTTP_INSTALLATION]
          })
        });
  const app = Fastify({ logger: false, maxParamLength: 256 });
  app.decorateRequest('sessionPrincipal', null);
  app.addHook('onRequest', async (request) => {
    if (request.headers['x-test-principal'] === 'yes') {
      request.sessionPrincipal = PRINCIPAL;
    }
  });
  registerPluginToolRoutes(app, {
    invoker: service
      ? createOfficePluginToolInvoker(service, callbacks?.revision, callbacks?.failure)
      : null
  });
  registerAgentAttachmentRoutes(app, {
    attachments,
    ...(extractAttachmentText ? { extractAttachmentText } : {})
  });
  await app.ready();
  cleanup.push(async () => {
    await app.close();
    await service?.close();
    await computeHost.dispose();
  });
  return app;
}

const AUTHED = { 'x-test-principal': 'yes' } as const;
const OFFICE = `/api/self/v1/plugins/${encodeURIComponent(OFFICE_HTTP_INSTALLATION)}`;

describe('office HTTP plugin-tool invoker', () => {
  it('preserves draft snapshot identity at the HTTP root and emits no saved-revision projection', async () => {
    const revision = vi.fn(async () => {});
    const app = await officeApp(memoryDocumentAttachments(), { revision });
    const created = await app.inject({
      method: 'POST',
      url: `${OFFICE}/tools/create`,
      headers: { ...AUTHED, 'idempotency-key': 'snapshot-word-create' },
      payload: { input: { title: 'HTTP snapshot', format: 'docx' } }
    });
    expect(created.statusCode).toBe(200);
    const word = created.json() as {
      documentId: string;
      version: number;
      digest: string;
      result: { inspect: { blocks: { blockId: string }[] } };
    };
    revision.mockClear();
    const snapshot = await app.inject({
      method: 'POST',
      url: `${OFFICE}/tools/snapshot`,
      headers: { ...AUTHED, 'idempotency-key': 'snapshot-word' },
      payload: {
        input: {
          documentId: word.documentId,
          baseVersion: word.version,
          baseDigest: word.digest,
          draftSequence: 5,
          commands: [
            {
              type: 'setTextBody',
              blockId: word.result.inspect.blocks[0]!.blockId,
              text: 'Draft HTTP'
            }
          ]
        }
      }
    });
    expect(snapshot.statusCode).toBe(200);
    expect(snapshot.json()).toMatchObject({
      snapshotId: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-7/),
      snapshot: true,
      savedDigest: word.digest,
      draftSequence: 5,
      version: word.version
    });
    expect(revision).not.toHaveBeenCalled();
    const current = await app.inject({
      method: 'POST',
      url: `${OFFICE}/tools/inspect`,
      headers: AUTHED,
      payload: { input: { documentId: word.documentId } }
    });
    expect(current.json()).toMatchObject({ version: word.version, digest: word.digest });
  });
  it('preserves a committed Document response when derived resource projection fails', async () => {
    const revision = vi.fn(async () => {
      throw new Error('catalog temporarily unavailable');
    });
    const failure = vi.fn();
    const app = await officeApp(memoryDocumentAttachments(), { revision, failure });
    const created = await app.inject({
      method: 'POST',
      url: `${OFFICE}/tools/create`,
      headers: { ...AUTHED, 'idempotency-key': 'create-projection-failure' },
      payload: { input: { title: 'Still saved', format: 'docx' } }
    });
    expect(created.statusCode, created.body).toBe(200);
    expect(revision).toHaveBeenCalledWith({
      tenantId: 'tenant-1',
      ownerUserId: 'user-1',
      documentId: created.json().documentId,
      version: 1
    });
    expect(failure).toHaveBeenCalledOnce();
    const inspected = await app.inject({
      method: 'POST',
      url: `${OFFICE}/tools/inspect`,
      headers: AUTHED,
      payload: { input: { documentId: created.json().documentId } }
    });
    expect(inspected.statusCode, inspected.body).toBe(200);
    expect(inspected.json()).toMatchObject({ documentId: created.json().documentId, version: 1 });
  });

  it('wraps capabilities under result for the frontend envelope', () => {
    const envelope = officeHttpEnvelope({
      handler: 'keeco-office',
      formats: { pptx: { available: true } }
    });
    expect(envelope.result).toMatchObject({
      handler: 'keeco-office',
      formats: { pptx: { available: true } }
    });
  });

  it('answers 404 for a non-office installation (does not 503-fake other plugins)', async () => {
    const app = await officeApp();
    const response = await app.inject({
      method: 'POST',
      url: '/api/self/v1/plugins/inst-1/tools/transact',
      headers: AUTHED,
      payload: { input: {} }
    });
    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({ code: 'plugin_tool_not_found' });
  });

  it('answers 404 for an unknown office tool name', async () => {
    const app = await officeApp();
    const response = await app.inject({
      method: 'POST',
      url: `${OFFICE}/tools/not-a-tool`,
      headers: AUTHED,
      payload: { input: {} }
    });
    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({ code: 'plugin_tool_not_found' });
  });

  it('serves capabilities and create/inspect over the human HTTP path', async () => {
    const app = await officeApp();
    const caps = await app.inject({
      method: 'POST',
      url: `${OFFICE}/tools/capabilities`,
      headers: AUTHED,
      payload: { input: {} }
    });
    expect(caps.statusCode).toBe(200);
    const capBody = caps.json() as { result?: { formats?: { pptx?: { available: boolean } } } };
    expect(capBody.result?.formats?.pptx?.available).toBe(true);

    const created = await app.inject({
      method: 'POST',
      url: `${OFFICE}/tools/create`,
      headers: { ...AUTHED, 'idempotency-key': 'create-http-1' },
      payload: { input: { title: 'HTTP deck', theme: 'business' } }
    });
    expect(created.statusCode).toBe(200);
    const createdBody = created.json() as {
      documentId: string;
      version: number;
      digest: string;
      format: string;
    };
    expect(createdBody.documentId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
    );
    expect(createdBody.version).toBe(1);
    expect(createdBody.format).toBe('pptx');

    const inspected = await app.inject({
      method: 'POST',
      url: `${OFFICE}/tools/inspect`,
      headers: AUTHED,
      payload: { input: { documentId: createdBody.documentId } }
    });
    expect(inspected.statusCode).toBe(200);
    const inspectBody = inspected.json() as {
      documentId: string;
      result?: { inspect?: { slides?: unknown[] }; slides?: unknown[] };
    };
    expect(inspectBody.documentId).toBe(createdBody.documentId);
    const slides = inspectBody.result?.inspect?.slides ?? inspectBody.result?.slides;
    expect(Array.isArray(slides) && slides.length > 0).toBe(true);
  });

  it('serves source create, edit and inspect through the canonical API and legacy alias', async () => {
    const app = await officeApp();
    const canonical = `/api/v1/plugins/${encodeURIComponent(OFFICE_HTTP_INSTALLATION)}`;
    const created = await app.inject({
      method: 'POST',
      url: `${canonical}/tools/create`,
      headers: { ...AUTHED, 'idempotency-key': 'create-source-http' },
      payload: { input: { title: 'HTTP notes', format: 'markdown' } }
    });
    expect(created.statusCode).toBe(200);
    const source = created.json() as {
      documentId: string;
      format: string;
      name: string;
      version: number;
      digest: string;
    };
    expect(source).toMatchObject({ format: 'markdown', name: 'HTTP notes.md' });
    const edited = await app.inject({
      method: 'POST',
      url: `${canonical}/tools/transact`,
      headers: { ...AUTHED, 'idempotency-key': 'edit-source-http' },
      payload: {
        input: {
          documentId: source.documentId,
          baseVersion: source.version,
          baseDigest: source.digest,
          commands: [
            {
              type: 'patchSourceRange',
              startCharacter: 0,
              endCharacter: 1,
              expectedText: '\n',
              replacement: '# HTTP notes\n'
            }
          ]
        }
      }
    });
    expect(edited.statusCode).toBe(200);
    const inspected = await app.inject({
      method: 'POST',
      url: `${OFFICE}/tools/inspect`,
      headers: AUTHED,
      payload: { input: { documentId: source.documentId } }
    });
    expect(inspected.statusCode).toBe(200);
    expect(inspected.json()).toMatchObject({
      format: 'markdown',
      result: { text: '# HTTP notes\n', inspect: { text: '# HTTP notes\n' } }
    });
  });

  it('serves the existing Word editor envelope through the canonical API and legacy alias', async () => {
    const app = await officeApp();
    const canonical = `/api/v1/plugins/${encodeURIComponent(OFFICE_HTTP_INSTALLATION)}`;
    const created = await app.inject({
      method: 'POST',
      url: `${canonical}/tools/create`,
      headers: { ...AUTHED, 'idempotency-key': 'create-word-http' },
      payload: { input: { title: 'HTTP Word', format: 'docx', theme: 'blank' } }
    });
    expect(created.statusCode).toBe(200);
    const word = created.json() as {
      documentId: string;
      version: number;
      digest: string;
      result: { inspect: { blocks: Array<{ blockId: string; text: string }> } };
    };
    expect(word.result.inspect.blocks[0]?.text).toBe('HTTP Word');
    const blockId = word.result.inspect.blocks[0]!.blockId;
    const edited = await app.inject({
      method: 'POST',
      url: `${OFFICE}/tools/transact`,
      headers: { ...AUTHED, 'idempotency-key': 'edit-word-http' },
      payload: {
        input: {
          documentId: word.documentId,
          baseVersion: word.version,
          baseDigest: word.digest,
          commands: [{ type: 'setTextBody', blockId, text: 'Edited HTTP Word' }]
        }
      }
    });
    expect(edited.statusCode).toBe(200);
    expect(edited.json()).toMatchObject({
      format: 'docx',
      result: { inspect: { blocks: [{ text: 'Edited HTTP Word' }] } }
    });
    const searched = await app.inject({
      method: 'POST',
      url: `${canonical}/tools/inspect`,
      headers: AUTHED,
      payload: { input: { documentId: word.documentId, textSearch: 'Edited', target: { blockId } } }
    });
    expect(searched.statusCode).toBe(200);
    expect(searched.json()).toMatchObject({ result: { textSearch: { matchCount: 1 } } });
  });

  it('exposes the exported Word attachment at the root for the existing editor', async () => {
    const app = await officeApp();
    const created = await app.inject({
      method: 'POST',
      url: `${OFFICE}/tools/create`,
      headers: { ...AUTHED, 'idempotency-key': 'create-export-word-http' },
      payload: { input: { title: 'HTTP Word Export', format: 'docx', theme: 'report' } }
    });
    expect(created.statusCode).toBe(200);
    const documentId = (created.json() as { documentId: string }).documentId;
    const exported = await app.inject({
      method: 'POST',
      url: `${OFFICE}/tools/export`,
      headers: { ...AUTHED, 'idempotency-key': 'export-word-http' },
      payload: { input: { documentId, targetVersion: 1 } }
    });
    expect(exported.statusCode).toBe(200);
    const receipt = exported.json() as { attachmentId: string; name: string };
    expect(receipt.attachmentId).toMatch(/^office-export-[0-9a-f]{40}$/);
    expect(receipt.name).toBe('HTTP Word Export.docx');
    const download = await app.inject({
      method: 'GET',
      url: `/api/self/v1/agent-attachments/download?attachmentId=${receipt.attachmentId}`,
      headers: AUTHED
    });
    expect(download.statusCode).toBe(200);
    expect(download.rawPayload.subarray(0, 2).toString()).toBe('PK');
  });

  it('refuses a mutation without an idempotency key', async () => {
    const app = await officeApp();
    const response = await app.inject({
      method: 'POST',
      url: `${OFFICE}/tools/create`,
      headers: AUTHED,
      payload: { input: { title: 'no key' } }
    });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ code: 'invalid_request' });
  });

  it('carries a sanitized cause on a 5xx export failure and heals on retry (E-05)', async () => {
    const host = new ComputeHost();
    cleanup.push(async () => {
      await host.dispose();
    });
    let failing = true;
    const compute = (job: ComputeJob, signal?: AbortSignal): ReturnType<ComputeHost['run']> => {
      if (failing && job.operation === 'export-pdf') {
        throw new KernelComputeError(
          'ENOSPC',
          "ENOSPC: no space left on device, write '/var/folders/9x/T/office-export-pdf' EIO 28"
        );
      }
      return host.run(job, signal);
    };
    const app = await officeApp(memoryDocumentAttachments(), undefined, undefined, compute);
    const created = await app.inject({
      method: 'POST',
      url: `${OFFICE}/tools/create`,
      headers: { ...AUTHED, 'idempotency-key': 'create-e05-http' },
      payload: { input: { title: 'E-05 HTTP', format: 'docx', theme: 'report' } }
    });
    expect(created.statusCode).toBe(200);
    const documentId = (created.json() as { documentId: string }).documentId;

    const failed = await app.inject({
      method: 'POST',
      url: `${OFFICE}/tools/export`,
      headers: { ...AUTHED, 'idempotency-key': 'export-e05-http-fail' },
      payload: { input: { documentId, targetVersion: 1, targetFormat: 'pdf' } }
    });
    expect(failed.statusCode).toBe(503);
    // 5xx carries the sanitized class-level cause additively; no machine path.
    expect(failed.json()).toEqual({
      code: 'compute_unavailable',
      message: 'office: export failed: no space left on the target storage'
    });
    expect(JSON.stringify(failed.json())).not.toMatch(/\/var\/folders/);

    failing = false;
    const healed = await app.inject({
      method: 'POST',
      url: `${OFFICE}/tools/export`,
      headers: { ...AUTHED, 'idempotency-key': 'export-e05-http-heal' },
      payload: { input: { documentId, targetVersion: 1, targetFormat: 'pdf' } }
    });
    expect(healed.statusCode).toBe(200);
    expect((healed.json() as { attachmentId: string }).attachmentId).toMatch(
      /^office-export-[0-9a-f]{40}$/
    );
  });

  it('exports PDF with D-05 options, and an out-of-range range is a 4xx (D-05)', async () => {
    const app = await officeApp();
    const created = await app.inject({
      method: 'POST',
      url: `${OFFICE}/tools/create`,
      headers: { ...AUTHED, 'idempotency-key': 'create-d05-http' },
      payload: { input: { title: 'HTTP 选项导出', format: 'docx', theme: 'report' } }
    });
    expect(created.statusCode).toBe(200);
    const documentId = (created.json() as { documentId: string }).documentId;
    const exported = await app.inject({
      method: 'POST',
      url: `${OFFICE}/tools/export`,
      headers: { ...AUTHED, 'idempotency-key': 'export-d05-http-land' },
      payload: {
        input: {
          documentId,
          targetVersion: 1,
          targetFormat: 'pdf',
          options: { orientation: 'landscape', pageRange: { from: 1, to: 1 } }
        }
      }
    });
    expect(exported.statusCode).toBe(200);
    // The receipt echoes the options as applied so the client can show them;
    // the legacy envelope carries service extras under `result`.
    const receipt = exported.json() as {
      attachmentId: string;
      result: { pdf: Record<string, unknown> };
    };
    expect(receipt.attachmentId).toMatch(/^office-export-[0-9a-f]{40}$/);
    expect(receipt.result.pdf['pdfOptions']).toEqual({
      orientation: 'landscape',
      pageRange: { from: 1, to: 1, total: 1 }
    });
    // A range beyond the document is the requester's mistake, not an outage.
    const refused = await app.inject({
      method: 'POST',
      url: `${OFFICE}/tools/export`,
      headers: { ...AUTHED, 'idempotency-key': 'export-d05-http-refuse' },
      payload: {
        input: {
          documentId,
          targetVersion: 1,
          targetFormat: 'pdf',
          options: { pageRange: { from: 9, to: 9 } }
        }
      }
    });
    expect(refused.statusCode).toBe(400);
    expect(refused.json().code).toBe('invalid_request');
  });

  it('serves a batch export as one zip with its manifest at the envelope root (E-06)', async () => {
    const app = await officeApp();
    const first = await app.inject({
      method: 'POST',
      url: `${OFFICE}/tools/create`,
      headers: { ...AUTHED, 'idempotency-key': 'create-e06-http-a' },
      payload: { input: { title: '批量 HTTP 甲', format: 'docx', theme: 'report' } }
    });
    const second = await app.inject({
      method: 'POST',
      url: `${OFFICE}/tools/create`,
      headers: { ...AUTHED, 'idempotency-key': 'create-e06-http-b' },
      payload: { input: { title: '批量 HTTP 乙' } }
    });
    expect(first.statusCode).toBe(200);
    expect(second.statusCode).toBe(200);

    const batched = await app.inject({
      method: 'POST',
      url: `${OFFICE}/tools/exportbatch`,
      headers: { ...AUTHED, 'idempotency-key': 'exportbatch-e06-http' },
      payload: {
        input: {
          items: [
            { documentId: (first.json() as { documentId: string }).documentId, targetVersion: 1 },
            {
              documentId: (second.json() as { documentId: string }).documentId,
              targetFormat: 'pdf'
            },
            { documentId: 'missing-over-http' }
          ]
        }
      }
    });
    expect(batched.statusCode).toBe(200);
    const receipt = batched.json() as {
      attachmentId: string;
      name: string;
      result: {
        mediaType: string;
        sizeBytes: number;
        batch: {
          requested: number;
          exported: number;
          failed: number;
          items: Array<Record<string, unknown>>;
        };
      };
    };
    // The HTTP envelope hoists the download controls to the root (the editor
    // contract) and nests the full batch manifest under result.
    expect(receipt.attachmentId).toMatch(/^office-export-batch-[0-9a-f]{40}$/);
    expect(receipt.name).toBe('批量导出-2-3.zip');
    expect(receipt.result.mediaType).toBe('application/zip');
    expect(receipt.result.sizeBytes).toBeGreaterThan(0);
    expect(receipt.result.batch.requested).toBe(3);
    expect(receipt.result.batch.exported).toBe(2);
    expect(receipt.result.batch.failed).toBe(1);
    expect(receipt.result.batch.items.find((item) => item['status'] === 'failed')!['code']).toBe(
      'not_found'
    );

    const download = await app.inject({
      method: 'GET',
      url: `/api/self/v1/agent-attachments/download?attachmentId=${receipt.attachmentId}`,
      headers: AUTHED
    });
    expect(download.statusCode).toBe(200);
    expect(download.rawPayload.subarray(0, 2).toString()).toBe('PK');
    expect(download.headers['content-type']).toContain('application/zip');
  });

  it('publishes render preview bytes and serves them on the agent-attachments download', async () => {
    const app = await officeApp();
    const created = await app.inject({
      method: 'POST',
      url: `${OFFICE}/tools/create`,
      headers: { ...AUTHED, 'idempotency-key': 'create-preview-1' },
      payload: { input: { title: 'Preview deck', theme: 'business' } }
    });
    expect(created.statusCode).toBe(200);
    const documentId = (created.json() as { documentId: string }).documentId;

    const rendered = await app.inject({
      method: 'POST',
      url: `${OFFICE}/tools/render`,
      headers: AUTHED,
      payload: { input: { documentId } }
    });
    expect(rendered.statusCode).toBe(200);
    const body = rendered.json() as {
      result?: {
        svg?: string;
        preview?: {
          attachmentId: string;
          mediaType: string;
          sizeBytes: number;
          digest: string;
        };
      };
    };
    const preview = body.result?.preview;
    expect(preview?.mediaType).toBe('image/svg+xml');
    expect(preview?.attachmentId).toMatch(/^document-preview-[0-9a-f]{40}$/);
    expect(preview?.digest).toMatch(/^[0-9a-f]{64}$/);
    expect(typeof preview?.sizeBytes).toBe('number');
    expect((preview?.sizeBytes ?? 0) > 0).toBe(true);

    const download = await app.inject({
      method: 'GET',
      url: `/api/self/v1/agent-attachments/download?attachmentId=${preview!.attachmentId}`,
      headers: AUTHED
    });
    expect(download.statusCode).toBe(200);
    expect(download.headers['content-type']).toMatch(/image\/svg\+xml/);
    expect(download.rawPayload.length).toBe(preview!.sizeBytes);
    expect(createHash('sha256').update(download.rawPayload).digest('hex')).toBe(preview!.digest);
    expect(download.payload).toMatch(/<svg/);
    expect(body.result?.svg).toMatch(/<svg/);
  });

  it('answers 401/404/503 honestly on the preview download route', async () => {
    const available = await officeApp();
    const unauth = await available.inject({
      method: 'GET',
      url: '/api/self/v1/agent-attachments/download?attachmentId=document-preview-abc'
    });
    expect(unauth.statusCode).toBe(401);

    const missing = await available.inject({
      method: 'GET',
      url: '/api/self/v1/agent-attachments/download?attachmentId=document-preview-missing',
      headers: AUTHED
    });
    expect(missing.statusCode).toBe(404);

    const unavailable = await officeApp(null);
    const none = await unavailable.inject({
      method: 'GET',
      url: '/api/self/v1/agent-attachments/download?attachmentId=document-preview-abc',
      headers: AUTHED
    });
    expect(none.statusCode).toBe(503);
    expect(none.json()).toMatchObject({ error: { code: 'agent_attachment_unavailable' } });
  });
});

describe('agent attachment text window (G5 pinned reads)', () => {
  // G5 recovery contract: a refresh resumes the read on the SAME content
  // digest and parse version. The server half is enforcement — a pinned read
  // whose version changed fails honestly (409, typed code) instead of
  // splicing a different version into the same paged stream.
  const ACTOR: DocumentActor = { tenantId: 'tenant-1', userId: 'user-1' };
  const TEXT_URL = '/api/self/v1/agent-attachments/text';
  const sha = (value: string | Buffer): string =>
    `sha256:${createHash('sha256').update(value).digest('hex')}`;

  async function seed(
    files: DocumentAttachments,
    id: string,
    mediaType: string,
    content: Buffer
  ): Promise<void> {
    await files.publish(ACTOR, { id, name: `${id}.bin`, mediaType, content });
  }

  function windowUrl(
    attachmentId: string,
    pins: { contentDigest?: string; parseDigest?: string },
    offset: number,
    limit: number
  ): string {
    const params = new URLSearchParams({
      attachmentId,
      offset: String(offset),
      limit: String(limit)
    });
    if (pins.contentDigest) params.set('contentDigest', pins.contentDigest);
    if (pins.parseDigest) params.set('parseDigest', pins.parseDigest);
    return `${TEXT_URL}?${params.toString()}`;
  }

  it('pages an unpinned read and echoes the digests the caller may pin', async () => {
    const files = memoryDocumentAttachments();
    const app = await officeApp(files);
    const text = '0123456789abcdefghij';
    await seed(files, 'atch-window-1', 'text/plain', Buffer.from(text, 'utf8'));

    const first = await app.inject({
      method: 'GET',
      url: windowUrl('atch-window-1', {}, 0, 10),
      headers: AUTHED
    });
    expect(first.statusCode, first.body).toBe(200);
    const w1 = first.json() as {
      contentDigest: string;
      parseDigest: string;
      offset: number;
      nextOffset: number;
      content: string;
      sourceTruncated: boolean;
    };
    expect(w1).toMatchObject({ offset: 0, nextOffset: 10, content: '0123456789' });
    expect(w1.contentDigest).toBe(sha(text));
    expect(w1.parseDigest).toBe(sha(text));

    const second = await app.inject({
      method: 'GET',
      url: windowUrl('atch-window-1', w1, 10, 10),
      headers: AUTHED
    });
    expect(second.statusCode, second.body).toBe(200);
    expect(second.json()).toMatchObject({ offset: 10, nextOffset: 0, content: 'abcdefghij' });
  });

  it('refuses a pinned read whose content changed; an unpinned read stays open', async () => {
    const files = memoryDocumentAttachments();
    const app = await officeApp(files);
    const original = 'original attachment body';
    await seed(files, 'atch-window-2', 'text/plain', Buffer.from(original, 'utf8'));
    const pinned = await app.inject({
      method: 'GET',
      url: windowUrl('atch-window-2', {}, 0, 20000),
      headers: AUTHED
    });
    expect(pinned.statusCode, pinned.body).toBe(200);
    const pins = pinned.json() as { contentDigest: string; parseDigest: string };

    // Republishing the same id simulates changed content underneath the pin.
    await seed(files, 'atch-window-2', 'text/plain', Buffer.from('replaced body', 'utf8'));
    const stale = await app.inject({
      method: 'GET',
      url: windowUrl('atch-window-2', pins, 0, 20000),
      headers: AUTHED
    });
    expect(stale.statusCode, stale.body).toBe(409);
    expect(stale.json()).toMatchObject({ error: { code: 'attachment_content_changed' } });
    expect(typeof (stale.json() as { error: { requestId?: unknown } }).error.requestId).toBe(
      'string'
    );

    // The honest affordance: drop the pin, read the current version.
    const fresh = await app.inject({
      method: 'GET',
      url: windowUrl('atch-window-2', {}, 0, 20000),
      headers: AUTHED
    });
    expect(fresh.statusCode, fresh.body).toBe(200);
    expect((fresh.json() as { contentDigest: string }).contentDigest).toBe(sha('replaced body'));
  });

  it('refuses a pinned read whose parse version changed while bytes stayed identical', async () => {
    let parsedText = '第一版解析';
    const files = memoryDocumentAttachments();
    const app = await officeApp(files, undefined, async () => ({
      text: parsedText,
      truncated: false,
      parserVersion: 'office-inspect-v2' as const,
      contentDigest: 'sha256:computed-by-route',
      parseDigest: 'sha256:computed-by-route'
    }));
    const bytes = Buffer.from('%PDF-1.4 stable bytes');
    await seed(files, 'atch-window-3', 'application/pdf', bytes);

    const first = await app.inject({
      method: 'GET',
      url: windowUrl('atch-window-3', {}, 0, 20000),
      headers: AUTHED
    });
    expect(first.statusCode, first.body).toBe(200);
    const pins = first.json() as { contentDigest: string; parseDigest: string };
    expect(pins.contentDigest).toBe(sha(bytes));
    expect(pins.parseDigest).toBe(sha(parsedText));

    // Same bytes, new extraction — only the parse digest moves.
    parsedText = '第二版解析';
    const stale = await app.inject({
      method: 'GET',
      url: windowUrl('atch-window-3', { parseDigest: pins.parseDigest }, 0, 20000),
      headers: AUTHED
    });
    expect(stale.statusCode, stale.body).toBe(409);
    expect(stale.json()).toMatchObject({ error: { code: 'attachment_parse_changed' } });

    const fresh = await app.inject({
      method: 'GET',
      url: windowUrl('atch-window-3', {}, 0, 20000),
      headers: AUTHED
    });
    expect(fresh.statusCode, fresh.body).toBe(200);
    expect((fresh.json() as { parseDigest: string }).parseDigest).toBe(sha(parsedText));
  });
});

describe('binary attachment parsing through the Office host', () => {
  it('settles real Office bytes through detail and returns the same digest-bound text', async () => {
    const files = memoryDocumentAttachments();
    const actor = { tenantId: 'tenant-1', userId: 'user-1' };
    const bytes = Buffer.from(new DocxFormatEngine().create('Attachment source', '').document);
    await files.publish(actor, {
      id: 'binary-source',
      name: 'source.docx',
      mediaType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      content: bytes
    });
    const root = new Context();
    const fiber = root.plugin(
      createOfficePlugin({
        store: new InMemoryDocumentStore(),
        attachments: officeAttachmentsFromDocumentHost(files),
        installationAuthorizer: { authorize: async () => true }
      })
    );
    await fiber;
    cleanup.push(() => fiber.dispose());
    const app = await officeApp(files, undefined, (owner, id) =>
      root.office.extractAttachmentText(owner, id)
    );
    const detail = await app.inject({
      url: '/api/self/v1/agent-attachments/detail?attachmentId=binary-source',
      headers: AUTHED
    });
    expect(detail.statusCode).toBe(200);
    expect(detail.json()).toMatchObject({
      status: 'ready',
      preview: 'Attachment source',
      parserVersion: 'office-inspect-v2'
    });
    const text = await app.inject({
      url: '/api/self/v1/agent-attachments/text?attachmentId=binary-source&offset=0&limit=1000',
      headers: AUTHED
    });
    expect(text.json()).toMatchObject({
      parseStatus: 'ready',
      content: 'Attachment source',
      parseDigest: detail.json().parseDigest,
      contentDigest: detail.json().contentDigest
    });
    expect(
      (
        await app.inject({
          url: '/api/self/v1/agent-attachments/detail?attachmentId=binary-source'
        })
      ).statusCode
    ).toBe(401);
    await expect(
      root.office.extractAttachmentText({ ...actor, userId: 'other' }, 'binary-source')
    ).rejects.toMatchObject({ code: 'document_not_found' });
  });
});
