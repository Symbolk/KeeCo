import type { BuiltinToolContribution } from '../modules/types.js';
import {
  createAgentAuthoringTools,
  agentCreatorTools,
  agentOptimizerTools
} from '../modules/agents/index.js';
import { skillCreatorTools, skillOptimizerTools } from '../modules/skills/index.js';
import { createWorkflowAuthoringTools } from '../modules/workflows/index.js';
import { researchNativeTools } from '../modules/research/index.js';
import { automationCreatorNativeTools } from '@keeco/automation';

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
