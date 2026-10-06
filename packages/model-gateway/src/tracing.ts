import { newEntityId } from '@keeco/ids';
import { isProviderHttpError } from '@keeco/agent-runtime';
import type { ModelClient, ModelGenerateRequest } from '@keeco/agent-runtime';

/**
 * Request-tracing wrapper (追踪板块): every model call writes its lifecycle
 * to the request_traces hot plane through the injected TraceSink — a `started`
 * record alongside the wire and exactly one settled record (succeeded /
 * failed / cancelled / truncated / refused) when the call settles, both
 * upserted by the caller-supplied requestId. Snapshots are honest metadata
 * summaries (message counts, roles, sizes), never fabricated payloads: the
 * hot plane stays lean so the rolling archiver can move it to cold storage.
 * Trace write failures are reported through onError and never alter model
 * semantics — the original result or error propagates unchanged.
 */

export type GatewayTraceStatus =
  'started' | 'succeeded' | 'failed' | 'cancelled' | 'truncated' | 'refused';

export interface GatewayTraceStageEvent {
  readonly stage: string;
  readonly status: string;
  readonly message?: string;
  readonly latencyMs: number;
  readonly at: string;
}

export interface GatewayTraceSpan {
  readonly traceId: string;
  readonly spanId: string;
  readonly parentSpanId?: string;
  readonly name: string;
  readonly kind: string;
  readonly status: string;
  readonly startedAt: string;
  readonly endedAt?: string;
  readonly durationMs: number;
  readonly attributes?: Record<string, unknown>;
  readonly errorReason?: string;
  readonly errorMessage?: string;
  readonly promptTokens?: number;
  readonly completionTokens?: number;
  readonly totalTokens?: number;
}

/** One write to the trace sink. `started` records carry completedAt = null. */
export interface GatewayTraceRecord {
  readonly requestId: string;
  readonly traceId: string;
  readonly tenantId: string;
  readonly userId: string;
  readonly status: GatewayTraceStatus;
  readonly stage: string;
  readonly statusCode: number;
  readonly errorReason: string | null;
  readonly errorMessage: string | null;
  readonly modelCatalogId: string | null;
  readonly providerId: string | null;
  readonly platformModel: string | null;
  readonly upstreamModel: string | null;
  readonly providerName: string | null;
  readonly protocol: string;
  readonly streaming: boolean;
  readonly callerType: string;
  readonly agentId: string | null;
  readonly promptTokens: number;
  readonly completionTokens: number;
  readonly totalTokens: number;
  readonly latencyMs: number;
  readonly firstChunkLatencyMs: number;
  readonly requestSummary: Record<string, unknown>;
  readonly responseSummary: Record<string, unknown>;
  readonly stageEvents: readonly GatewayTraceStageEvent[];
  readonly spans: readonly GatewayTraceSpan[];
  readonly startedAt: Date;
  readonly completedAt: Date | null;
}

/** Storage-side port: the application assembly binds it to PgTraceStore. */
export interface TraceSink {
  readonly write: (record: GatewayTraceRecord) => Promise<void>;
}

export interface TracedModelContext {
  readonly tenantId: string;
  readonly userId: string;
  /** Stable identity shared with usage metering (one per generate()). */
  readonly requestId: string;
  readonly modelCatalogId: string | null;
  readonly modelId: string;
  readonly upstreamModel: string | null;
  readonly providerId: string | null;
  readonly providerName: string | null;
  readonly protocol: string;
}

export interface TracedModelOptions {
  readonly sink: TraceSink;
  /** Trace write failures are reported here, never swallowed silently. */
  readonly onError?: ((message: string) => void) | undefined;
}

const ZERO_USAGE = { promptTokens: 0, completionTokens: 0, totalTokens: 0 } as const;

function statusOfError(error: unknown): { status: GatewayTraceStatus; errorCode: string } {
  if (isProviderHttpError(error)) {
    switch (error.code) {
      case 'provider_cancelled':
        return { status: 'cancelled', errorCode: error.code };
      case 'provider_truncated':
        return { status: 'truncated', errorCode: error.code };
      case 'provider_refused':
        return { status: 'refused', errorCode: error.code };
      default:
        return { status: 'failed', errorCode: error.code };
    }
  }
  return { status: 'failed', errorCode: 'model_error' };
}

