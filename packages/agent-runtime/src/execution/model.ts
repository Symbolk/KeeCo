import type { DriverTranscriptEntry, ModelResponse } from '../domain/driver.js';
import { newEntityId } from '@keeco/ids';
import type { InvocationContext } from './binding.js';

/**
 * A tool as offered to the model: capability id plus, when the trusted
 * capability registry declares them, a description and JSON schema. The
 * schema is optional because capabilities are not required to describe
 * their input shape yet; providers that need one get a bare object.
 */
export interface ModelToolSpec {
  readonly id: string;
  readonly description?: string;
  readonly inputSchema?: Record<string, unknown>;
}

/** Incremental SSE text or tool-call fragment. Adapters omit unused fields. */
export interface ModelStreamDelta {
  /** Retract the failed attempt preview before retrying the unchanged request. */
  reset?: boolean;
  text?: string;
  reasoning?: string;
  toolCall?: {
    index: number;
    id?: string;
    name?: string;
    arguments?: string;
  };
}

export interface ModelGenerateRequest {
  /** Internal provider recovery ordinal; never supplied by the end user. Keeps
   * additional HTTP generations separately metered under one durable attempt. */
  recoveryAttempt?: number;
  transcript: DriverTranscriptEntry[];
  tools: ModelToolSpec[];
  /**
   * Verified skill instruction documents (E01 round-5): server-assembled from
   * the sealed binding's skill pins, byte-verified at load time — the pinned
   * entry documents verbatim, in pin order. System-level content by intent;
   * adapters map them to the provider's system channel. Absent = the run
   * pinned no skills (or a legacy/ad-hoc call).
   */
  instructions?: readonly string[];
  /**
   * Trusted invocation context derived by the run service from the persisted
   * execution binding (E01): the model client authorizes, meters and routes
   * as the run principal — never the worker identity — from this single
   * object. Absent on legacy/ad-hoc calls (echo, scripted, direct tests).
   */
  invocation?: InvocationContext;
  /** Cancels the in-flight HTTP call; adapters settle as provider_cancelled. */
  signal?: AbortSignal;
  /** When true, adapters request SSE and assemble the same final turn. */
  stream?: boolean;
  onDelta?: (delta: ModelStreamDelta) => void;
}

/**
 * Model port: the runtime never binds a specific provider. HTTP provider
 * adapters live in providers.ts; the echo/scripted adapters here keep the
 * loop testable without credentials.
 */
export interface ModelClient {
  readonly id: string;
  generate(request: ModelGenerateRequest): Promise<ModelResponse>;
}

/**
 * Deterministic development model. It answers immediately and never calls a
 * provider — it exists so the runtime loop, ledger and recovery can be
 * exercised without credentials. Output is clearly labeled; do not mistake it
 * for a model integration.
 */
export class EchoModelAdapter implements ModelClient {
  readonly id = 'echo-local';

  async generate(request: ModelGenerateRequest): Promise<ModelResponse> {
    // Tool replies already in the transcript conclude the turn — otherwise a
    // marker in the user prompt would loop tool calls forever.
    const replies = request.transcript.filter((entry) => entry.role === 'tool');
    if (replies.length)
      return { content: `done: ${replies.map((r) => r.content).join('; ')}`, toolCalls: [] };
    const user = request.transcript.findLast((entry) => entry.role === 'user');
    const prompt = user?.content ?? '';
    const tool = request.tools[0]?.id;
    if (tool && prompt.includes('[use-tool]')) {
      const text = prompt.split('[use-tool]')[1]?.trim() || 'hello';
      return {
        content: null,
        toolCalls: [{ id: newEntityId(), name: tool, arguments: JSON.stringify({ text }) }]
      };
    }
    return { content: `echo: ${prompt}`, toolCalls: [] };
  }
}

/**
 * Scripted model for tests: replays queued responses in order. Deterministic
 * multi-step loops without provider traffic.
 */
export class ScriptedModelAdapter implements ModelClient {
  readonly id: string;
  private queue: ModelResponse[];

  constructor(responses: ModelResponse[], id = 'scripted') {
    this.id = id;
    this.queue = [...responses];
  }

  async generate(): Promise<ModelResponse> {
    const next = this.queue.shift();
    if (!next) return { content: 'scripted exhausted', toolCalls: [] };
    return next;
  }
}
