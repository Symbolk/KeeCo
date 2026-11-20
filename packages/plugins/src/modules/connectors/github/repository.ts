import type { Plugin } from '@keeco/cordis';
import { createRepositoryReadConnector } from '@keeco/connections';

export function createGithubRepositoryPlugin(): Plugin.Object {
  return {
    name: '@keeco/plugins/builtin/connectors/github/repository',
    inject: ['connections'],
    apply(ctx) {
      ctx.connections.connector(createRepositoryReadConnector('github'));
    }
  };
}
