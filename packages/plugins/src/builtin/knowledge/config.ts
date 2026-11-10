import type { AppConfig } from '@keeco/config';

/**
 * `knowledge` stays optional at the application level (a host without a
 * database or configuration exposes no knowledge service). The module-level
 * shape is the non-null branch, shared by the service factory and the plugin.
 */
export type KnowledgeConfig = NonNullable<AppConfig['knowledge']>;

export { knowledgeConfigSchema } from '@keeco/config';
