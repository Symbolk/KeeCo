import type { SessionApplicationGuard } from '../../apps/api/src/session-application-policy.js';

/** Domain-only route fixtures exercise membership and ledger behavior with a permitted operation. */
export const allowedSessionApplication: SessionApplicationGuard = {
  withPermissions: (_actor, _required, action) => action()
};
