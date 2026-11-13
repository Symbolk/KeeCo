import { z } from 'zod';
import { newEntityId } from '@keeco/ids';
import type { ModelGenerateRequest, ModelResponse } from '@keeco/agent-protocol';
import { SafeWebTransport } from '@keeco/websearch';
import type {
  ApplicationEngineCall,
  ApplicationEngineRegistration
} from './application-engine-bridge.js';

/** Diagnostics retain a code, never provider bodies, credentials or source HTML. */
export function applicationHostErrorCode(error: unknown): string {
  if (!(error instanceof Error)) return 'unknown';
  const candidate = 'code' in error ? error.code : error.message.split(':', 1)[0];
  return typeof candidate === 'string' && /^[a-zA-Z0-9_.-]{1,100}$/.test(candidate)
    ? candidate
    : error.name;
}

const text = z.string().max(100000);
const toolCall = z.object({
  id: z.string().min(1).max(200),
  type: z.literal('function').optional(),
  function: z.object({ name: z.string().min(1).max(100), arguments: text })
});
const chat = z.strictObject({
  messages: z
    .array(
      z.object({
        role: z.enum(['system', 'user', 'assistant', 'tool']),
        content: text.nullable().optional(),
        tool_call_id: z.string().max(200).optional(),
        tool_calls: z.array(toolCall).max(12).optional(),
        reasoning_content: text.optional()
      })
    )
    .min(1)
    .max(64),
  max_tokens: z.number().int().min(1).max(8192),
  tools: z
    .array(
      z.object({
        type: z.literal('function'),
        function: z.object({
          name: z.string().min(1).max(100),
          description: z.string().max(4000),
          parameters: z.record(z.string(), z.unknown())
        })
      })
    )
    .max(12)
    .optional(),
  tool_choice: z.enum(['auto', 'none']).optional()
});

/** Wire conversion only: model selection and credentials are never accepted from the app. */
export function applicationModelRequest(value: unknown): ModelGenerateRequest {
  const input = chat.parse(value);
  return {
    transcript: input.messages
      .filter((m) => m.role !== 'system')
      .map((m) => ({
        role: m.role as 'user' | 'assistant' | 'tool',
        content: m.content ?? '',
        ...(m.tool_call_id ? { toolCallId: m.tool_call_id } : {}),
        ...(m.tool_calls
          ? {
              toolCalls: m.tool_calls.map((c) => ({
                id: c.id,
                name: c.function.name,
                arguments: c.function.arguments
              }))
            }
          : {}),
        ...(m.reasoning_content ? { reasoning: m.reasoning_content } : {})
      })),
    instructions: input.messages.filter((m) => m.role === 'system').map((m) => m.content ?? ''),
    tools:
      input.tool_choice === 'none'
        ? []
        : (input.tools ?? []).map((t) => ({
            id: t.function.name,
            description: t.function.description,
            inputSchema: t.function.parameters
          })),
    stream: false,
    // The host's configured output capacity applies. Upstream max_tokens is a
    // validated hint, not evidence of a provider input count. The governed
    // gateway independently reserves and enforces any parent goal budget.
    auditRequestId: newEntityId()
  };
}