/** Honest, lean request metadata — counts and shapes, not payload content. */
function summarizeRequest(request: ModelGenerateRequest): Record<string, unknown> {
  const roles = request.transcript.map((entry) => entry.role);
  return {
    messageCount: request.transcript.length,
    roles: [...new Set(roles)],
    toolCount: request.tools.length,
    transcriptChars: request.transcript.reduce(
      (sum, entry) => sum + (typeof entry.content === 'string' ? entry.content.length : 0),
      0
    ),
    skillCount: request.instructions?.length ?? 0
  };
}

function summarizeResponse(
  response: Awaited<ReturnType<ModelClient['generate']>>
): Record<string, unknown> {
  return {
    contentChars: typeof response.content === 'string' ? response.content.length : 0,
    toolCallCount: response.toolCalls.length
  };
}

export function createTracedModelClient(
  inner: ModelClient,
  context: TracedModelContext,
  options: TracedModelOptions
): ModelClient {
  const write = async (record: GatewayTraceRecord): Promise<void> => {
    try {
      await options.sink.write(record);
    } catch {
      options.onError?.('request trace write failed; the trace was not recorded');
    }
  };
  return {
    id: `traced:${inner.id}`,
    async generate(request: ModelGenerateRequest) {
      const startedAtMs = Date.now();
      const startedAt = new Date(startedAtMs);
      const startedIso = startedAt.toISOString();
      const traceId = newEntityId();
      const rootSpanId = `${traceId}:root`;
      const streaming = request.stream === true;
      // Time-to-first-delta when the driver consumes the stream: wrap the
      // callback instead of trusting flags, so non-consumed streams report 0.
      let firstChunkAtMs: number | null = null;
      let firstReasoningAtMs: number | null = null;
      let firstTextAtMs: number | null = null;
      let firstToolCallAtMs: number | null = null;
      const wireRequest: ModelGenerateRequest = request.onDelta
        ? {
            ...request,
            onDelta: (delta) => {
              if (firstChunkAtMs === null) firstChunkAtMs = Date.now();
              if (delta.reasoning && firstReasoningAtMs === null) firstReasoningAtMs = Date.now();
              if (delta.text && firstTextAtMs === null) firstTextAtMs = Date.now();
              if (delta.toolCall && firstToolCallAtMs === null) firstToolCallAtMs = Date.now();
              request.onDelta?.(delta);
            }
          }
        : request;
      const invocation = request.invocation ?? null;
      const spanAttributes = {
        model: context.modelId,
        protocol: context.protocol,
        operation: 'chat.completions',
        streaming
      };
      const openSpans = (events: readonly GatewayTraceStageEvent[]): GatewayTraceSpan[] => [
        {
          traceId,
          spanId: rootSpanId,
          name: 'gateway.request',
          kind: 'server',
          status: 'ok',
          startedAt: startedIso,
          durationMs: 0,
          attributes: spanAttributes
        },
        ...events.map((event) => ({
          traceId,
          spanId: `${traceId}:stage:${event.stage}`,
          parentSpanId: rootSpanId,
          name: event.stage,
          kind: 'internal',
          status: event.status,
          startedAt: event.at,
          durationMs: event.latencyMs
        }))
      ];
      const startedEvents: GatewayTraceStageEvent[] = [
        { stage: 'request_received', status: 'ok', latencyMs: 0, at: startedIso }
      ];
      // Observability is not dispatch authorization. Overlap its first write
      // with inference; preserve write order before publishing settlement so
      // a slow started upsert can never overwrite the terminal trace.
      let traceStartWriteMs = 0;
      const startedWrite = write({
        requestId: context.requestId,
        traceId,
        tenantId: context.tenantId,
        userId: context.userId,
        status: 'started',
        stage: 'provider',
        statusCode: 0,
        errorReason: null,
        errorMessage: null,
        modelCatalogId: context.modelCatalogId,
        providerId: context.providerId,
        platformModel: context.modelId,
        upstreamModel: context.upstreamModel,
        providerName: context.providerName,
        protocol: context.protocol,
        streaming,
        callerType: invocation ? 'platform' : 'unknown',
        agentId: invocation?.runId ?? null,
        ...ZERO_USAGE,
        latencyMs: 0,
        firstChunkLatencyMs: 0,
        requestSummary: summarizeRequest(request),
        responseSummary: {},
        stageEvents: startedEvents,
        spans: openSpans(startedEvents),
        startedAt,
        completedAt: null
      }).then(() => {
        traceStartWriteMs = Date.now() - startedAtMs;
      });
      const providerStartedAtMs = Date.now();
      const providerStartedIso = new Date(providerStartedAtMs).toISOString();

      const settled = async (
        status: GatewayTraceStatus,
        stage: string,
        statusCode: number,
        errorCode: string | null,
        errorMessage: string | null,
        usage: { promptTokens: number; completionTokens: number; totalTokens: number },
        responseSummary: Record<string, unknown>
      ): Promise<void> => {
        const providerCompletedAt = new Date();
        await startedWrite;
        const completedAt = new Date();
        const latencyMs = completedAt.getTime() - startedAtMs;
        const firstChunkLatencyMs =
          firstChunkAtMs !== null ? Math.max(0, firstChunkAtMs - startedAtMs) : 0;
        const failed = status !== 'succeeded';
        const providerEvent: GatewayTraceStageEvent = {
          stage: 'provider',
          status: failed ? 'error' : 'ok',
          ...(errorMessage && failed ? { message: errorMessage } : {}),
          latencyMs: providerCompletedAt.getTime() - providerStartedAtMs,
          at: providerStartedIso
        };
        const finalEvent: GatewayTraceStageEvent = {
          stage,
          status: failed ? 'error' : 'ok',
          latencyMs: 0,
          at: completedAt.toISOString()
        };
        const stageEvents = [...startedEvents, providerEvent, finalEvent];
        const spans = openSpans(stageEvents).map((span) =>
          span.spanId === rootSpanId || span.name === 'provider'
            ? {
                ...span,
                status: failed ? 'error' : 'ok',
                endedAt: (span.name === 'provider'
                  ? providerCompletedAt
                  : completedAt
                ).toISOString(),
                startedAt: span.name === 'provider' ? providerStartedIso : startedIso,
                durationMs:
                  span.name === 'provider'
                    ? providerCompletedAt.getTime() - providerStartedAtMs
                    : latencyMs,
                ...(failed && span.spanId === rootSpanId
                  ? {
                      errorReason: errorCode ?? '',
                      errorMessage: errorMessage ?? '',
                      ...usage
                    }
                  : { ...usage })
              }
            : span
        );
        await write({
          requestId: context.requestId,
          traceId,
          tenantId: context.tenantId,
          userId: context.userId,
          status,
          stage,
          statusCode,
          errorReason: errorCode,
          errorMessage,
          modelCatalogId: context.modelCatalogId,
          providerId: context.providerId,
          platformModel: context.modelId,
          upstreamModel: context.upstreamModel,
          providerName: context.providerName,
          protocol: context.protocol,
          streaming,
          callerType: invocation ? 'platform' : 'unknown',
          agentId: invocation?.runId ?? null,
          promptTokens: usage.promptTokens,
          completionTokens: usage.completionTokens,
          totalTokens: usage.totalTokens,
          latencyMs,
          firstChunkLatencyMs,
          requestSummary: summarizeRequest(request),
          responseSummary: {
            ...responseSummary,
            timing: {
              traceStartWriteMs,
              firstReasoningLatencyMs:
                firstReasoningAtMs === null ? null : firstReasoningAtMs - startedAtMs,
              firstTextLatencyMs: firstTextAtMs === null ? null : firstTextAtMs - startedAtMs,
              firstToolCallLatencyMs:
                firstToolCallAtMs === null ? null : firstToolCallAtMs - startedAtMs
            }
          },
          stageEvents,
          spans,
          startedAt,
          completedAt
        });
      };

      try {
        const response = await inner.generate(wireRequest);
        await settled(
          'succeeded',
          'completed',
          200,
          null,
          null,
          response.usage ?? ZERO_USAGE,
          summarizeResponse(response)
        );
        return response;
      } catch (error) {
        const { status, errorCode } = statusOfError(error);
        const statusCode = isProviderHttpError(error) ? error.status : 0;
        const errorMessage = error instanceof Error ? error.message : 'model failed';
        const usage = isProviderHttpError(error) ? (error.usage ?? ZERO_USAGE) : ZERO_USAGE;
        await settled(
          status,
          status === 'cancelled' ? 'cancelled' : 'failed',
          statusCode,
          errorCode,
          errorMessage,
          usage,
          {}
        );
        throw error;
      }
    }
  };
}
