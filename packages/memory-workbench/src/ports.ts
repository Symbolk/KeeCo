/**
 * Memory workbench ports (P16 batch 5): consumer-owned persistence and
 * plugin contracts, ported from the legacy Go `memoryworkbench/service`
 * Store and Plugin interfaces.
 */
import type { MemoryItemQueryFilter, MemoryPushAttempt, MemoryWorkbenchItem } from './types.js';

/** Legacy service.Store outbound persistence port. */
export interface MemoryWorkbenchStore {
  put(
    tenantId: string,
    userId: string,
    items: MemoryWorkbenchItem[]
  ): Promise<MemoryWorkbenchItem[]>;
  list(
    tenantId: string,
    userId: string,
    filter: MemoryItemQueryFilter
  ): Promise<MemoryWorkbenchItem[]>;
  get(tenantId: string, userId: string, id: string): Promise<MemoryWorkbenchItem>;
  /** Returns the stored attempt plus whether the caller must invoke the
   * plugin (false = an attempt record already exists and is authoritative). */
  beginPush(
    tenantId: string,
    userId: string,
    attempt: MemoryPushAttempt
  ): Promise<{ attempt: MemoryPushAttempt; invoke: boolean }>;
  finishPush(tenantId: string, userId: string, attempt: MemoryPushAttempt): Promise<void>;
}

/** Legacy service.Plugin: an external memory provider (OpenViking today).
 * Responses pass through as raw JSON — the platform never interprets the
 * plugin's payload shapes. */
export interface MemoryWorkbenchPlugin {
  readonly id: string;
  readonly name: string;
  readonly baseUrl: string;
  health(): Promise<unknown>;
  sessions(tenantId: string, userId: string): Promise<unknown>;
  listDirectory(tenantId: string, userId: string, uri: string): Promise<unknown>;
  readFile(tenantId: string, userId: string, uri: string): Promise<unknown>;
  search(
    tenantId: string,
    userId: string,
    mode: string,
    query: string,
    topK: number
  ): Promise<unknown>;
  push(tenantId: string, userId: string, content: string): Promise<string>;
}
