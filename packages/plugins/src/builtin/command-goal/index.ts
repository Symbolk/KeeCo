import { assetLocalization } from '@keeco/contracts';
import type { SessionCommandDefinition } from '@keeco/contracts';
import type { Plugin } from '@keeco/cordis';
import type {} from '../session-commands/registry.js';

export const goalCommandDefinition: SessionCommandDefinition = {
  id: 'goal',
  command: '/goal',
  ...assetLocalization({
    name: '目标',
    description: '设置预算，持续实施并验证结果',
    i18n: {
      defaultLocale: 'zh-CN',
      translations: {
        'zh-CN': { name: '目标', description: '设置预算，持续实施并验证结果' },
        en: {
          name: 'Goal',
          description: 'Set a budget, then work toward the goal and verify results'
        }
      }
    }
  }),

  plugin: '@keeco/plugins/builtin/command-goal',
  version: '0.1.0',
  action: { type: 'goal' }
};

export const goalCommandPlugin: Plugin.Object = {
  name: 'keeco-command-goal',
  inject: ['sessionCommands'],
  apply(ctx) {
    ctx.effect(() => ctx.sessionCommands.registry.register(goalCommandDefinition), 'command-goal');
  }
};
