import { createRepositoryHostingPlugin, type RepositoryHostingOptions } from '@keeco/connections';
export const createGiteeConnectorPlugin = (options: RepositoryHostingOptions = {}) =>
  createRepositoryHostingPlugin('gitee', options);
