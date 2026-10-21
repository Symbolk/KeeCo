import type { SessionCommandDefinition } from '@keeco/contracts';
import type { Plugin } from '@keeco/cordis';
import type {} from '../session-commands/registry.js';

export const permissionCommandDefinition: SessionCommandDefinition = {
          id: 'permission',
          command: '/permission',
          name: '权限',
          description: '切换操作批准方式',
          plugin: '@keeco/plugins/builtin/command-permission',
          version: '0.1.0',
          action: { type: 'permission' }
        };

export const permissionCommandPlugin: Plugin.Object = {
  name: 'keeco-command-permission',
  inject: ['sessionCommands'],
  apply(ctx) {
    ctx.effect(
      () =>
        ctx.sessionCommands.registry.register(permissionCommandDefinition),
      'command-permission'
    );
  }
};
