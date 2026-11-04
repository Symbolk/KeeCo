import { access, stat } from 'node:fs/promises';
import { constants } from 'node:fs';
import {
  discoverNativeAcp,
  isNativeAcpProvider,
  nativeAcpDefinitions,
  nativeAcpProviders
} from './native-acp-config.js';
import { probePlatformIsolation } from '@keeco/agent-runtime';
import type { ExternalAgentAvailability, ExternalAgentProvider } from '@keeco/contracts';
import { desktopCodexConfig, type CodexConnectionConfig } from './codex.js';
import { desktopClaudeConfig, type ClaudeConnectionConfig } from './claude.js';
import { desktopOpenCodeConfig, type OpenCodeConnectionConfig } from './opencode.js';
import {
  desktopAgentConfig,
  desktopAgentInstallation,
  type DesktopAgentConnectionConfig
} from './desktop-connection.js';
import {
  AI4S_SERVICES,
  Ai4sHttpClient,
  ai4sDefaultBaseUrl,
  ai4sServiceFor,
  isAi4sProvider,
  type Ai4sConnectionConfig
} from './ai4s.js';

export const externalAgentDefinitions = [
  {
    provider: 'codex',
    name: 'Codex',
    aliases: ['codex'],
    installationUrl: 'https://developers.openai.com/codex/cli/'
  },
  {
    provider: 'claude-code',
    name: 'Claude Code',
    aliases: ['claude', 'claude-code'],
    installationUrl: 'https://code.claude.com/docs/en/setup'
  },
  {
    provider: 'opencode',
    name: 'OpenCode',
    aliases: ['opencode'],
    installationUrl: 'https://opencode.ai/docs/'
  },
  { provider: 'zcode', name: 'ZCode', aliases: ['zcode'], installationUrl: 'https://zcode.z.ai/' },
  {
    provider: 'workbuddy',
    name: 'WorkBuddy',
    aliases: ['workbuddy'],
    installationUrl: 'https://www.workbuddy.ai/'
  },
  ...nativeAcpProviders.map((provider) => ({ provider, ...nativeAcpDefinitions[provider] })),
  {
    provider: 'kimi-work',
    name: 'Kimi Work',
    aliases: ['kimiwork', 'kimi-work', 'kimi办公'],
    installationUrl: 'https://www.kimi.com/products/kimi-work'
  }
  ,
  ...AI4S_SERVICES.map((service) => ({
    provider: service.provider,
    name: service.name,
    aliases: [service.agentName],
    installationUrl: ''
  }))
] as const;
export type ExternalAgentConfigurations = {
  cursor?: DesktopAgentConnectionConfig | null | undefined;
  'deepseek-harness'?: DesktopAgentConnectionConfig | null | undefined;
  openclaw?: DesktopAgentConnectionConfig | null | undefined;
  'hermes-agent'?: DesktopAgentConnectionConfig | null | undefined;
  codex?: CodexConnectionConfig | null | undefined;
  claudeCode?: ClaudeConnectionConfig | null | undefined;
  zcode?: DesktopAgentConnectionConfig | null | undefined;
  workbuddy?: DesktopAgentConnectionConfig | null | undefined;
  opencode?: OpenCodeConnectionConfig | null | undefined;
  'ai4s-laser-health-monitor'?: Ai4sConnectionConfig | null | undefined;
  'ai4s-steel-fault-diagnosis'?: Ai4sConnectionConfig | null | undefined;
  'ai4s-multiagent-verification'?: Ai4sConnectionConfig | null | undefined;
  'ai4s-market-regulation'?: Ai4sConnectionConfig | null | undefined;
  'ai4s-equity-valuation'?: Ai4sConnectionConfig | null | undefined;
  'ai4s-space-data-quality'?: Ai4sConnectionConfig | null | undefined;
  'ai4s-capacity-scheduling'?: Ai4sConnectionConfig | null | undefined;
  'ai4s-impeller-process'?: Ai4sConnectionConfig | null | undefined;
  'ai4s-karyotype'?: Ai4sConnectionConfig | null | undefined;
};
export class DesktopExternalAgentDiscovery {
  private states = new Map<ExternalAgentProvider, ExternalAgentAvailability>();
  constructor(
    private readonly configured: ExternalAgentConfigurations,
    private readonly root: string,
    private readonly path: string
  ) {}

  scanPending() {
    return Promise.resolve([]);
  }

  async configuration(
    provider: ExternalAgentProvider
  ): Promise<
    | CodexConnectionConfig
    | ClaudeConnectionConfig
    | OpenCodeConnectionConfig
    | DesktopAgentConnectionConfig
    | Ai4sConnectionConfig
    | null
  > {
    if (provider === 'kimi-work') return null;
    if (isAi4sProvider(provider)) {
      const service = ai4sServiceFor(provider)!;
      const staticConfig = (this.configured as Record<string, Ai4sConnectionConfig | null | undefined>)[provider];
      return {
        provider,
        baseUrl: staticConfig?.baseUrl || ai4sDefaultBaseUrl(service.port),
        timeoutMs: service.timeoutMs,
        modelSource: 'external-private' as const,
        ...(staticConfig?.tokenRef ? { tokenRef: staticConfig.tokenRef } : {})
      };
    }
    if (isNativeAcpProvider(provider))
      return this.configured[provider] !== undefined
        ? this.configured[provider]
        : (await discoverNativeAcp(provider, this.root, this.path)).config;

    if (provider === 'codex')
      return desktopCodexConfig(this.configured.codex, this.root, this.path);
    if (provider === 'claude-code')
      return desktopClaudeConfig(this.configured.claudeCode, this.root, this.path);
    if (provider === 'zcode' || provider === 'workbuddy')
      return desktopAgentConfig(provider, this.configured[provider], this.root);
    return desktopOpenCodeConfig(this.configured.opencode, this.root, this.path);
  }

