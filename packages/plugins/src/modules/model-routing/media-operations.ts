import {
  executionValueDigest,
  type RunRecord,
  type RunStore,
  type ModelContentPart
} from '@keeco/agent-runtime';
import type { DocumentAttachments } from '@keeco/document';
import type {
  ModelMediaReader,
  ModelOutputWriter,
  NativeModelCall,
  VideoGateway
} from '@keeco/model-gateway';
import type { NativeToolDispatchReference } from '@keeco/contracts';
import { modelOperationIds } from './tool-contract.js';

export interface ModelMediaRequest {
  model: string;
  protocol:
    | 'openai.images.generations'
    | 'openai.images.edits'
    | 'openai.images.variations'
    | 'openai.audio.speech'
    | 'openai.audio.transcriptions'
    | 'openai.audio.translations'
    | 'video.generations'
    | 'cohere.rerank';
  parameters: Record<string, unknown>;
  files?: Array<{
    field: 'file' | 'image' | 'image[]' | 'mask';
    attachmentId: string;
    digest: string;
    mediaType: string;
  }>;
}

/** Verify the sealed native dispatch before an attachment-backed model call. */
export async function requireBoundModelMediaCall(
  store: Pick<RunStore, 'getRun' | 'readNativeToolDispatch' | 'revalidateSessionRun'>,
  run: RunRecord,
  input: ModelMediaRequest,
  dispatch: { callId: string; native?: NativeToolDispatchReference } | undefined
) {
  const native = dispatch?.native;
  if (!native || native.runId !== run.id || native.callId !== `tool:${dispatch?.callId}`)
    throw new Error('file_media_dispatch_invalid');
  const live = await store.getRun(run.id);
  const observed = await store.readNativeToolDispatch?.(native);
  if (
    !live?.binding ||
    live.status !== 'running' ||
    live.barrier.active ||
    live.binding.closureDigest !== run.binding?.closureDigest ||
    live.leaseGeneration !== run.leaseGeneration ||
    observed?.capabilityId !== modelOperationIds.media ||
    executionValueDigest(observed.arguments) !== executionValueDigest(input) ||
    (live.input.sessionContext && !(await store.revalidateSessionRun?.(live.id))?.ok)
  )
    throw new Error('file_media_dispatch_invalid');
}

/** Exact operation routing, owned input files, and durable output files. */
export function createModelMediaOperation(
  call: NativeModelCall,
  attachments: DocumentAttachments,
  read: ModelMediaReader,
  write: ModelOutputWriter,
  validateInput?: (run: RunRecord, input: ModelMediaRequest) => Promise<void>,
  video?: VideoGateway
) {
  return async (
    run: RunRecord,
    input: ModelMediaRequest,
    signal?: AbortSignal
  ): Promise<Record<string, unknown>> => {
    await validateInput?.(run, input);
    const principal = run.input.principal;
    if (!principal || principal.subject.kind !== 'user')
      throw new Error('model_operation_user_required');
    const actor = {
      tenantId: principal.tenantId,
      userId: principal.subject.id,
      ...(principal.accountAuthentication
        ? { accountAuthentication: principal.accountAuthentication }
        : {})
    };
    if (input.protocol === 'video.generations') {
      if (!video) throw new Error('video_gateway_unavailable');
      if (input.files?.length) throw new Error('video_inline_image_required');
      const { action, jobId, requestKey, ...parameters } = input.parameters;
      if (action === 'get' || action === 'cancel') {
        if (typeof jobId !== 'string') throw new Error('video_job_id_required');
        const current = await video.get(actor, jobId);
        if (current.model !== input.model && current.modelCatalogId !== input.model)
          throw new Error('video_job_model_mismatch');
        return action === 'get' ? current : video.cancel(actor, jobId);
      }
      if (
        action !== 'create' ||
        typeof requestKey !== 'string' ||
        !/^[A-Za-z0-9_-]{1,64}$/.test(requestKey)
      )
        throw new Error('video_request_key_required');
      signal?.throwIfAborted();
      await validateInput?.(run, input);
      return video.create(actor, { ...parameters, model: input.model }, `${run.id}:${requestKey}`);
    }
    if (input.parameters['stream'] === true) throw new Error('model_tool_requires_settled_output');
    const multipart = [
      'openai.images.edits',
      'openai.images.variations',
      'openai.audio.transcriptions',
      'openai.audio.translations'
    ].includes(input.protocol);
    if (!multipart && input.files?.length)
      throw new Error('model_operation_does_not_accept_multipart');
    let body: Record<string, unknown> | FormData = { ...input.parameters };
    const references = (input.files ?? []).map((file) => ({
      ...file,
      kind: 'attachment' as const
    }));
    if (multipart) {
      const form = new FormData();
      for (const [key, value] of Object.entries(input.parameters))
        if (value !== undefined)
          form.append(key, typeof value === 'string' ? value : JSON.stringify(value));
      for (const file of references) {
        const source = await read(actor, file, signal);
        const stored = await attachments.read(actor, file.attachmentId);
        form.append(
          file.field,
          new Blob([new Uint8Array(Buffer.from(source.data, 'base64'))], {
            type: source.mediaType
          }),
          stored.name
        );
      }
      body = form;
    }
    const result = await call({
      ...actor,
      modelIdentifier: input.model,
      request: {
        protocol: input.protocol,
        body,
        ...(signal ? { signal } : {}),
        validateInput: async (currentSignal) => {
          await validateInput?.(run, input);
          for (const file of references) await read(actor, file, currentSignal);
          await validateInput?.(run, input);
        }
      }
    });
    const mime = result.headers['content-type'] ?? 'application/octet-stream';
    const media: ModelContentPart[] = [];
    let output: Record<string, unknown>;
    if (mime.includes('json')) {
      const value: unknown = await new Response(result.body).json();
      if (!value || typeof value !== 'object' || Array.isArray(value))
        throw new Error('invalid_model_operation_response');
      output = value as Record<string, unknown>;
      if (input.protocol.startsWith('openai.images.') && Array.isArray(output['data'])) {
        output = {
          ...output,
          data: output['data'].map((item: unknown) => {
            if (
              !item ||
              typeof item !== 'object' ||
              !('b64_json' in item) ||
              typeof item.b64_json !== 'string'
            )
              return item;
            const { b64_json, ...metadata } = item;
            const format = input.parameters['output_format'];
            media.push({
              type: 'image',
              source: {
                kind: 'inline',
                data: b64_json,
                mediaType: `image/${format === 'jpeg' ? 'jpeg' : format === 'webp' ? 'webp' : 'png'}`
              }
            });
            return { ...metadata, mediaIndex: media.length - 1 };
          })
        };
      }
    } else {
      const bytes = Buffer.from(await new Response(result.body).arrayBuffer());
      if (!bytes.length) throw new Error('empty_model_media_response');
      media.push({
        type: mime.startsWith('audio/') ? 'audio' : mime.startsWith('image/') ? 'image' : 'file',
        source: { kind: 'inline', mediaType: mime, data: bytes.toString('base64') }
      });
      output = { mediaType: mime, byteSize: bytes.length };
    }
    if (!media.length) return output;
    const stored = await write(
      actor,
      { content: null, toolCalls: [], contentParts: media },
      signal
    );
    return { ...output, modelContentParts: stored.contentParts };
  };
}
