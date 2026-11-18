/**
 * Cordis Loader entry lists. `name` is the package specifier an ecosystem row
 * will use; `id` identifies an instance, independently of the plugin's name.
 * Cordis resolves declared service dependencies. Only trusted modules registered
 * by the application may resolve.
 */
export type CompositionEntry = Readonly<import('@keeco/cordis-plugin-loader').EntryOptions>;

export const platformProfile = [
  { id: 'keeco-monitor', name: '@keeco/monitor' },
  { id: 'keeco-agent-context', name: '@keeco/agent-context' },
  { id: 'keeco-foundation', name: '@keeco/foundation' }
] as const satisfies readonly CompositionEntry[];

const creatorProfile = [
  { id: 'keeco-creator-registry', name: '@keeco/creator-runtime' },
  { id: 'keeco-skill-creator', name: '@keeco/skill-creator' },
  { id: 'keeco-agent-creator', name: '@keeco/agent-creator' }
] as const satisfies readonly CompositionEntry[];

const optimizerProfile = [
  { id: 'keeco-optimization-registry', name: '@keeco/optimization-runtime' },
  { id: 'keeco-skill-optimizer', name: '@keeco/skill-optimizer' },
  { id: 'keeco-agent-optimizer', name: '@keeco/agent-optimizer' }
] as const satisfies readonly CompositionEntry[];