  /** Read-only fixed-location discovery: never executes a candidate or reads credentials. */
  async scan(): Promise<ExternalAgentAvailability[]> {
    return Promise.all(
      externalAgentDefinitions.map(async (definition) => {
        if (definition.provider === 'kimi-work') {
          const installed = await access(
            '/Applications/Kimi.app/Contents/Resources/resources/daimon-bundle/app/daimon/dist/src/runner/cli.js'
          ).then(
            () => true,
            () => false
          );
          const view: ExternalAgentAvailability = {
            ...definition,
            aliases: [...definition.aliases],
            installed,
            available: false,
            state: installed ? 'unsupported' : 'not-installed',
            message: installed ? '可查看已有会话，受控续聊尚未接通' : '未检测到 Kimi Work 桌面版',
            authentication: 'not-checked'
          };
          this.states.set(definition.provider, view);
          return view;
        }
        if (isAi4sProvider(definition.provider)) {
          // HTTP service liveness probe, not a local executable check.
          const config = (await this.configuration(definition.provider)) as
            | Ai4sConnectionConfig
            | null;
          let state: ExternalAgentAvailability['state'] = 'connection-required';
          let message = '请在设置中配置服务地址后重新扫描';
          if (config && config.baseUrl) {
            const reachable = await new Ai4sHttpClient(config)
              .fetchCard()
              .then(() => true, () => false);
            if (reachable) {
              state = 'available';
              message = '服务可达；推理为本地纯算法，不自动共享记忆';
            } else {
              state = 'connection-required';
              message = `服务不可达：${config.baseUrl}`;
            }
          }
          const ai4sView: ExternalAgentAvailability = {
            ...definition,
            aliases: [...definition.aliases],
            installed: state === 'available',
            available: state === 'available',
            state,
            message,
            authentication: config?.tokenRef ? 'configured' : 'not-checked'
          };
          this.states.set(definition.provider, ai4sView);
          return ai4sView;
        }
        const config = (await this.configuration(definition.provider)) as
          | CodexConnectionConfig
          | ClaudeConnectionConfig
          | OpenCodeConnectionConfig
          | DesktopAgentConnectionConfig
          | null;
        const disabled =
          this.configured[
            definition.provider === 'claude-code' ? 'claudeCode' : definition.provider
          ] === null;
        const bundle =
          definition.provider === 'zcode' || definition.provider === 'workbuddy'
            ? await desktopAgentInstallation(definition.provider)
            : undefined;
        const executableInstalled =
          !!config &&
          (await access(config.executable, constants.X_OK)
            .then(async () => (await stat(config.executable)).isFile())
            .catch(() => false));
        const native = isNativeAcpProvider(definition.provider)
          ? await discoverNativeAcp(definition.provider, this.root, this.path)
          : null;
        const installed =
          executableInstalled || bundle?.installed === true || native?.installed === true;
        const supported =
          !!config &&
          (isNativeAcpProvider(definition.provider)
            ? process.platform === 'darwin'
            : ['opencode', 'zcode', 'workbuddy'].includes(definition.provider)
              ? probePlatformIsolation().osIsolation
              : process.platform !== 'win32');
        const state = disabled
          ? 'disabled'
          : !installed
            ? 'not-installed'
            : !supported
              ? 'unsupported'
              : 'available';
        const message = {
          disabled: '已在本地配置中停用',
          'not-installed': '未检测到本地安装，请安装后重新扫描',
          unsupported: native?.installed
            ? '已发现本机入口；当前运行方式或系统尚未验证，请检查安装后重新扫描'
            : bundle?.installed && !bundle.verified
              ? `已安装 ${bundle.version ?? '未知版本'}；最低支持版本为 ${bundle.expected ?? '待验证'}，暂不能委托执行。`
              : '当前系统暂不支持所需的受控运行方式',
          'configuration-required': '请先配置 OpenCode 模型及模型服务访问地址',
          available: isNativeAcpProvider(definition.provider)
            ? '使用智能体本机登录与模型；协议和模型访问将在委托任务时验证'
            : '已检测到安装；首次使用仍需完成专用配置目录的认证'
        }[state];
        const view: ExternalAgentAvailability = {
          ...definition,
          aliases: [...definition.aliases],
          installed,
          available: state === 'available',
          state,
          message,
          authentication: 'not-checked'
        };
        this.states.set(definition.provider, view);
        return view;
      })
    );
  }

  capabilityAvailability(id: string): { registered?: false; unavailableReason?: string } {
    const provider = externalAgentDefinitions.find((d) =>
      id.startsWith(`external.${d.provider}.`)
    )?.provider;
    const state = provider ? this.states.get(provider) : undefined;
    return state && !state.available ? { registered: false, unavailableReason: state.message } : {};
  }

  async require(provider: ExternalAgentProvider) {
    const state = (await this.scan()).find((entry) => entry.provider === provider);
    if (!state?.available) throw new Error(`external_agent_${state?.state ?? 'unavailable'}`);
    const config = await this.configuration(provider);
    if (!config) throw new Error('external_agent_unavailable');
    return config;
  }
}
