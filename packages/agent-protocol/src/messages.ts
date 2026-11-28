/**
 * Provider-neutral message shapes shared by Context, model adapters and executors.
 * Persistence owners may retain these records without depending on a particular loop.
 */

export interface ModelToolCall {
  /** Model-assigned tool call id, capability name and the verbatim argument payload. */
  id: string;
  name: string;
  arguments: string;
}

export type ModelMediaSource =
  | { kind: 'inline'; data: string; mediaType: string }
  | { kind: 'url'; url: string; mediaType: string }
  | {
      kind: 'attachment';
      /** Trusted preparation provenance; never an authorization grant. */
      processing?: 'plain-text-v1' | 'document-parse-v1';
      attachmentId: string;
      digest?: string;
      mediaType: string;
      name?: string;
      byteSize?: number;
    }
  | { kind: 'provider-file'; id: string; protocol: string; providerId: string; mediaType: string };

/** Ordered authoritative content. `content` remains a text preview for old readers. */
export type ModelContentPart =
  | { type: 'text'; text: string; source?: Extract<ModelMediaSource, { kind: 'attachment' }> }
  | {
      type: 'image' | 'audio' | 'video' | 'file';
      source: ModelMediaSource;
      name?: string;
      detail?: 'auto' | 'low' | 'high' | 'original';
    }
  | { type: 'native'; protocol: string; value: Record<string, unknown> };

export interface ModelMessage {
  role: 'user' | 'assistant' | 'tool';
  content: string;
  /** Exact provider-generated assistant reasoning for compatible protocol replay.
   * Never merge it into visible text, instructions or a tool result. */
  reasoning?: string;
  contentParts?: readonly ModelContentPart[];
  toolCallId?: string;
  toolName?: string;
  /** Set on an unsuccessful tool receipt. Absent for older or successful messages. */
  isError?: true;
  /**
   * Assistant entries since transcript version 2: the model-emitted tool calls
   * verbatim. This is the persistent tool-call contract (R06) — protocol
   * adapters (P04) replay from these records instead of re-deriving arguments,
   * and the ledger's call inputs stay reconcilable against them.
   */
  toolCalls?: ModelToolCall[];
}

export interface ModelResponse {
  /** Provider-designated display text, separate from private reasoning and answer text. */
  reasoningSummary?: string;
  /** Confirmed provider output limit; partial tool calls must not execute. */
  termination?: 'max-tokens';
  content: string | null;
  contentParts?: readonly ModelContentPart[];
  /** Provider-supplied reasoning, never part of the public answer transcript. */
  reasoning?: string;
  toolCalls: { id: string; name: string; arguments: string }[];
  /** Token accounting when the provider adapter knows it (P09 metering
   *  consumes this; cancelled/truncated calls still carry what they burned).
   *  Absent for echo/scripted models; the driver loop itself ignores it. */
  usage?: {
    /** All input tokens, including cache reads and writes. */
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
    /** Absent when the provider did not report cache usage. */
    cacheReadTokens?: number;
    /** Explicit upstream billing semantics when a compatibility protocol wraps another wire format. */
    implicitCacheHitTokens?: number;
    explicitCacheReadTokens?: number;
    cacheWriteTokens?: number;
    reasoningTokens?: number;
    outputImageTokens?: number;
  };
}

/** Historical names preserve the same serialized messages for existing callers. */
export type DriverTranscriptEntry = ModelMessage;
export type DriverTranscriptToolCall = ModelToolCall;

/** Derived by trusted material admission; never grants access or enters model content. */
export interface MaterialInputProvenance {
  readonly orderKey: string;
  readonly envelopeDigest: string;
  readonly materials: readonly {
    readonly attachmentId: string;
    readonly digest: string;
    readonly mediaType: string;
    readonly textDigest: string;
    readonly processing: 'plain-text-v1' | 'document-parse-v1' | 'native-v1';
  }[];
}