export const apiProfile = [
  { id: 'keeco-sessions', name: '@keeco/plugins/builtin/sessions' },
  { id: 'keeco-projects', name: '@keeco/plugins/builtin/projects' },
  { id: 'keeco-app-store', name: '@keeco/app-store' },
  { id: 'keeco-coding', name: '@keeco/plugins/builtin/coding' },
  { id: 'keeco-meeting', name: '@keeco/plugins/builtin/meeting' },
  { id: 'keeco-model-routing', name: '@keeco/plugins/builtin/model-routing' },
  { id: 'keeco-meeting-agenda', name: '@keeco/plugins/builtin/meeting-agenda' },
  { id: 'keeco-personal-todos', name: '@keeco/plugins/builtin/personal-todos' },
  { id: 'keeco-notifications', name: '@keeco/plugins/builtin/notifications' },
  { id: 'keeco-personal-files', name: '@keeco/plugins/builtin/files' },
  { id: 'keeco-benchmark-registry', name: '@keeco/evaluation/registry' },
  { id: 'keeco-evaluation', name: '@keeco/evaluation' },
  { id: 'keeco-bench-skillsbench', name: '@keeco/bench-skillsbench' },
  ...creatorProfile,
  { id: 'keeco-automation-creator', name: '@keeco/automation/creator' },
  { id: 'keeco-automation-skills', name: '@keeco/automation/skills' },
  ...optimizerProfile,
  { id: 'keeco-document', name: '@keeco/document' },
  { id: 'keeco-genui', name: '@keeco/genui' },
  { id: 'keeco-h2h', name: '@keeco/h2h' },
  { id: 'keeco-intent-router', name: '@keeco/intent-router' },
  { id: 'keeco-budget', name: '@keeco/execution-plane/budget' },
  { id: 'keeco-credentials', name: '@keeco/plugins/builtin/credentials' },
  { id: 'keeco-connections', name: '@keeco/plugins/builtin/connections' },
  { id: 'keeco-device-link', name: '@keeco/plugins/builtin/device-link' },
  { id: 'keeco-connector-http-request', name: '@keeco/plugins/builtin/connections/http-request' },
  { id: 'keeco-connector-github', name: '@keeco/plugins/builtin/connections/github' },
  { id: 'keeco-connector-gitee', name: '@keeco/plugins/builtin/connections/gitee' },
  { id: 'keeco-channel-registry', name: '@keeco/channels/registry' },
  { id: 'keeco-channels', name: '@keeco/channels' },
  ...['wecom', 'wechat', 'dingtalk', 'telegram'].map((provider) => ({
    id: `keeco-channel-${provider}`,
    name: `@keeco/channels/${provider}`
  })),
  { id: 'keeco-account-identity', name: '@keeco/identity/account-identity' },
  { id: 'keeco-team-spaces', name: '@keeco/identity/team-spaces' },
  // 2026-10-30 身份、设备与连接器的插件设计：统一主体、授权端口与新连接面。
  { id: 'keeco-identity-principal', name: '@keeco/identity/principal' },
  { id: 'keeco-identity-authorization', name: '@keeco/identity/authorization' },
  { id: 'keeco-connector-run-authority', name: '@keeco/execution-plane/connector-run-authority' },
  { id: 'keeco-connections-egress', name: '@keeco/connections/egress' },
  { id: 'keeco-connections-host-facts', name: '@keeco/connections/host-facts' },
  { id: 'keeco-connections-tools', name: '@keeco/connections/tools' },
  { id: 'keeco-connections-auth-device-code', name: '@keeco/connections/auth-device-code' },
  { id: 'keeco-connections-auth-oauth-pkce', name: '@keeco/connections/auth-oauth-pkce' },
  { id: 'keeco-connections-auth-secret-input', name: '@keeco/connections/auth-secret-input' },
  { id: 'keeco-connections-auth-mcp', name: '@keeco/connections/auth-mcp' },
  {
    id: 'keeco-connectors-http-request',
    name: '@keeco/plugins/builtin/connectors/http-request/connector'
  },
  { id: 'keeco-connectors-github', name: '@keeco/plugins/builtin/connectors/github/provider' },
  { id: 'keeco-connectors-gitee', name: '@keeco/plugins/builtin/connectors/gitee/provider' },
  { id: 'keeco-lingji-community', name: '@keeco/plugins/builtin/lingji-community' },
  { id: 'keeco-feishu', name: '@keeco/plugins/builtin/feishu' },
  { id: 'keeco-knowledge', name: '@keeco/plugins/builtin/knowledge' },
  { id: 'keeco-personal-contacts', name: '@keeco/plugins/builtin/directory' },
  { id: 'keeco-office', name: '@keeco/plugins/builtin/office' },
  { id: 'keeco-browser', name: '@keeco/plugins/builtin/browser' },
  { id: 'keeco-computer', name: '@keeco/plugins/builtin/computer' },
  { id: 'keeco-native-agent-tools', name: '@keeco/execution-plane/native-tools' },
  { id: 'keeco-sandbox', name: '@keeco/execution-plane/sandbox' },
  { id: 'keeco-execution-binding', name: '@keeco/execution-binding' },
  { id: 'keeco-agent-driver', name: '@keeco/execution-plane/agent-driver' },
  { id: 'keeco-agent-runs', name: '@keeco/execution-plane/agent-runs' },
  // P14/F06: the second graph run service over the same ledger — both
  // entrypoints (apps/api app.ts and the worker) mount it beside the loop
  // service; run-state partitioning is enforced by canServeRun, not by the
  // profile order.
  { id: 'keeco-workflow-runs', name: '@keeco/execution-plane/workflow-runs' },
  { id: 'KeeCoMem', name: '@keeco/plugins/builtin/memory' },
  { id: 'keeco-automation', name: '@keeco/automation' },
  { id: 'keeco-skills', name: '@keeco/skills' },
  { id: 'keeco-tags', name: '@keeco/tags' },
  { id: 'keeco-websearch', name: '@keeco/websearch' },
  { id: 'keeco-conversion', name: '@keeco/conversion' },
  { id: 'keeco-gateway-governed-keys', name: '@keeco/model-gateway/governed-keys' },
  { id: 'keeco-protocol-a2a', name: '@keeco/protocol-a2a' }
] as const satisfies readonly CompositionEntry[];

export const workerProfile = [
  { id: 'keeco-automation', name: '@keeco/automation' },
  { id: 'keeco-office', name: '@keeco/plugins/builtin/office' }
] as const satisfies readonly CompositionEntry[];

/** Execution worker capabilities mounted in their existing isolated scopes. */
export const workerCapabilityProfile = [
  platformProfile[1],
  ...apiProfile.filter((entry) =>
    [
      'keeco-personal-todos',
      'keeco-benchmark-registry',
      'keeco-evaluation',
      'keeco-bench-skillsbench',
      'keeco-creator-registry',
      'keeco-skill-creator',
      'keeco-agent-creator',
      'keeco-automation-creator',
      'keeco-optimization-registry',
      'keeco-skill-optimizer',
      'keeco-agent-optimizer',
      'keeco-document',
      'keeco-budget',
      'keeco-credentials',
      'keeco-connections',
      'keeco-identity-authorization',
      'keeco-connector-run-authority',
      'keeco-connections-host-facts',
      'keeco-connections-egress',
      'keeco-connections-tools',
      'keeco-connectors-http-request',
      'keeco-connectors-github',
      'keeco-connectors-gitee',
      'keeco-connector-http-request',
      'keeco-connector-github',
      'keeco-connector-gitee',
      'keeco-native-agent-tools',
      'keeco-knowledge',
      'keeco-personal-contacts',
      'keeco-agent-driver',
      'keeco-agent-runs',
      'keeco-workflow-runs',
      'keeco-websearch'
    ].includes(entry.id)
  )
] as const satisfies readonly CompositionEntry[];

