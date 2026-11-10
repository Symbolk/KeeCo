import type { Plugin } from '@keeco/cordis';
import { createRepositoryReadConnector } from '@keeco/connections';

export function createGiteeRepositoryPlugin(): Plugin.Object {
  return {
    name: '@keeco/plugins/builtin/connectors/gitee/repository',
    inject: ['connections'],
    apply(ctx) {
      ctx.connections.connector(createRepositoryReadConnector('gitee'));
    }
  };
}
