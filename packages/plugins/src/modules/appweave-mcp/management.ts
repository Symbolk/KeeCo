import type { PluginServicePanel, PluginServiceText, PluginServiceView } from '@keeco/contracts';

export interface AppweaveServerStatus {
  readonly state: 'running' | 'starting' | 'stopped' | 'failed';
  readonly reason?: 'toolchain' | 'port' | 'engine' | 'connection';
  /** Engine service states by id (tracer-webapp / context-model / tracer-db / build-orchestrator). */
  readonly engines: Readonly<Record<string, string>>;
  readonly workspace?: string;
  readonly connection?: { readonly installationId: string; readonly tools: number };
}

const localized = (zh: string, en: string) => ({ 'zh-CN': zh, en });

export const appweaveCatalog = {
  section: 'lingji',
  purpose: 'agents',
  servicePanel: {
    label: localized('织语引擎栈', 'AppWeave engines'),
    heading: localized('引擎服务', 'Engine services'),
    installHint: localized(
      '首次安装会获取并构建引擎栈（需要几分钟），然后自动启动四个引擎服务并接入 MCP 工具。',
      'The first installation downloads and builds the engines. This can take a few minutes. All four engines then start and connect to the MCP tools.'
    ),
    failures: {
      appweave_install_failed: localized(
        '织语插件安装失败。请刷新插件状态后重试。',
        'AppWeave could not be installed. Refresh the plugin status and retry.'
      ),
      appweave_server_unavailable: localized(
        '当前宿主未配置织语引擎服务。',
        'AppWeave engines are not configured on this host.'
      ),
      appweave_port_foreign: localized(
        '织语引擎端口已被占用。请释放端口或更新配置后重试。',
        'An AppWeave engine port is in use. Free the port or update the configuration and retry.'
      ),
      appweave_toolchain_failed: localized(
        '获取或构建固定版本的引擎栈失败，请检查网络与凭据后重试。',
        'Could not download or build the pinned engine version. Check your connection and credentials, then retry.'
      ),
      appweave_connect_failed: localized(
        '无法连接织语 MCP 服务。请检查引擎状态后重试启动。',
        'Could not connect to the AppWeave MCP service. Check the engine status and retry startup.'
      ),
      appweave_engine_failed: localized(
        '织语引擎启动失败。请查看宿主日志后重试启动。',
        'AppWeave engines could not start. Check the host log and retry startup.'
      )
    }
  } satisfies PluginServicePanel
} as const;

const engineLabels: Record<string, PluginServiceText> = {
  'tracer-webapp': localized('行为采集', 'Activity capture'),
  'context-model': localized('语境模型', 'Context model'),
  'tracer-db': localized('数据库探针', 'Database probe'),
  'build-orchestrator': localized('织语工作台', 'AppWeave workbench')
};

const states = {
  starting: [
    localized('引擎栈启动中', 'Starting engines'),
    localized('引擎服务正在启动，请稍候。', 'The engine services are starting.')
  ],
  connecting: [
    localized('MCP 连接建立中', 'Connecting to MCP'),
    localized(
      '引擎服务在线，正在接入 MCP 工具目录。',
      'The engines are online. Connecting to the MCP tool catalog.'
    )
  ],
  running: [
    localized('织语引擎栈运行中', 'AppWeave engines running'),
    localized(
      '四个引擎服务在线，MCP 工具已接入会话。',
      'All four engines are online. MCP tools are available in sessions.'
    )
  ],
  partial: [
    localized('部分引擎服务在线', 'Some engines are online'),
    localized(
      '未在线的引擎对应的工具会报告服务离线。',
      'Tools that use an offline engine will report that service as unavailable.'
    )
  ],
  port: [
    localized('引擎端口被占用', 'Engine port in use'),
    localized(
      '固定端口上有其他程序。释放端口或在配置中更换 appweaveMcp.ports 后重试。',
      'Another program is using a configured port. Free the port or update appweaveMcp.ports and retry.'
    )
  ],
  toolchain: [
    localized('引擎栈获取失败', 'Engine setup failed'),
    localized(
      '获取或构建固定版本的引擎栈失败，请检查网络与凭据后重试。',
      'Could not download or build the pinned engine version. Check your connection and credentials, then retry.'
    )
  ],
  engine: [
    localized('引擎启动失败', 'Engine startup failed'),
    localized(
      '请查看宿主日志（AppWeave engine supervisor）后重试。',
      'Check the AppWeave engine supervisor messages in the host log, then retry.'
    )
  ],
  stopped: [
    localized('引擎栈未启动', 'Engines stopped'),
    localized(
      '安装完成后引擎会随宿主启动；也可以现在手动启动。',
      'Once installed, the engines start with the host. You can also start them now.'
    )
  ]
} as const;

export function appweaveServiceView(status: AppweaveServerStatus): PluginServiceView {
  const items = Object.keys(status.engines).length
    ? Object.entries(engineLabels).map(([id, label]) => ({
        id,
        label,
        value: status.engines[id] ?? '—'
      }))
    : [];
  let state: keyof typeof states = status.state === 'failed' ? 'engine' : status.state;
  if (
    status.state === 'running' &&
    !Object.keys(engineLabels).every((id) => status.engines[id] === 'healthy')
  )
    state = 'partial';
  if (status.state === 'starting' && status.reason === 'connection') state = 'connecting';
  if (status.state === 'failed' && (status.reason === 'port' || status.reason === 'toolchain'))
    state = status.reason;
  const [title, detail] = states[state];
  return {
    title,
    detail,
    items,
    action: state === 'running' || status.state === 'starting' ? 'refresh' : 'start',
    ...(status.state === 'starting' ? { pending: true } : {})
  };
}
