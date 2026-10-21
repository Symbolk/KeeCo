import type { SessionCommandDefinition } from '@keeco/contracts';
import type { Plugin } from '@keeco/cordis';
import type {} from '../session-commands/registry.js';

export const executeCommandDefinition: SessionCommandDefinition = {
          id: 'execute',
          command: '/execute',
          name: '执行',
          description: '按当前权限实施并验证结果',
          plugin: '@keeco/plugins/builtin/command-execute',
          version: '0.1.0',
          action: { type: 'task-mode', mode: 'execute' }
        };

export const executeCommandPlugin: Plugin.Object = {
  name: 'keeco-command-execute',
  inject: ['sessionCommands'],
  apply(ctx) {
    ctx.effect(
      () =>
        ctx.sessionCommands.registry.register(executeCommandDefinition),
      'command-execute'
    );
  }
};
