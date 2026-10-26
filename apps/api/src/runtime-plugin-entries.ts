import { memoryManagement } from '@keeco/plugins/builtin/memory';
import { modelRoutingManagement } from '@keeco/plugins/builtin/model-routing';
import { automationManagement } from '@keeco/plugins/builtin/automation';

/** Trusted host assembly; each plugin owns its presentation and operation consequences. */
export const runtimePluginEntries = [
  memoryManagement,
  modelRoutingManagement,
  automationManagement
] as const;