/** Per-call Office scope. It does not carry the worker's other rows. */
export const officeScopeProfile = [
  { id: 'keeco-office', name: '@keeco/plugins/builtin/office' }
] as const satisfies readonly CompositionEntry[];

/**
 * The host checks these exact peer versions before any bundle is mounted
 * (P10: the local kernel identity — same names/versions as
 * `harnessHostPeers` in @keeco/harness). Publications sealed under the old
 * upstream names do not silently re-validate; they must be re-published.
 */
export const cordisHost = {
  '@keeco/cordis': '0.1.0',
  '@keeco/cordis-plugin-loader': '0.1.0'
} as const;

export const platformBundle = {
  id: '@keeco/platform',
  version: '0.1.0',
  entries: platformProfile,
  peers: cordisHost
} as const;

export const apiBundle = {
  id: '@keeco/api',
  version: '0.1.0',
  entries: apiProfile,
  peers: cordisHost
} as const;

export const workerBundle = {
  id: '@keeco/worker',
  version: '0.1.0',
  entries: workerProfile,
  peers: cordisHost
} as const;

export const workerCapabilityBundle = {
  id: '@keeco/worker-capabilities',
  version: '0.1.0',
  entries: workerCapabilityProfile,
  peers: cordisHost
} as const;

export const officeScopeBundle = {
  id: '@keeco/office-scope',
  version: '0.1.0',
  entries: officeScopeProfile,
  peers: cordisHost
} as const;

/**
 * Personal-local data slice (edge-cloud stage A, interfaces.md §7). The
 * sessions rows are A1; the model-catalog row joins with the A2 slice (the
 * composition factory disables it until then). The composition plugin itself
 * lives in ../personal-local.ts.
 */
