import type { SystemCapabilitySource } from '../system-capability-catalog.js';
import type { Pool } from 'pg';
import { PgRunStore } from '@keeco/agent-runtime';
import type { RunStore, ToolApprovalPolicy } from '@keeco/agent-runtime';
import { createPgSessionApprovalPolicy } from '../session-approval-policy.js';
import { CapabilityPermissions, capabilityDefinition } from '../capability-permissions.js';

export type { RunToolApprovalPolicy } from './approval-core.js';
import { createRunToolApprovalPolicyCore } from './approval-core.js';

export function createRunToolApprovalPolicy(
  store: Pick<RunStore, 'getRun' | 'revalidateSessionRun'>,
  waivers: ToolApprovalPolicy,
  permissions?: Pick<CapabilityPermissions, 'offer' | 'allows'> &
    Partial<
      Pick<
        CapabilityPermissions,
        | 'definition'
        | 'refreshAvailability'
        | 'recordDelegation'
        | 'denialReason'
        | 'officeTaskAllows'
        | 'matchesTaskGrant'
      >
    >
) {
  return createRunToolApprovalPolicyCore(store, waivers, permissions, capabilityDefinition);
}

export function createPgRunToolApprovalPolicy(
  pool: Pool,
  sessionOwnedTools?: () => readonly string[],
  catalog?: SystemCapabilitySource
): import('./approval-core.js').RunToolApprovalPolicy {
  return createRunToolApprovalPolicy(
    new PgRunStore(pool),
    createPgSessionApprovalPolicy(pool, sessionOwnedTools, catalog),
    new CapabilityPermissions(pool, catalog)
  );
}
