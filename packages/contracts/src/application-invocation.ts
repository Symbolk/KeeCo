import type { Principal } from './principal.js';
import type { AuthorizationRequest } from './authorization.js';
export type ApplicationInvocation =
  | { kind: 'human'; principal: Exclude<Principal, { kind: 'agent-run' }> }
  | { kind: 'background'; principal: Extract<Principal, { kind: 'local-owner' }> }
  | {
      kind: 'agent';
      principal: Extract<Principal, { kind: 'agent-run' }>;
      context: NonNullable<AuthorizationRequest['context']>;
      withCommitGuard<T>(action: () => Promise<T>): Promise<T>;
    };
