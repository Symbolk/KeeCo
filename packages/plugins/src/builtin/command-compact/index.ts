import type { SessionCommandDefinition } from '@keeco/contracts';
import type { Plugin } from '@keeco/cordis';
import type {} from '../session-commands/registry.js';

export const compactCommandDefinition: SessionCommandDefinition = {
  id: 'compact',
  command: '/compact',
  name: { zh: "压缩", en: "Compact" },
  description: { zh: "由模型自动总结此前的对话上下文", en: "Summarize earlier conversation context with the model" },
  plugin: '@keeco/plugins/builtin/command-compact',
  version: '0.1.0',
  action: { type: 'compact' }
};

export const compactCommandPlugin: Plugin.Object = {
  name: 'keeco-command-compact',
  inject: ['sessionCommands'],
  apply(ctx) {
    ctx.effect(
      () =>
        ctx.sessionCommands.registry.register(compactCommandDefinition, (input) => {
          const compact = ctx.sessionCommands.ports.compact;
          if (!compact) throw new Error('session_compaction_unavailable');
          return compact(input);
        }),
      'command-compact'
    );
  }
};
