import type { RunStore, ToolApprovalPolicy } from '@keeco/agent-runtime';
import { permissionSource, type CapabilityPermissions } from './capability-permissions-core.js';

/** Both local and server run drivers consume the same current account grants. */
export function withCapabilityApprovalPolicy(
  base: ToolApprovalPolicy,
  store: Pick<RunStore, 'getRun'>,
  permissions: CapabilityPermissions
): ToolApprovalPolicy {
  return {
    async waiver(input) {
      const confirmation = await base.waiver(input);
      const definition = permissions.definition(input.capabilityId);
      if (definition) {
        const run = await store.getRun(input.runId);
        if (!run || run.tenantId !== input.tenantId || !run.input.principal)
          return 'authorization-required';
        const offer = await permissions.offer(run, definition.id, input.arguments);
        if (!offer) return 'authorization-denied';
        if (
          !(await permissions.allows(
            permissionSource(run.input.principal),
            offer,
            run,
            input.arguments
          ))
        )
          return confirmation === 'confirmation-required' ? confirmation : 'authorization-required';
        // An account grant permits use of a capability. The session policy still
        // decides whether this concrete operation needs confirmation.
        if (offer.requiresConfirmation) return 'confirmation-required';
        if (
          confirmation !== 'confirmation-required' &&
          input.mode === 'on_demand' &&
          (await permissions.officeTaskAllows(run, definition.id, input.arguments))
        )
          return 'session-owned';
        return confirmation;
      }
      return confirmation;
    }
  };
}
