import { createHash } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest, RouteHandlerMethod } from 'fastify';
import {
  DocumentError,
  MAX_DOCUMENT_BYTES,
  validId,
  type DocumentActor,
  type DocumentAttachment,
  type DocumentAttachments
} from '@keeco/document';

/**
 * Agent attachment surface — upload (multipart), metadata, text window and
 * parse retry over the P13 artifact plane (DocumentHostAttachments port).
 * Text extraction runs inline for text-based media types (status 'ready');
 * binary formats (PDF/Office) answer the honest 'pending' status until the
 * P14 parsing adapters are composed — never a fabricated extraction.
 */

export interface AgentAttachmentRouteOptions {
  attachments: DocumentAttachments | null;
}

const ERROR_STATUS: Record<string, number> = {
  document_invalid: 400,
  document_not_found: 404,
  document_idempotency_conflict: 409
};

const TEXT_MEDIA_PREFIXES = ['text/'];
const TEXT_MEDIA_TYPES = new Set(['application/json']);

function fail(
  reply: FastifyReply,
  request: FastifyRequest,
  status: number,
  code: string,
  message: string
): FastifyReply {
  return reply
    .code(status)
    .header('cache-control', 'no-store')
    .send({ error: { code, message, requestId: request.id } });
}

function actorOf(request: FastifyRequest): DocumentActor | null {
  const principal = request.sessionPrincipal;
  if (!principal || principal.user.tenantId === '' || principal.user.id === '') return null;
  return { tenantId: principal.user.tenantId, userId: principal.user.id };
}

function isTextual(mediaType: string): boolean {
  const base = mediaType.split(';', 2)[0]!.trim().toLowerCase();
  return TEXT_MEDIA_PREFIXES.some((p) => base.startsWith(p)) || TEXT_MEDIA_TYPES.has(base);
}

function attachmentView(attachment: DocumentAttachment): Record<string, unknown> {
  const content = attachment.content;
  const contentDigest = `sha256:${createHash('sha256').update(content).digest('hex')}`;
  const textual = isTextual(attachment.mediaType);
  const text = textual ? content.toString('utf8') : '';
  const extractedCharacters = textual ? text.length : 0;
  const parseDigest = textual ? `sha256:${createHash('sha256').update(text).digest('hex')}` : '';
  return {
    id: attachment.id,
    name: attachment.name,
    mediaType: attachment.mediaType,
    sizeBytes: content.length,
    contentDigest,
    ...(parseDigest !== '' ? { parseDigest } : {}),
    storedCharacters: textual ? text.length : 0,
    extractedCharacters,
    truncated: false,
    status: textual ? 'ready' : 'pending',
    ...(textual ? { preview: text.length > 200 ? `${text.slice(0, 200)}…` : text } : {}),
    createdAt: new Date().toISOString()
  };
}

function textWindow(
  attachment: DocumentAttachment,
  offset: number,
  limit: number
): Record<string, unknown> {
  const text = isTextual(attachment.mediaType) ? attachment.content.toString('utf8') : '';
  const contentDigest = `sha256:${createHash('sha256').update(attachment.content).digest('hex')}`;
  const parseDigest = `sha256:${createHash('sha256').update(text).digest('hex')}`;
  const slice = text.slice(offset, offset + limit);
  const nextOffset = offset + slice.length;
  return {
    id: attachment.id,
    contentDigest,
    parseDigest,
    parseStatus: isTextual(attachment.mediaType) ? 'ready' : 'pending',
    extractedCharacters: text.length,
    storedCharacters: text.length,
    sourceTruncated: false,
    offset,
    nextOffset: nextOffset < text.length ? nextOffset : 0,
    content: slice
  };
}

