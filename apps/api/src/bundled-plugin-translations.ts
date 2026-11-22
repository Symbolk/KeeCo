import { pluginCatalogEnglish } from '@keeco/plugins/composition/catalog-metadata';
import { bundledContentDisplay } from '@keeco/plugins/composition/content-display';
export { bundledPluginTagEnglish } from '@keeco/plugins/catalog/tag-translations';
export const bundledPluginEnglish: Readonly<Record<string, readonly [string, string]>> = {
  ...{
    'plugin-resources': [
      'Plugin resources',
      'Manage published skill and agent versions, installations and session selections.'
    ],
    sandbox: [
      'Code execution environment',
      'Isolated files and commands for authorized debugging and execution.'
    ],
    foundation: [
      'Plugin lifecycle',
      'Record plugin loading and disposal events for runtime diagnostics.'
    ],
    monitor: ['Runtime monitoring', 'Record bounded diagnostics and expose runtime status.'],
    'agent-context': ['Agent context', 'Provide conversation, memory and task context to agents.'],
    identity: ['Account identity', 'Manage accounts, sign-in methods and login sessions.'],
    'team-spaces': ['Team membership', 'Manage team membership and resource scopes.'],
    'personal-local-storage': [
      'Local data storage',
      'Store application data in the local SQLite database.'
    ],
    'personal-local-sessions': [
      'Local conversation storage',
      'Store local projects, conversations, messages and resource links.'
    ],
    'personal-local-model-catalog': [
      'Local model catalog',
      'Store local model settings, catalog entries and published versions.'
    ],
    'personal-local-runs': [
      'Local task execution',
      'Record local tasks, tool calls and execution state to support recovery after interruption.'
    ],
    budget: [
      'Budgets and usage',
      'Manage execution rate limits and model and tool usage accounting.'
    ],
    'native-tools': ['Native tools', 'Provide trusted task execution tools to agents.'],
    'execution-binding': [
      'Execution bindings',
      'Resolve resource and plugin bindings for execution.'
    ],
    'agent-driver': ['Agent driver', 'Provide trusted model invocation and execution drivers.'],
    'agent-loop': [
      'Agent execution',
      'Advance agent tasks, record call results and handle failure recovery.'
    ],
    tags: ['Tag service', 'Maintain tags used by capability and model catalogs.'],
    'governed-keys': ['Managed gateway keys', 'Manage model gateway keys for service accounts.'],
    'app-store': [
      'Resource publishing and installation',
      'Manage resource releases, installations and access.'
    ],
    'identity-principal': [
      'Request identity',
      'Resolve verified requests to their acting principal.'
    ],
    'identity-authorization': [
      'Operation authorization',
      'Check permissions for the acting principal and requested operation.'
    ],
    'identity-local-owner-principal': [
      'Device owner identity',
      'Resolve the local owner on the trusted host.'
    ],
    'app-store-external-containers': [
      'External application data',
      'Isolate external application data by installation.'
    ]
  },
  ...pluginCatalogEnglish,
  ...Object.fromEntries([...bundledContentDisplay].map(([key, display]) => [key, display.english]))
};
