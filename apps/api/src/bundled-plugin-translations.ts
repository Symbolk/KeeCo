/** Maintained alongside the bundled Chinese catalog; keys are stable package aliases. */
export const bundledPluginEnglish: Readonly<Record<string, readonly [string, string]>> = {
  meeting: [
    'Meetings',
    'Record, transcribe and organize meetings in shared conversations, with bundled review and analysis skills.'
  ],
  coding: [
    'Coding',
    'Versioned skills for requirements, implementation, verification, Git and code review.'
  ],
  'creator-registry': [
    'Creation registry',
    'Connect conversation requests, drafts and publication handlers.'
  ],
  'optimization-registry': [
    'Optimization registry',
    'Coordinate optimization handlers, candidate evaluation and adoption.'
  ],
  'automation-creator': [
    'Automation creator',
    'Prepare scheduled task drafts in a conversation and publish after confirmation.'
  ],
  sandbox: [
    'Code execution environment',
    'Isolated files and commands for authorized debugging and execution.'
  ],
  'agent-creator': [
    'Agent creator',
    'Create agents and supporting skills, test them and confirm publication.'
  ],
  'skill-creator': [
    'Skill creator',
    'Create, test and confirm publication of personal skills in a conversation.'
  ],
  'agent-optimizer': [
    'Agent optimizer',
    'Evaluate instruction candidates against pinned models and dependencies before adoption.'
  ],
  'skill-optimizer': [
    'Skill optimizer',
    'Improve skill instructions using development cases and independent validation.'
  ],
  foundation: [
    'Cordis foundation',
    'Observe activation and disposal of the Cordis foundation scope.'
  ],
  skills: ['Skill runtime', 'Compose skill publication, reading and authorization services.'],
  'workflow-runs': [
    'Workflow runtime',
    'Execute workflow graphs using the durable execution ledger.'
  ],
  monitor: ['Runtime monitoring', 'Record bounded diagnostics and expose runtime status.'],
  'agent-context': ['Agent context', 'Provide conversation, memory and task context to agents.'],
  identity: ['Account identity', 'Maintain account and session identities.'],
  'team-spaces': ['Team membership', 'Manage team membership and resource scopes.'],
  document: ['Document', 'Store document versions, proposals and verifiable change receipts.'],
  office: ['Office', 'Create, inspect and modify Office files within Document.'],
  credentials: [
    'Credentials',
    'Seal credentials by plugin and installation. Configuration views expose only configured status.'
  ],
  'channel-registry': ['Channel registry', 'Register, replace and revoke channel adapters.'],
  'feishu-channel': ['Feishu channel', 'Receive and send authorized Feishu messages.'],
  'wecom-channel': ['WeCom channel', 'Receive and send authorized WeCom messages.'],
  'wechat-channel': ['WeChat channel', 'Adapt messages for configured WeChat official accounts.'],
  'dingtalk-channel': ['DingTalk channel', 'Send authorized DingTalk messages.'],
  'telegram-channel': ['Telegram channel', 'Adapt messages for configured Telegram connections.'],
  channels: ['Channel runtime', 'Handle channel input, delivery and durable recovery.'],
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
  'agent-loop': ['Agent loop', 'Drive durable runs, calls and failure recovery.'],
  memory: ['KeeCoMem', 'Store conversation memories for retrieval by authorized agents.'],
  automation: ['Scheduled tasks', 'Schedule tasks and recover execution from the durable ledger.'],
  tags: ['Tag service', 'Maintain tags used by capability and model catalogs.'],
  websearch: [
    'Web search',
    'Use configured search and page reading services under resource policies.'
  ],
  conversion: ['Skill conversion', 'Turn task experience into skill candidates for review.'],
  'governed-keys': ['Managed gateway keys', 'Manage model gateway keys for service accounts.'],
  a2a: ['A2A protocol', 'Provide authorized A2A access to published agents.']
};
