import type { MemoryScope } from '@keeco/contracts';
import type { ResourceMemoryRequest } from './materials.js';

/**
 * Four-scope write target for one CoreMemory command. Mirrors
 * `SaveScopedMemory`/`DeleteScopedMemory` field semantics minus the command
 * id; the concrete target scope is resolved and authorized by the
 * implementation, never trusted from the caller.
 */
export interface MemoryWriteTarget {
  readonly scope: MemoryScope;
  readonly scopeId?: string;
  /** Existing record id for correction/forget; omit to create. */
  readonly id?: string;
  /** Optimistic-concurrency floor; 0 creates. */
  readonly expectedRevision: number;
  readonly title?: string;
  readonly body?: string;
  readonly forget: boolean;
}

export interface MemoryCommandReceipt {
  readonly id: string;
  readonly revision: number;
  /** True when the commandId already applied; the replay returns the same receipt. */
  readonly replayed: boolean;
}

/**
 * Narrow write port for trusted callers (page actions, the memory.write
 * tool). Implementations own destination policy and one CoreMemory record/
 * version/command transaction; write authorization is checked at the owner
 * boundary separately from `ResourceMemoryProvider` reads, and consumers
 * never receive the engine, pool or scope authority.
 */
export interface MemoryCommands {
  command(
    request: ResourceMemoryRequest,
    input: MemoryWriteTarget,
    commandId: string
  ): Promise<MemoryCommandReceipt>;
}