export function registerAgentAttachmentRoutes(
  app: FastifyInstance,
  options: AgentAttachmentRouteOptions
): void {
  const { attachments } = options;

  // The multipart/form-data parser is registered once in the knowledge
  // module (document uploads share the same 30 MiB body limit); registering
  // it here too would fail with FST_ERR_CTP_ALREADY_PRESENT.

  const readAttachment = async (
    actor: DocumentActor,
    attachmentId: string
  ): Promise<DocumentAttachment | null> => {
    if (attachments === null) return null;
    try {
      return await attachments.read(actor, attachmentId);
    } catch (error) {
      if (error instanceof DocumentError && error.code === 'document_not_found') return null;
      throw error;
    }
  };

  const upload: RouteHandlerMethod = async (request, reply) => {
    const actor = actorOf(request);
    if (actor === null) return fail(reply, request, 401, 'unauthorized', 'unauthorized');
    if (attachments === null) {
      return fail(
        reply,
        request,
        503,
        'agent_attachment_unavailable',
        'Agent attachments require the Document attachment plane.'
      );
    }
    const raw = request.body;
    if (!Buffer.isBuffer(raw)) {
      return fail(reply, request, 400, 'invalid_request', 'A multipart file body is required.');
    }
    const contentType = String(request.headers['content-type'] ?? '');
    let form: FormData;
    try {
      form = await new Response(new Uint8Array(raw), {
        headers: { 'content-type': contentType }
      }).formData();
    } catch {
      return fail(reply, request, 400, 'invalid_request', 'The upload body is invalid.');
    }
    const file = form.get('file');
    if (!(file instanceof File)) {
      return fail(reply, request, 400, 'invalid_request', 'A file field is required.');
    }
    if (file.size === 0 || file.size > MAX_DOCUMENT_BYTES) {
      return fail(
        reply,
        request,
        400,
        'invalid_request',
        'The file is empty or exceeds the attachment size limit.'
      );
    }
    const content = Buffer.from(await file.arrayBuffer());
    const id = `atch_${createHash('sha256')
      .update(
        JSON.stringify([
          actor.tenantId,
          actor.userId,
          file.name,
          file.type || 'application/octet-stream',
          createHash('sha256').update(content).digest('hex')
        ])
      )
      .digest('hex')}`;
    const published = await attachments.publish(actor, {
      id,
      name: file.name,
      mediaType: file.type || 'application/octet-stream',
      content
    });
    // publish() persists the bytes and returns the record WITHOUT the content
    // (like the Document port's other writers) — the response view digests
    // the uploaded buffer, not the empty echo.
    return reply.code(201).send(attachmentView({ ...published, content }));
  };

  const detail: RouteHandlerMethod = async (request, reply) => {
    const actor = actorOf(request);
    if (actor === null) return fail(reply, request, 401, 'unauthorized', 'unauthorized');
    const attachmentId = String((request.query as { attachmentId?: unknown }).attachmentId ?? '');
    if (!validId(attachmentId)) {
      return fail(reply, request, 400, 'invalid_request', 'attachmentId is required');
    }
    const attachment = await readAttachment(actor, attachmentId);
    if (attachment === null) {
      if (attachments === null) {
        return fail(
          reply,
          request,
          503,
          'agent_attachment_unavailable',
          'Agent attachments require the Document attachment plane.'
        );
      }
      return fail(reply, request, 404, 'document_not_found', 'Attachment not found.');
    }
    return reply.header('cache-control', 'no-store').send(attachmentView(attachment));
  };

  const textContent: RouteHandlerMethod = async (request, reply) => {
    const actor = actorOf(request);
    if (actor === null) return fail(reply, request, 401, 'unauthorized', 'unauthorized');
    const query = request.query as Record<string, string | undefined>;
    const attachmentId = String(query['attachmentId'] ?? '');
    if (!validId(attachmentId)) {
      return fail(reply, request, 400, 'invalid_request', 'attachmentId is required');
    }
    const attachment = await readAttachment(actor, attachmentId);
    if (attachment === null) {
      return fail(reply, request, 404, 'document_not_found', 'Attachment not found.');
    }
    if (!isTextual(attachment.mediaType)) {
      return fail(
        reply,
        request,
        503,
        'agent_attachment_parse_unavailable',
        'Text extraction for this media type requires the Document parsing adapters.'
      );
    }
    const offset = Math.max(0, Number.parseInt(query['offset'] ?? '0', 10) || 0);
    const limit = Math.min(
      50_000,
      Math.max(1, Number.parseInt(query['limit'] ?? '20000', 10) || 20_000)
    );
    return reply.header('cache-control', 'no-store').send(textWindow(attachment, offset, limit));
  };

  const retryParse: RouteHandlerMethod = async (request, reply) => {
    const actor = actorOf(request);
    if (actor === null) return fail(reply, request, 401, 'unauthorized', 'unauthorized');
    const attachmentId = String((request.query as { attachmentId?: unknown }).attachmentId ?? '');
    if (!validId(attachmentId)) {
      return fail(reply, request, 400, 'invalid_request', 'attachmentId is required');
    }
    const attachment = await readAttachment(actor, attachmentId);
    if (attachment === null) {
      return fail(reply, request, 404, 'document_not_found', 'Attachment not found.');
    }
    // Retry is idempotent for text types (extraction is deterministic);
    // binary formats honestly stay pending until P14 adapters land.
    return reply.send(attachmentView(attachment));
  };

  const download: RouteHandlerMethod = async (request, reply) => {
    const actor = actorOf(request);
    if (actor === null) {
      return fail(reply, request, 401, 'unauthorized', 'unauthorized');
    }
    if (attachments === null) {
      return fail(
        reply,
        request,
        503,
        'agent_attachment_unavailable',
        'Agent attachment download requires the Document attachment plane.'
      );
    }
    const attachmentId = String((request.query as { attachmentId?: unknown }).attachmentId ?? '');
    if (!validId(attachmentId)) {
      return fail(reply, request, 400, 'invalid_request', 'attachmentId is required');
    }
    try {
      const file = await attachments.read(actor, attachmentId);
      return reply
        .header('cache-control', 'no-store')
        .header('content-type', file.mediaType)
        .header('content-length', String(file.content.length))
        .send(file.content);
    } catch (error) {
      if (error instanceof DocumentError) {
        return fail(reply, request, ERROR_STATUS[error.code] ?? 500, error.code, error.message);
      }
      return fail(reply, request, 500, 'internal_error', 'Attachment download failed.');
    }
  };

  const uploadOptions = { bodyLimit: MAX_DOCUMENT_BYTES + 65536 };
  app.post('/api/v1/agent-attachments', uploadOptions, upload);
  app.post('/api/self/v1/agent-attachments', uploadOptions, upload);
  app.get('/api/v1/agent-attachments/detail', detail);
  app.get('/api/self/v1/agent-attachments/detail', detail);
  app.get('/api/v1/agent-attachments/text', textContent);
  app.get('/api/self/v1/agent-attachments/text', textContent);
  app.post('/api/v1/agent-attachments/parse/retry', retryParse);
  app.post('/api/self/v1/agent-attachments/parse/retry', retryParse);
  app.get('/api/v1/agent-attachments/download', download);
  app.get('/api/self/v1/agent-attachments/download', download);
}
