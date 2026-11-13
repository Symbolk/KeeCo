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

export const externalAgentDefinitions = [
  {
    provider: 'codex',
    connectionProtocol: 'Codex App Server',
    name: 'Codex',
    aliases: ['codex'],
    installationUrl: 'https://developers.openai.com/codex/cli/'
  },
  {
    provider: 'claude-code',
    connectionProtocol: 'Claude Code structured print',
    name: 'Claude Code',
    aliases: ['claude', 'claude-code'],
    installationUrl: 'https://code.claude.com/docs/en/setup'
  },
  {
    provider: 'opencode',
    connectionProtocol: 'ACP',
    name: 'OpenCode',
    aliases: ['opencode'],
    installationUrl: 'https://opencode.ai/docs/'
  },
  {
    provider: 'zcode',
    connectionProtocol: 'ZCode App Server',
    name: 'ZCode',
    aliases: ['zcode'],
    installationUrl: 'https://zcode.z.ai/'
  },
  {
    provider: 'workbuddy',
    connectionProtocol: 'WorkBuddy ACP / A2A',
    name: 'WorkBuddy',
    aliases: ['workbuddy'],
    installationUrl: 'https://www.workbuddy.ai/'
  },
  ...nativeAcpProviders.map((provider) => ({
    provider,
    connectionProtocol: 'ACP',
    ...nativeAcpDefinitions[provider]
  })),
  {
    provider: 'kimi-work',
    name: 'Kimi Work',
    aliases: ['kimiwork', 'kimi-work', 'kimi办公'],
    installationUrl: 'https://www.kimi.com/products/kimi-work'
  }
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
    | null
  > {
    if (provider === 'kimi-work') return null;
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
        const config = await this.configuration(definition.provider);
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
          ...(definition.provider === 'workbuddy'
            ? {
                connectionProtocol:
                  config && 'nativeConfiguration' in config && config.nativeConfiguration
                    ? 'ACP · Streamable HTTP'
                    : config
                      ? 'A2A · stdio'
                      : definition.connectionProtocol
              }
            : {}),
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
