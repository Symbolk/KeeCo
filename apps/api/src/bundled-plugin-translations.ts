/** Maintained alongside the bundled Chinese catalog; keys are stable package aliases. */
export const bundledPluginEnglish: Readonly<Record<string, readonly [string, string]>> = {
  'lingji-community': [
    'Lingji Community',
    'Search community skills, plugins and agents, and connect an account to submit contributions.'
  ],
  'system-calendar': [
    'System calendar',
    'Read and update system calendars through authorized device interfaces.'
  ],
  'knowledge-subscription': [
    'Knowledge subscriptions',
    'Deliver sourced news briefs and videos to the current session.'
  ],
  appweave: [
    'Lingji AppWeave',
    'Model business workflows from authorized websites or database schemas and build skills from evidence.'
  ],
  klein: [
    'Klein',
    'Compile authorized frontend source into a website plugin with its own Klein Runtime.'
  ],
  sessions: [
    'Shared sessions',
    'Maintain sessions, input queues and execution records for authorized session plugins.'
  ],
  projects: [
    'Project resources',
    'Maintain shared project, file and workspace storage with resource authorization.'
  ],
  'app-store': [
    'Resource publishing and installation',
    'Manage resource releases, installations and access.'
  ],
  'model-routing': ['Model routing', 'Select available models using saved routing preferences.'],
  'personal-todos': ['To-dos', 'Maintain to-do items, due dates and completion status.'],
  notifications: ['Notifications', 'Read and update notification state for the current owner.'],
  'personal-files': ['Personal files', 'Access authorized files and their versions.'],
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
  'connector-run-authority': [
    'External application authorization',
    'Verify run identity and permission for external application calls.'
  ],
  'connections-egress': [
    'External request policy',
    'Check external destinations and outbound request conditions.'
  ],
  'connections-host-facts': [
    'Host capabilities',
    'Report platform capabilities supplied by this host.'
  ],
  'connections-tools': [
    'External application tools',
    'Expose tool operations registered by external applications.'
  ],
  'connections-auth-device-code': [
    'Device code authorization',
    'Use the provider’s device code authorization flow.'
  ],
  'connections-auth-oauth-pkce': [
    'OAuth with PKCE',
    'Authorize through the provider using a PKCE challenge.'
  ],
  'connections-auth-client-credentials': [
    'Client credentials',
    'Obtain access tokens using server-side application credentials.'
  ],
  'connections-auth-secret-input': [
    'Secret credentials',
    'Accept secret credentials required by an external application.'
  ],
  'connections-auth-mcp': ['MCP authorization', 'Handle authorization for MCP service access.'],
  'connections-auth-cli': [
    'Command-line authorization',
    'Authorize through host-supported command-line flows.'
  ],
  'connectors-http-request': [
    'HTTP request adapter',
    'Send HTTP requests for configured external services.'
  ],
  'connectors-github': [
    'GitHub service adapter',
    'Provide server-side operations for the GitHub application.'
  ],
  'connectors-gitee': [
    'Gitee service adapter',
    'Provide server-side operations for the Gitee application.'
  ],

  'data-chat': ['Data analysis', 'Query authorized data sources from a session.'],
  'personal-contacts': [
    'Personal contacts',
    'Find and maintain contacts belonging to the local owner.'
  ],
  'app-store-external-containers': [
    'External application data',
    'Isolate external application data by installation.'
  ],
  feishu: ['Feishu', 'Connect Feishu calendars, messages and your organization directory.'],
  'connector-tencent-meeting': [
    'Tencent Meeting',
    'Read authorized meetings using browser authorization or a calendar sync account.'
  ],
  'benchmark-registry': [
    'Benchmark catalog',
    'Register evaluation benchmarks and their versions for skill evaluation.'
  ],
  evaluation: [
    'Skill evaluation',
    'Run skill evaluation plans and record trial results, progress and evidence.'
  ],
  'bench-skillsbench': [
    'SkillsBench evaluation',
    'Use SkillsBench tasks for skill development and independent validation.'
  ],
  genui: [
    'Interactive cards',
    'Show forms, choices and data cards in conversations using registered protocols, and handle user responses.'
  ],
  h2h: [
    'Personal companion',
    'Maintain personal companion conversations and their relationship context.'
  ],
  'intent-router': [
    'Conversation navigation',
    'Suggest projects and conversations based on user intent, leaving the destination choice to the user.'
  ],
  knowledge: ['Knowledge base', 'Import, index and search authorized knowledge base material.'],
  directory: ['Directory', 'Look up authorized member, department and organization information.'],
  browser: [
    'Browser control',
    'Read pages and perform authorized actions through a connected browser.'
  ],
  computer: [
    'Computer control',
    'View the screen and perform authorized keyboard and mouse actions through the trusted host.'
  ],
  speech: [
    'Speech transcription',
    'Transcribe audio using configured speech services and manage transcription connections.'
  ],
  'meeting-agenda': [
    'Meeting agenda',
    'Sync meetings from connected calendars and manage reminders and linked conversations.'
  ],
  connections: [
    'Connection management',
    'Manage external service connections, account grants and credential updates, and invoke authorized operations.'
  ],
  'device-link': [
    'KeeCo device connections',
    'Pair KeeCo devices and manage connections between them.'
  ],
  'enterprise-link': [
    'Enterprise connections',
    'Connect to enterprise services and manage authorized connections.'
  ],
  'connector-devices': [
    'Device connections',
    'List paired devices and their connection status in the connection catalog.'
  ],
  'host-network': [
    'Host network',
    'Read local network addresses for device discovery and connections.'
  ],
  'device-discovery': [
    'LAN device discovery',
    'Discover KeeCo devices on the local network for the user to select and pair.'
  ],
  'peer-connections': [
    'Device pairing',
    'Manage device pairing, encrypted connections and resource access grants.'
  ],
  'connector-http-request': [
    'HTTP requests',
    'Send GET or POST requests to authorized HTTPS services and return their responses.'
  ],
  'connector-github': [
    'GitHub',
    'Connect a GitHub account to read repositories and branches and perform supported repository operations within granted scopes.'
  ],
  'connector-gitee': [
    'Gitee',
    'Connect a Gitee account to read repositories and branches and perform supported repository operations within granted scopes.'
  ],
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
  whiteboard: ['Whiteboard', 'Create and edit whiteboards with shapes, connectors and text.'],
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
    'Plugin lifecycle',
    'Record plugin loading and disposal events for runtime diagnostics.'
  ],
  skills: ['Skill runtime', 'Manage skill publication, content access and usage grants.'],
  'workflow-runs': [
    'Workflow runtime',
    'Execute workflow steps, persist runtime state and handle waiting and recovery.'
  ],
  monitor: ['Runtime monitoring', 'Record bounded diagnostics and expose runtime status.'],
  'agent-context': ['Agent context', 'Provide conversation, memory and task context to agents.'],
  identity: ['Account identity', 'Manage accounts, sign-in methods and login sessions.'],
  'team-spaces': ['Team membership', 'Manage team membership and resource scopes.'],
  document: [
    'Document management',
    'Store document versions, change proposals and operation receipts.'
  ],
  office: ['Office documents', 'Create, inspect and modify Word, Excel and PowerPoint files.'],
  credentials: [
    'Credentials',
    'Encrypt credentials for plugins and service connections and provide authorized access.'
  ],
  'channel-registry': ['Channel registry', 'Register, replace and revoke channel adapters.'],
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
  'agent-loop': [
    'Agent execution',
    'Advance agent tasks, record call results and handle failure recovery.'
  ],
  memory: ['Memory', 'Store conversation memories for retrieval by authorized agents.'],
  automation: ['Automation tasks', 'Create, manage and execute automation tasks and view results.'],
  'automation-skills': [
    'Automation task skills',
    'Provide instructions for task creation, management, approvals and results.'
  ],
  tags: ['Tag service', 'Maintain tags used by capability and model catalogs.'],
  websearch: [
    'Web search',
    'Use configured search and page reading services under resource policies.'
  ],
  conversion: ['Skill conversion', 'Turn task experience into skill candidates for review.'],
  'governed-keys': ['Managed gateway keys', 'Manage model gateway keys for service accounts.'],
  a2a: ['A2A protocol', 'Provide authorized A2A access to published agents.']
};

