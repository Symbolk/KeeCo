import { describe, expect, it } from 'vitest';
import { Context, type Plugin } from '@keeco/cordis';
import { agentContextPlugin, type AgentContextService } from '@keeco/agent-context';

const contextConfig = { maxCharacters: 512, summaryCharacters: 128 };

describe('Cordis agent-context composition', () => {
  it('activates consumers when the required service arrives and releases them when it is withdrawn', async () => {
    const context = new Context();
    let activations = 0;
    let releases = 0;
    let consumed: AgentContextService | undefined;
    const consumer: Plugin = {
      name: 'agent-context-consumer-probe',
      inject: ['agentContext'],
      apply(scope) {
        activations += 1;
        consumed = scope.agentContext;
        scope.effect(() => () => {
          releases += 1;
        });
      }
    };
    const consumerFiber = context.plugin(consumer);
    expect(activations).toBe(0);

    const contextFiber = context.plugin(agentContextPlugin, contextConfig);
    await contextFiber;
    await consumerFiber;
    const service = context.agentContext;
    expect(activations).toBe(1);
    expect(consumed?.name).toBe('agentContext');
    expect(service.released).toBe(false);

    await contextFiber.dispose();
    expect(releases).toBe(1);
    expect(service.released).toBe(true);
    expect(context.agentContext).toBeUndefined();
    await consumerFiber.dispose();
    expect(context.registry.size).toBe(0);
  });

  it('rejects invalid budgets without leaving a service registered', async () => {
    const context = new Context();
    const contextFiber = context.plugin(agentContextPlugin, {
      maxCharacters: 256,
      summaryCharacters: 256
    });
    await expect(contextFiber).rejects.toThrow('summaryCharacters');
    expect(context.agentContext).toBeUndefined();
    await contextFiber.dispose();
    expect(context.registry.size).toBe(0);
  });
});
