import type { z } from 'zod';
import type { ModelToolSpec, RunRecord } from '@keeco/agent-runtime';

/**
 * The neutral tool-contribution shape a builtin module produces. It is
 * structurally identical to the host's native tool contribution, but is
 * declared here so builtin modules never import the execution plane (the
 * execution plane depends on `@keeco/plugins`, so the reverse import would
 * create a cycle).
 */
export interface BuiltinToolContribution {
  /** Trusted Cordis ownership; never projected into model arguments or schemas. */
  readonly lifecycle?: {
    readonly active: boolean;
    onDispose(dispose: () => void): () => void;
  };
  /** Host-owned service identity for tools published over the in-process MCP transport. */
  readonly mcpServer?: {
    readonly key: string;
    readonly name: string;
    readonly version: string;
    readonly managementPath: string;
    readonly upstream?: string;
    available(): boolean;
  };
  readonly id: string;
  readonly description: string;
  readonly schema: z.ZodObject;
  readonly sideEffect?: 'none' | 'idempotent' | 'external-unknown';
  /** Allows this owner’s non-interactive read to overlap the streaming model response. */
  readonly taskReadScope?: 'session-folder' | 'pinned-instructions';
  readonly streamingRead?: true;
  readonly executionTimeoutMs?: number;
  readonly display?: {
    readonly provider: import('@keeco/contracts').AssetText;
    readonly operation: import('@keeco/contracts').AssetText;
    readonly summary?: import('@keeco/contracts').AssetText | undefined;
  };
  run(
    input: Record<string, unknown>,
    run: RunRecord,
    signal?: AbortSignal,
    dispatch?: {
      readonly callId: string;
      readonly attemptId?: string;
      /** Host-captured arguments sealed in the native dispatch, before schema defaults. */
      readonly declaredArguments?: Record<string, unknown>;
      readonly native?: import('@keeco/contracts').NativeToolDispatchReference;
      readonly waitForChild?: <T>(work: () => Promise<T>, signal: AbortSignal) => Promise<T>;
      readonly toolCatalog?: readonly ModelToolSpec[];
    }
  ): Promise<Record<string, unknown>>;
}
