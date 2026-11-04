import { webApplicationCall, webApplicationMode } from './web-application-call.js';
import { AccountParticipationService } from '@keeco/identity';
import type { IdentityAuthentication } from '@keeco/identity';
import {
  currentEnterpriseCapabilityPolicyBasis,
  setEnterpriseCapabilityPolicy,
  type EnterpriseCapabilityPolicyCommand
} from './capability-policy-evidence.js';
import { PgRunStore } from '@keeco/agent-runtime';
import type { Pool } from 'pg';
import type { SystemCapabilitySource } from './system-capability-catalog.js';
import {
  CapabilityPermissions as Core,
  type CapabilityPermissionStorage,
  type CapabilityAvailabilitySource
} from './capability-permissions-core.js';
export * from './capability-permissions-core.js';

/** Node host composition; the policy and storage-owned path are shared unchanged. */
export class CapabilityPermissions extends Core {
  setEnterprisePolicy(source: IdentityAuthentication, command: EnterpriseCapabilityPolicyCommand) {
    return setEnterpriseCapabilityPolicy(this, source, command);
  }
  constructor(
    storage: Pool | CapabilityPermissionStorage,
    catalog?: SystemCapabilitySource,
    availability?: CapabilityAvailabilitySource
  ) {
    super(
      storage,
      catalog,
      {
        participation: (pool) => new AccountParticipationService(pool),
        runs: (pool) => new PgRunStore(pool),
        webApplicationCall,
        webApplicationMode,
        policyBasis: currentEnterpriseCapabilityPolicyBasis
      },
      availability
    );
  }
}