export function createApplicationHostCapabilities(options: {
  input: ApplicationEngineCall;
  registration: ApplicationEngineRegistration;
  network: SafeWebTransport;
  guard<T>(work: () => Promise<T>): Promise<T>;
  model(
    request: ModelGenerateRequest
  ): Promise<Partial<Pick<ModelResponse, 'content' | 'toolCalls' | 'reasoning'>>>;
  onError?(operation: string, error: unknown): void;
  onOperation?(operation: string, phase: 'start' | 'end', elapsedMs: number): void;
  progress?(value: { stage: string; message: string }): Promise<void>;
  deliver?(value: {
    title: string;
    text: string;
    artifactId: string;
    evidenceId?: string | undefined;
    partial: boolean;
    mediaType?: string;
  }): Promise<void>;
  artifactContext?(): Promise<unknown>;
  readArtifact?(id: string): Promise<unknown>;
  speech?(value: unknown): Promise<unknown>;
  publish(input: {
    name: string;
    mime: string;
    data: Buffer;
  }): Promise<{ id: string; mime: string }>;
  projectSource?(value: unknown): Promise<unknown>;
  validateApplication?(value: unknown): Promise<unknown>;
  installApplication?(value: unknown): Promise<unknown>;
}) {
  const { input, registration } = options;
  let modelCalls = 0,
    speechCalls = 0,
    networkCalls = 0,
    artifactCalls = 0,
    totalBytes = 0,
    artifactBytes = 0;
  const allowed = new Set(registration.capabilities ?? []);
  const published = new Map<string, { name: string; mime: string; data: Buffer }>();
  let delivered = false;
  const validateUrl = (value: string) => {
    const url = new URL(value);
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      (url.port && url.port !== '443') ||
      !registration.networkHosts?.includes(url.hostname)
    )
      throw new Error('app_host_network_scope_denied');
  };
  return {
    async call(operation: string, value: unknown): Promise<unknown> {
      const started = performance.now();
      options.onOperation?.(operation, 'start', 0);
      try {
        await input.assertCurrent();
        input.signal.throwIfAborted();
        if (operation === 'capabilities') return [...allowed];
        if (!allowed.has(operation)) throw new Error('app_host_capability_unavailable');
        return await options
          .guard(async () => {
            if (operation === 'artifacts.context' && options.artifactContext) {
              z.strictObject({}).parse(value);
              return options.artifactContext();
            }
            if (operation === 'artifacts.read' && options.readArtifact)
              return options.readArtifact(z.strictObject({ id: z.uuidv7() }).parse(value).id);
            if (operation === 'speech.synthesize' && options.speech) {
              if (++speechCalls > 1) throw new Error('app_host_speech_budget_exhausted');
              return options.speech(value);
            }
            if (operation === 'artifacts.deliver' && options.deliver) {
              const delivery = z
                .strictObject({
                  artifactId: z.uuidv7(),
                  evidenceId: z.uuidv7().optional(),
                  title: z.string().min(1).max(200),
                  partial: z.boolean().default(false)
                })
                .parse(value);
              const artifact = published.get(delivery.artifactId);
              const evidence = delivery.evidenceId ? published.get(delivery.evidenceId) : undefined;
              if (
                delivered ||
                !artifact ||
                !['text/markdown', 'video/mp4'].includes(artifact.mime) ||
                (artifact.mime === 'text/markdown' && artifact.data.length > 100000) ||
                (delivery.evidenceId && evidence?.mime !== 'application/json')
              )
                throw new Error('app_host_delivery_invalid');
              const link = (id: string) => `/api/v1/agent-attachments/download?attachmentId=${id}`;
              const text =
                (artifact.mime === 'video/mp4'
                  ? '视频已生成，包含配音和字幕。'
                  : artifact.data.toString('utf8')) +
                `\n\n[${artifact.mime === 'video/mp4' ? '下载视频' : '下载简报'}](${link(delivery.artifactId)})` +
                (delivery.evidenceId ? ` · [来源证据](${link(delivery.evidenceId)})` : '');
              await options.deliver({
                ...delivery,
                text,
                ...(artifact.mime === 'video/mp4' ? { mediaType: artifact.mime } : {})
              });
              delivered = true;
              return { delivered: true };
            }
            if (operation === 'progress.report' && options.progress) {
              const progress = z
                .strictObject({
                  stage: z.enum(['discover', 'fetch', 'analyze', 'images', 'deliver', 'failed']),
                  message: z.string().min(1).max(240)
                })
                .parse(value);
              await options.progress(progress);
              return null;
            }
            if (operation === 'ids.allocate') return newEntityId();
            if (operation === 'projects.source' && options.projectSource)
              return options.projectSource(value);
            if (operation === 'applications.validate' && options.validateApplication)
              return options.validateApplication(value);
            if (operation === 'applications.install' && options.installApplication)
              return options.installApplication(value);
            if (operation === 'model.chat') {
              if (++modelCalls > 8) throw new Error('app_host_model_budget_exhausted');
              const request = applicationModelRequest(value);
              const configuredTimeout = Number(registration.configuration.modelTimeoutMs);
              const modelSignal =
                Number.isInteger(configuredTimeout) &&
                configuredTimeout >= 1000 &&
                configuredTimeout <= 120000
                  ? AbortSignal.any([input.signal, AbortSignal.timeout(configuredTimeout)])
                  : input.signal;
              const result = await options.model({
                ...request,
                signal: modelSignal,
                beforeDispatch: input.assertCurrent,
                beforeInferenceDispatch: input.assertCurrent
              });
              await input.assertCurrent();
              return {
                role: 'assistant',
                content: result.content ?? null,
                ...(result.reasoning ? { reasoning_content: result.reasoning } : {}),
                ...(result.toolCalls?.length
                  ? {
                      tool_calls: result.toolCalls.map((c) => ({
                        id: c.id,
                        type: 'function',
                        function: { name: c.name, arguments: c.arguments }
                      }))
                    }
                  : {})
              };
            }
            if (operation === 'network.request') {
              const request = z
                .strictObject({
                  url: z.string().max(8192),
                  limit: z.number().int().min(1).max(4000000)
                })
                .parse(value);
              if (++networkCalls > 80) throw new Error('app_host_network_budget_exhausted');
              validateUrl(request.url);
              const result = await options.network.request({
                ...request,
                tenantId: input.invocation.principal.tenantId,
                signal: AbortSignal.any([input.signal, AbortSignal.timeout(15000)]),
                authorizeUrl: validateUrl,
                purpose: 'fetch',
                allowTruncation: false,
                manualRedirects: true,
                policy: async () => {
                  await input.assertCurrent();
                  return { internetBlacklist: [], internalWhitelist: [] };
                }
              });
              await result.revalidate();
              totalBytes += result.body.length;
              if (totalBytes > 24000000) throw new Error('app_host_network_budget_exhausted');
              return {
                url: result.finalUrl,
                status: result.statusCode,
                contentType: result.contentType,
                location: result.location ?? null,
                body: result.body.toString('base64')
              };
            }
            if (operation === 'artifacts.write') {
              const artifact = z
                .strictObject({
                  name: z
                    .string()
                    .min(1)
                    .max(200)
                    .refine(
                      (value) =>
                        !value.includes('/') &&
                        !value.includes('\\') &&
                        !Array.from(value).some((c) => c.charCodeAt(0) < 32)
                    ),
                  mime: z.enum([
                    'text/markdown',
                    'application/json',
                    'image/jpeg',
                    'image/png',
                    'image/webp',
                    'video/mp4'
                  ]),
                  body: z
                    .string()
                    .min(1)
                    .max(86000000)
                    .regex(/^[A-Za-z0-9+/]*={0,2}$/)
                })
                .parse(value);
              if (++artifactCalls > 16) throw new Error('app_host_artifact_budget_exhausted');
              const data = Buffer.from(artifact.body, 'base64');
              artifactBytes += data.length;
              if (
                !data.length ||
                artifactBytes > 80000000 ||
                data.length > (artifact.mime === 'video/mp4' ? 64000000 : 4000000) ||
                (artifact.mime === 'video/mp4' && data.subarray(4, 8).toString() !== 'ftyp') ||
                data.toString('base64') !== artifact.body
              )
                throw new Error('app_host_artifact_invalid');
              const result = await options.publish({
                name: artifact.name,
                mime: artifact.mime,
                data
              });
              if (['text/markdown', 'application/json', 'video/mp4'].includes(artifact.mime))
                published.set(result.id, { name: artifact.name, mime: artifact.mime, data });
              return result;
            }
            throw new Error('app_host_capability_unavailable');
          })
          .catch((error) => {
            options.onError?.(operation, error);
            throw error;
          });
      } finally {
        options.onOperation?.(operation, 'end', Math.round(performance.now() - started));
      }
    }
  };
}
