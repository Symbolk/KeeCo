import type { BuiltinToolContribution } from '../builtin/types.js';
import {
  createAgentAuthoringTools,
  agentCreatorTools,
  agentOptimizerTools
} from '../builtin/agents/index.js';
import { skillCreatorTools, skillOptimizerTools } from '../builtin/skills/index.js';
import { createWorkflowAuthoringTools } from '../builtin/workflows/index.js';
import { researchNativeTools } from '../builtin/research/index.js';
import { automationCreatorNativeTools } from '../builtin/automation/index.js';

/** Shared API/Worker composition. Hosts supply their existing authorized services. */
export function createBusinessToolContributions(options: {
  services?: readonly BuiltinToolContribution[];
  authoring?: Parameters<typeof createAgentAuthoringTools>[0];
  creator?: Parameters<typeof agentCreatorTools>[0];
  optimization?: Parameters<typeof agentOptimizerTools>[0];
  research: Parameters<typeof researchNativeTools>[0];
  automation?: Parameters<typeof automationCreatorNativeTools>[0];
}): BuiltinToolContribution[] {
  return [
    ...(options.services ?? []),
    ...(options.authoring
      ? [
          ...createAgentAuthoringTools(options.authoring),
          ...createWorkflowAuthoringTools(options.authoring)
        ]
      : []),
    ...researchNativeTools(options.research),
    ...(options.automation ? automationCreatorNativeTools(options.automation) : []),
    ...(options.creator
      ? [...agentCreatorTools(options.creator), ...skillCreatorTools(options.creator)]
      : []),
    ...(options.optimization
      ? [...agentOptimizerTools(options.optimization), ...skillOptimizerTools(options.optimization)]
      : [])
  ];
}
