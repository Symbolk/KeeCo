import type { DataInvocation, VersionRef } from './contracts.js';
export class DataModelResponseError extends Error {}
export interface DataResourceOwner {
  /** Omit sources outside this invocation's resource scope before exposing the catalog. */
  visible?(invocation: DataInvocation, source: VersionRef): Promise<boolean>;
  /** Reauthorize at the original owner, and return precisely this version or refuse. */
  read(invocation: DataInvocation, source: VersionRef): Promise<string>;
}
export interface DataModels {
  embed?(invocation: DataInvocation, text: string): Promise<number[]>;
  plan(invocation: DataInvocation, input: { question: string; catalog: unknown }): Promise<unknown>;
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
}
