import { createRepositoryHostingPlugin, type RepositoryHostingOptions } from '@keeco/connections';
export const createGitHubConnectorPlugin = (options: RepositoryHostingOptions = {}) =>
  createRepositoryHostingPlugin('github', options);
