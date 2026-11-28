import { withCapabilityApprovalPolicy } from './capability-approval-policy.js';
import { PgRunStore, type ToolApprovalPolicy } from '@keeco/agent-runtime';
import { CapabilityPermissions } from './capability-permissions.js';
import type { SystemCapabilitySource } from './system-capability-catalog.js';
import type { Pool } from 'pg';
import { pgSessionOwnershipPolicy } from './session-tool-waivers.js';

export {
  createSessionApprovalPolicy,
  pgSessionOwnershipPolicy,
  type SessionApprovalPolicyOptions
} from './session-tool-waivers.js';

export function createPgSessionApprovalPolicy(
  pool: Pool,
  sessionOwnedTools?: () => readonly string[],
  catalog?: SystemCapabilitySource
): ToolApprovalPolicy {
  const base = pgSessionOwnershipPolicy(pool, sessionOwnedTools);
  const permissions = new CapabilityPermissions(pool, catalog);
  return withCapabilityApprovalPolicy(base, new PgRunStore(pool), permissions);
}

export { withCapabilityApprovalPolicy } from './capability-approval-policy.js';
