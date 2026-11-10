import type { DataInvocation, VersionRef } from './contracts.js';
export class DataModelResponseError extends Error {}
export interface DataResourceOwner {
  /** Current owner authorization for retained evidence; does not require the old bytes to remain current. */
  authorizeRead?(invocation: DataInvocation, source: VersionRef): Promise<void>;
  /** Reauthorize and validate the exact live version, complete digest and extraction. */
  validateRead?(invocation: DataInvocation, source: VersionRef): Promise<void>;
  /** Omit sources outside this invocation's resource scope before exposing the catalog. */
  visible?(invocation: DataInvocation, source: VersionRef): Promise<boolean>;
  /** Reauthorize at the original owner, and return precisely this version or refuse. */
  read(invocation: DataInvocation, source: VersionRef): Promise<string>;
}
export interface DataModels {
  /** Host-authored model and route configuration identity for compatible vectors. */
  embeddingProfile?: string;
  assertEmbeddingProfile?(invocation: DataInvocation): Promise<void>;
  embed?(invocation: DataInvocation, text: string): Promise<number[]>;
  plan?(
    invocation: DataInvocation,
    input: { question: string; catalog: unknown }
  ): Promise<unknown>;
  analyze?(
    invocation: DataInvocation,
    input: { question: string; catalog: unknown; repair?: { issue: string; previousPlan: unknown } }
  ): Promise<unknown>;
  verify?(
    invocation: DataInvocation,
    input: {
      question: string;
      catalog: unknown;
      plan: unknown;
      outputs: unknown;
      findings?: unknown;
      sources?: unknown;
    }
  ): Promise<unknown>;
}
export interface DataAuthority {
  authorize(invocation: DataInvocation, operation: 'store' | 'query'): Promise<void>;
  /** Original owner's read-consumption fence; must end before model calls or usage settlement. */
  withRead?<T>(invocation: DataInvocation, task: () => Promise<T>): Promise<T>;
}

/** Enter the existing owner interval only for source consumption, not models or writes. */
export async function withDataRead<T>(
  authority: DataAuthority,
  invocation: DataInvocation,
  task: () => Promise<T>
): Promise<T> {
  invocation.signal.throwIfAborted();
  const result = authority.withRead ? await authority.withRead(invocation, task) : await task();
  invocation.signal.throwIfAborted();
  return result;
}
