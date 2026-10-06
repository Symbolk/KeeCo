import type { SessionPrincipal } from '../../apps/api/src/session-auth.js';

/** Verified upstream identity for route/protocol fixtures; auth itself is tested separately. */
export function compatPrincipal(tenantId: string, id: string): SessionPrincipal {
  return {
    user: { id, tenantId, status: 'active' },
    session: { userId: id, tenantId }
  } as SessionPrincipal;
}