export const bundledPluginTagEnglish: Readonly<Record<string, string>> = {
  社区: 'Community',
  市场: 'Marketplace',
  项目: 'Projects',
  文件: 'Files',
  会议: 'Meetings',
  技能: 'Skills',
  新闻: 'News',
  数据库: 'Databases',
  源码编译: 'Source compilation',
  开发: 'Development',
  代码: 'Code',
  评测: 'Evaluation',
  目录: 'Catalog',
  交互: 'Interaction',
  会话: 'Conversations',
  陪伴: 'Companionship',
  导航: 'Navigation',
  创建: 'Creation',
  运行: 'Runtime',
  优化: 'Optimization',
  自动化: 'Automation',
  执行: 'Execution',
  智能体: 'Agents',
  诊断: 'Diagnostics',
  授权: 'Authorization',
  工作流: 'Workflows',
  上下文: 'Context',
  账号: 'Accounts',
  身份: 'Identity',
  团队: 'Teams',
  文档: 'Documents',
  编辑: 'Editing',
  办公: 'Office',
  白板: 'Whiteboard',
  绘图: 'Drawing',
  知识: 'Knowledge',
  检索: 'Search',
  通讯录: 'Directory',
  协作: 'Collaboration',
  浏览器: 'Browser',
  工具: 'Tools',
  桌面: 'Desktop',
  语音: 'Speech',
  转写: 'Transcription',
  日程: 'Agenda',
  日历: 'Calendar',
  连接: 'Connections',
  设备: 'Devices',
  网络: 'Network',
  发现: 'Discovery',
  数据: 'Data',
  存储: 'Storage',
  模型: 'Models',
  任务: 'Tasks',
  凭据: 'Credentials',
  渠道: 'Channels',
  飞书: 'Feishu',
  企业微信: 'WeCom',
  微信: 'WeChat',
  钉钉: 'DingTalk',
  Telegram: 'Telegram',
  预算: 'Budgets',
  用量: 'Usage',
  记忆: 'Memory',
  定时: 'Scheduling',
  标签: 'Tags',
  协议: 'Protocols'
};
