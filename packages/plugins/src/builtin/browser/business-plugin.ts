import { Service, type Context, type Plugin } from '@keeco/cordis';
import { ownBuiltinTools } from '../owned-tools.js';
import type { BuiltinToolContribution } from '../types.js';
import { businessWebTools, type BusinessStepRecorder } from './business-runtime.js';
import { businessWorkflowTool, type BusinessWorkflowPorts } from './business-workflow.js';

declare module '@keeco/cordis' {
  interface Context {
    businessWeb: BusinessWebHost;
  }
}

export class BusinessWebHost extends Service {
  readonly tools: readonly BuiltinToolContribution[];
  constructor(
    ctx: Context,
    invoke: Parameters<typeof businessWebTools>[0],
    record?: BusinessStepRecorder,
    workflow?: BusinessWorkflowPorts
  ) {
    super(ctx, 'businessWeb');
    this.tools = ownBuiltinTools(ctx, [
      ...businessWebTools(invoke, record),
      ...(workflow
        ? [
            businessWorkflowTool(invoke, workflow, record),
            businessWorkflowTool(invoke, workflow, record, true)
          ]
        : [])
    ]);
  }
}

/** The caller supplies the SAME permission-bound invoker used by native browser tools. */
export function createBusinessWebPlugin(
  invoke: Parameters<typeof businessWebTools>[0],
  record?: BusinessStepRecorder,
  workflow?: BusinessWorkflowPorts
): Plugin.Object {
  return {
    name: 'keeco-business-web',
    inject: ['browserUse'],
    apply(ctx) {
      new BusinessWebHost(ctx, invoke, record, workflow);
    }
  };
}