export const personalLocalProfile = [
  ...creatorProfile,
  ...optimizerProfile,
  { id: 'keeco-tags', name: '@keeco/tags' },
  { id: 'keeco-system-calendar', name: '@keeco/plugins/builtin/system-calendar', disabled: true },
  { id: 'keeco-data-chat', name: '@keeco/plugins/builtin/data', disabled: true },
  { id: 'keeco-personal-contacts', name: '@keeco/plugins/builtin/directory', disabled: true },
  { id: 'keeco-automation', name: '@keeco/automation' },
  { id: 'keeco-automation-skills', name: '@keeco/automation/skills' },
  { id: 'keeco-whiteboard', name: '@keeco/plugins/builtin/whiteboard', disabled: true },
  { id: 'keeco-coding', name: '@keeco/plugins/builtin/coding' },
  { id: 'KeeCoMem', name: '@keeco/plugins/builtin/memory' },
  { id: 'keeco-speech', name: '@keeco/plugins/builtin/speech' },
  { id: 'keeco-meeting', name: '@keeco/plugins/builtin/meeting', disabled: true },
  { id: 'keeco-model-routing', name: '@keeco/plugins/builtin/model-routing' },
  { id: 'keeco-meeting-agenda', name: '@keeco/plugins/builtin/meeting-agenda', disabled: true },
  { id: 'keeco-personal-todos', name: '@keeco/plugins/builtin/personal-todos', disabled: true },
  { id: 'keeco-notifications', name: '@keeco/plugins/builtin/notifications', disabled: true },
  { id: 'keeco-personal-files', name: '@keeco/plugins/builtin/files', disabled: true },
  {
    id: 'keeco-connector-tencent-meeting',
    name: '@keeco/plugins/builtin/connections/tencent-meeting'
  },
  { id: 'keeco-credentials', name: '@keeco/plugins/builtin/credentials' },
  { id: 'keeco-connections', name: '@keeco/plugins/builtin/connections' },
  { id: 'keeco-device-link', name: '@keeco/plugins/builtin/device-link', disabled: true },
  { id: 'keeco-host-network', name: '@keeco/plugins/builtin/connections/host-network' },
  { id: 'keeco-device-discovery', name: '@keeco/plugins/builtin/connections/device-discovery' },
  { id: 'keeco-enterprise-link', name: '@keeco/plugins/builtin/enterprise-link', disabled: true },
  { id: 'keeco-connector-http-request', name: '@keeco/plugins/builtin/connections/http-request' },
  { id: 'keeco-connector-github', name: '@keeco/plugins/builtin/connections/github' },
  { id: 'keeco-connector-gitee', name: '@keeco/plugins/builtin/connections/gitee' },
  { id: 'personal-local-storage', name: '@keeco/storage-sqlite' },
  { id: 'keeco-app-store', name: '@keeco/app-store' },
  { id: 'keeco-app-store-external-containers', name: '@keeco/app-store/external-containers' },
  { id: 'keeco-sessions', name: '@keeco/plugins/builtin/sessions', disabled: true },
  { id: 'keeco-projects', name: '@keeco/plugins/builtin/projects', disabled: true },
  { id: 'personal-local-sessions', name: '@keeco/personal-local-sessions' },
  { id: 'personal-local-model-catalog', name: '@keeco/personal-local-model-catalog' },
  // 2026-10-30 身份、设备与连接器的插件设计：本机所有者主体与新连接面
  //（无云端主体行；CLI 认证方式只在本地宿主登记）。
  { id: 'keeco-identity-local-owner-principal', name: '@keeco/identity/local-owner-principal' },
  { id: 'keeco-identity-authorization', name: '@keeco/identity/authorization' },
  { id: 'keeco-connector-run-authority', name: '@keeco/execution-plane/connector-run-authority' },
  { id: 'keeco-connections-egress', name: '@keeco/connections/egress' },
  { id: 'keeco-connections-host-facts', name: '@keeco/connections/host-facts' },
  { id: 'keeco-connections-tools', name: '@keeco/connections/tools' },
  { id: 'keeco-connections-auth-device-code', name: '@keeco/connections/auth-device-code' },
  { id: 'keeco-connections-auth-oauth-pkce', name: '@keeco/connections/auth-oauth-pkce' },
  { id: 'keeco-connections-auth-secret-input', name: '@keeco/connections/auth-secret-input' },
  { id: 'keeco-connections-auth-mcp', name: '@keeco/connections/auth-mcp' },
  { id: 'keeco-connections-auth-cli', name: '@keeco/connections/auth-cli' },
  {
    id: 'keeco-connectors-http-request',
    name: '@keeco/plugins/builtin/connectors/http-request/connector'
  },
  { id: 'keeco-connectors-github', name: '@keeco/plugins/builtin/connectors/github/provider' },
  { id: 'keeco-lingji-community', name: '@keeco/plugins/builtin/lingji-community', disabled: true },
  { id: 'keeco-connectors-gitee', name: '@keeco/plugins/builtin/connectors/gitee/provider' },
  {
    id: 'keeco-knowledge-subscription',
    name: '@keeco/plugins/builtin/knowledge-subscription',
    disabled: true
  },
  { id: 'keeco-appweave', name: '@keeco/plugins/builtin/appweave', disabled: true },
  { id: 'keeco-klein', name: '@keeco/plugins/builtin/klein', disabled: true },
  { id: 'keeco-feishu', name: '@keeco/plugins/builtin/feishu', disabled: true }
] as const satisfies readonly CompositionEntry[];

export const personalLocalBundle = {
  id: '@keeco/personal-local',
  version: '0.1.0',
  entries: personalLocalProfile,
  peers: cordisHost
} as const;

/** Native hosts select the same business entries; host facilities remain separate adapters. */
export const mobileProfile = [
  ...['photos', 'contacts', 'sms', 'device-actions'].map((name) => ({
    id: 'keeco-system-' + name,
    name: '@keeco/plugins/builtin/system-' + name,
    disabled: true
  })),
  { id: 'keeco-device-execution', name: '@keeco/plugins/builtin/device-execution', disabled: true },
  ...personalLocalProfile
    .filter((entry) =>
      [
        'keeco-enterprise-link',
        'keeco-device-link',
        'KeeCoMem',
        'keeco-meeting',
        'keeco-personal-todos',
        'keeco-personal-contacts',
        'keeco-meeting-agenda',
        'keeco-notifications',
        'keeco-system-calendar',
        'keeco-personal-files',
        'keeco-sessions',
        'keeco-projects'
      ].includes(entry.id)
    )
    .map((entry) => (entry.id === 'keeco-meeting' ? { ...entry, disabled: false } : entry)),
  ...officeScopeProfile
];
