import type { RunRecord, ModelContentPart } from '@keeco/agent-runtime';
import type { SteerDeliveryOutcome, SteerDeliveryPort } from './session-advance.js';

/** Every host uses the same transport contract; a text-only bridge must never acknowledge lost media. */
export function createSessionSteerDelivery(options: {
  getRun(id: string): Promise<RunRecord | null>;
  legacy(run: RunRecord): {
    steerInput(
      id: string,
      input: { inputId: string; text: string; parts?: readonly ModelContentPart[] }
    ): Promise<{ outcome: string }>;
  } | null;
  bridge?: {
    deliver(runId: string, inputId: string, text: string, kind: 'steer'): Promise<boolean>;
  };
}): SteerDeliveryPort {
  return {
    async deliver(input): Promise<SteerDeliveryOutcome> {
      const run = await options.getRun(input.runId);
      if (!run || run.tenantId !== input.tenantId) return 'run_not_found';
      if (!['pending', 'running', 'canceling'].includes(run.status)) return 'run_not_live';
      if (run.executionKind === 'harness') {
        if (!options.bridge) return 'not_bridge_run';
        if (input.parts?.length) return 'steer_not_supported';
        return (await options.bridge.deliver(input.runId, input.inputId, input.text, 'steer'))
          ? 'delivered'
          : 'delivery_refused';
      }
      if (run.executionKind != null && run.executionKind !== 'legacy') return 'not_bridge_run';
      const owner = options.legacy(run);
      if (!owner) return 'delivery_refused';
      const result = await owner.steerInput(input.runId, {
        inputId: input.inputId,
        text: input.text,
        ...(input.parts?.length ? { parts: input.parts } : {})
      });
      switch (result.outcome) {
        case 'appended':
          return 'delivered';
        case 'run_not_found':
          return 'run_not_found';
        case 'run_not_live':
          return 'run_not_live';
        case 'steer_not_supported':
          return 'steer_not_supported';
        default:
          return 'delivery_refused';
      }
    }
  };
}
