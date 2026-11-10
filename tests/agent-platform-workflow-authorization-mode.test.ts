import { describe, expect, it } from 'vitest';
import { AgentPlatformError, WorkflowAuthorizationModeController } from '@keeco/agent-platform';

/**
 * P12c batch 6 authorization-mode controller contract (legacy
 * `WorkflowCapabilityAuthorizationModeController`): process-level posture,
 * deployment-supplied initial value with observe fallback, operator set
 * restricted to observe/enforce.
 */
describe('workflow authorization mode controller', () => {
  it('defaults to observe and normalizes unknown initial values', () => {
    expect(new WorkflowAuthorizationModeController().current()).toBe('observe');
    expect(new WorkflowAuthorizationModeController('enforce').current()).toBe('enforce');
    expect(new WorkflowAuthorizationModeController('disabled').current()).toBe('observe');
    expect(new WorkflowAuthorizationModeController(' Enforce ').current()).toBe('enforce');
  });

  it('switches between the operator-facing modes', () => {
    const controller = new WorkflowAuthorizationModeController('observe');
    expect(controller.set('enforce')).toBe('enforce');
    expect(controller.current()).toBe('enforce');
    expect(controller.set(' OBSERVE ')).toBe('observe');
    expect(controller.current()).toBe('observe');
  });

  it('refuses any other mode without changing the current one', () => {
    const controller = new WorkflowAuthorizationModeController('enforce');
    for (const mode of ['disabled', '', 'audit', 'ENFORCEX']) {
      const error = (() => {
        try {
          controller.set(mode);
          return null;
        } catch (caught) {
          return caught;
        }
      })();
      expect(error).toBeInstanceOf(AgentPlatformError);
      expect((error as AgentPlatformError).code).toBe('workflow_authorization_mode_invalid');
      expect(controller.current()).toBe('enforce');
    }
  });
});
