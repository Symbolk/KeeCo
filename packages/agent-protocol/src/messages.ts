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

export interface ModelMessage {
  role: 'user' | 'assistant' | 'tool';
  content: string;
  toolCallId?: string;
  toolName?: string;
  /**
   * Assistant entries since transcript version 2: the model-emitted tool calls
   * verbatim. This is the persistent tool-call contract (R06) — protocol
   * adapters (P04) replay from these records instead of re-deriving arguments,
   * and the ledger's call inputs stay reconcilable against them.
   */
  toolCalls?: ModelToolCall[];
}

export interface ModelResponse {
  content: string | null;
  /** Provider-supplied reasoning, never part of the public answer transcript. */
  reasoning?: string;
  toolCalls: { id: string; name: string; arguments: string }[];
  /** Token accounting when the provider adapter knows it (P09 metering
   *  consumes this; cancelled/truncated calls still carry what they burned).
   *  Absent for echo/scripted models; the driver loop itself ignores it. */
  usage?: { promptTokens: number; completionTokens: number; totalTokens: number };
}

/** Historical names preserve the same serialized messages for existing callers. */
export type DriverTranscriptEntry = ModelMessage;
export type DriverTranscriptToolCall = ModelToolCall;
