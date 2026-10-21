import type { SessionCommandDefinition } from '@keeco/contracts';
import type { Plugin } from '@keeco/cordis';
import type {} from '../session-commands/registry.js';

export const planCommandDefinition: SessionCommandDefinition = {
          id: 'plan',
          command: '/plan',
          name: '计划',
          description: '调查并整理实施方案，等待你审阅',
          plugin: '@keeco/plugins/builtin/command-plan',
          version: '0.1.0',
          action: { type: 'task-mode', mode: 'plan' }
        };

export const planCommandPlugin: Plugin.Object = {
  name: 'keeco-command-plan',
  inject: ['sessionCommands'],
  apply(ctx) {
    ctx.effect(
      () =>
        ctx.sessionCommands.registry.register(planCommandDefinition),
      'command-plan'
    );
  }
};
