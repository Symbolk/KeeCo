import { Service, type Context, type Plugin } from '@keeco/cordis';
import {
  AgentRunService,
  defaultAgentDriver,
  type AgentDriver,
  type AgentRunServiceOptions
} from '@keeco/agent-runtime';
import './budget-plugin.js';
import '@keeco/agent-context';

declare module '@keeco/cordis' {
  interface Context {
    agentRuns: AgentRunHost;
    agentDriver: AgentDriverHost;
  }
}

/** Trusted decision strategy supplied by an ordinary Cordis service. */
export class AgentDriverHost extends Service {
  constructor(
    ctx: Context,
    readonly strategy: AgentDriver
  ) {
    super(ctx, 'agentDriver');
  }
}

export function createAgentDriverPlugin(strategy: AgentDriver = defaultAgentDriver): Plugin.Object {
  return {
    name: 'keeco-agent-driver',
    apply(ctx) {
      new AgentDriverHost(ctx, strategy);
    }
  };
}

/** Cordis owns the running service; the existing ledger owns decisions and recovery. */
export class AgentRunHost extends Service {
  readonly runs: AgentRunService;
  released = false;

  constructor(ctx: Context, options: AgentRunServiceOptions) {
    super(ctx, 'agentRuns');
    this.runs = new AgentRunService(options);
  }

  async release(): Promise<void> {
    await this.runs.quiesce();
    this.released = true;
  }
}

export function createAgentRunPlugin(options: AgentRunServiceOptions): Plugin.Object {
  return {
    name: 'keeco-agent-runs',
    inject: ['agentDriver'],
    apply(ctx) {
      const host = new AgentRunHost(ctx, {
        ...options,
        driver: options.driver ?? ctx.agentDriver.strategy
      });
      ctx.effect(() => () => host.release(), 'keeco-agent-runs');
    }
  };
}

/** Production composition: the native loop consumes the scoped context and budget services. */
export function createAgentLoopPlugin(
  options: Omit<AgentRunServiceOptions, 'context' | 'defaultBudget' | 'driver'>
): Plugin.Object {
  return {
    name: 'keeco-agent-loop',
    inject: ['agentDriver', 'agentContext', 'budget'],
    apply(ctx) {
      const host = new AgentRunHost(ctx, {
        ...options,
        context: ctx.agentContext,
        defaultBudget: ctx.budget.defaultRunBudget,
        driver: ctx.agentDriver.strategy
      });
      ctx.effect(() => () => host.release(), 'keeco-agent-loop');
    }
  };
}
