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
import { ComputeHost, OfficeService } from '@keeco/office';
import { registerAgentAttachmentRoutes } from '../apps/api/src/agent-attachments.js';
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
  }
): Promise<FastifyInstance> {
  const computeHost = new ComputeHost();
  const service =
    attachments === null
      ? null
      : new OfficeService({
          store: new InMemoryDocumentStore(),
          attachments: officeAttachmentsFromDocumentHost(attachments),
          compute: (job, signal) => computeHost.run(job, signal),
          installationAuthorizer: firstPartyOfficeAuthorizer()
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
  registerAgentAttachmentRoutes(app, { attachments });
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
    expect(createdBody.documentId).toMatch(/^office-[0-9a-f]{40}$/);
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
    const source = created.json() as { documentId: string; format: string; name: string };
    expect(source).toMatchObject({ format: 'markdown', name: 'HTTP notes.md' });
    const edited = await app.inject({
      method: 'POST',
      url: `${canonical}/tools/transact`,
      headers: { ...AUTHED, 'idempotency-key': 'edit-source-http' },
      payload: {
        input: {
          documentId: source.documentId,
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
