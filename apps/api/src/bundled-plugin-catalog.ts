import { bundledPluginEnglish } from './bundled-plugin-translations.js';
import type { AssetLocalization } from '@keeco/contracts';
import { bundledPluginDocumentation } from './bundled-plugin-documentation.js';
import type { LockedProfile } from '@keeco/plugins';

/** Process-owned Cordis capabilities visible in the market. These entries are
 * informational: installation and rollback remain owned by application
 * composition, so a tenant cannot unload identity, budgets or the run loop. */
export interface BundledPluginDocument {
  /** Runtime adapter metadata from the mounted plugin, not marketplace state. */
  sessionModule?: import('@keeco/plugins').SessionPluginDescription;
  schemaVersion: 'tlaic.plugin.display/v1' | 'keeco.plugin.display/v2' | 'keeco.plugin.display/v3';
  product: AssetLocalization & {
    sourceNamespace: 'bundled';
    packageKey: string;
    name: import('@keeco/contracts').AssetText;
    summary: import('@keeco/contracts').AssetText;
    documentation?: string;
    publisher: 'KeeCo';
    publisherOrigin: 'first-party';
    distributionSource: 'bundled';
    delivery: 'builtin-static';
    sceneTags: string[];
    contracts: string[];
  };
  release: null | {
    sourceNamespace: 'bundled';
    releaseId: string;
    releaseDigest: string;
    version: string;
    protocol: 'builtin';
    delivery: 'builtin-static';
    compatibility: Record<string, never>;
    permissionSummary: string[];
    publishedAt: string;
    catalogOnly: true;
  };
  context: {
    kind: 'enterprise';
    installation: 'installed' | 'not-installed';
    health: 'available' | 'unavailable';
  };
  actions: [];
}

const definitions: readonly [key: string, name: string, summary: string, tags: string[]][] = [
  [
    'meeting',
    '会议',
    '在共享会话中录音、转写和整理会议，内含纪要核对、需求、问题与行动分析技能。',
    ['会议', '技能']
  ],
  ['coding', '编程', '提供需求分析、开发验证、Git 管理和代码审查的版本化技能。', ['代码', '技能']],
  [
    'creator-registry',
    '创建流程注册',
    '登记创建处理器，连接会话需求、草稿和发布流程。',
    ['创建', '运行']
  ],
  [
    'optimization-registry',
    '优化流程注册',
    '协调优化处理器、候选评测和采用流程。',
    ['优化', '运行']
  ],
  [
    'automation-creator',
    '自动任务创建',
    '在会话中准备自动任务草稿，确认后发布。',
    ['自动化', '创建']
  ],
  ['sandbox', '代码执行环境', '为获准的调试和执行提供隔离文件与命令环境。', ['执行', '代码']],
  [
    'agent-creator',
    'Agent Creator · 创建智能体',
    '在会话中创建智能体及配套技能，测试后确认发布。',
    ['智能体', '创建']
  ],
  [
    'skill-creator',
    'Skill Creator · 创建技能',
    '在会话中生成、测试并确认发布个人技能。',
    ['技能', '创建']
  ],
  [
    'agent-optimizer',
    'Agent Optimizer · 优化智能体',
    '固定模型与依赖，评测指令候选并在会话中确认采用。',
    ['智能体', '优化']
  ],
  [
    'skill-optimizer',
    'Skill Optimizer · 优化技能',
    '通过开发案例和独立验证改进技能指令，确认后采用。',
    ['技能', '优化']
  ],
  ['foundation', 'Cordis 基础装配', '观察 Cordis 基础作用域的激活与释放。', ['运行', '装配']],
  ['skills', '技能运行', 'Cordis 插件，装配技能发布、读取及授权服务。', ['技能', '智能体']],
  [
    'workflow-runs',
    '工作流运行',
    'Cordis 插件，在既有持久账本上驱动工作流图。',
    ['工作流', '运行']
  ],
  ['monitor', '运行监测', '记录有界诊断事件并提供运行状态观察。', ['诊断', '运行']],
  [
    'agent-context',
    '智能体上下文',
    '为智能体提供会话、记忆与任务执行上下文。',
    ['智能体', '上下文']
  ],
  ['identity', '账户身份', '维护登录账户与会话身份。', ['身份', '账户']],
  ['team-spaces', '团队空间', '提供团队空间成员关系与资源范围。', ['身份', '团队']],
  ['document', 'Document', '保存文档版本、提案与可核对的修改回执。', ['文档', '编辑']],
  ['office', 'Office', '在 Document 中创建、检查和修改 Office 文件。', ['文档', 'Office']],
  [
    'credentials',
    '凭据',
    '按插件与安装地址保存密封凭据。配置面只看到是否已配置。',
    ['凭据', '渠道']
  ],
  ['channel-registry', '渠道注册', '管理渠道适配器的注册、替换与撤销。', ['渠道', '连接']],
  ['feishu-channel', '飞书渠道', '接收并发送已授权的飞书消息。', ['渠道', '飞书']],
  ['wecom-channel', '企业微信渠道', '接收并发送已授权的企业微信消息。', ['渠道', '企业微信']],
  ['wechat-channel', '微信渠道', '提供已配置微信公众号的消息适配。', ['渠道', '微信']],
  ['dingtalk-channel', '钉钉渠道', '发送已授权的钉钉消息。', ['渠道', '钉钉']],
  ['telegram-channel', 'Telegram 渠道', '提供已配置的 Telegram 消息适配。', ['渠道', 'Telegram']],
  ['channels', '渠道运行', '承载渠道入口、发送与持久恢复扫描。', ['渠道', '运行']],
  ['budget', '预算与用量', '管理执行限流及模型和非模型用量记账。', ['预算', '用量']],
  ['native-tools', '原生工具', '向智能体提供受信的任务执行工具。', ['工具', '智能体']],
  ['execution-binding', '执行绑定', '解析执行时的资源与插件绑定。', ['智能体', '执行']],
  ['agent-driver', '智能体驱动', '提供受信的模型调用与执行驱动。', ['智能体', '执行']],
  ['agent-loop', 'Agent Loop', '驱动持久 Run、调用与失败恢复。', ['智能体', '执行']],
  ['memory', 'KeeCoMem', '保存会话记忆，供智能体按需检索。', ['记忆', '会话']],
  ['automation', '自动任务', '安排定时任务并从持久账本恢复执行。', ['自动化', '定时']],
  ['tags', '标签服务', '维护能力目录与模型使用的标签。', ['目录', '标签']],
  ['websearch', '联网检索', '按租户策略调用已配置的检索与网页读取服务。', ['检索', '工具']],
  ['conversion', '能力转化', '把任务执行经验整理为待审核的技能候选。', ['任务', '能力']],
  ['governed-keys', '受管网关密钥', '管理服务账户使用的受管模型网关密钥。', ['身份', '模型']],
  ['a2a', 'A2A 协议', '为已发布智能体提供授权的 A2A 入口。', ['协议', '智能体']]
];

const keyByEntryId: Readonly<Record<string, string>> = {
  'keeco-account-identity': 'identity',
  'keeco-agent-runs': 'agent-loop',
  'keeco-channel-feishu': 'feishu-channel',
  'keeco-channel-wecom': 'wecom-channel',
  'keeco-channel-wechat': 'wechat-channel',
  'keeco-channel-dingtalk': 'dingtalk-channel',
  'keeco-channel-telegram': 'telegram-channel',
  'keeco-execution-binding': 'execution-binding',
  'keeco-gateway-governed-keys': 'governed-keys',
  'keeco-native-agent-tools': 'native-tools',
  'keeco-protocol-a2a': 'a2a',
  KeeCoMem: 'memory'
};

/** Every row comes from the running Loader profile; metadata cannot invent installation state. */
export function bundledPluginCatalog(
  rows: readonly {
    id: string;
    name: string;
    active: boolean;
    session?: import('@keeco/plugins').SessionPluginDescription | undefined;
  }[],
  unavailableKeys: ReadonlySet<string> = new Set(),
  published: { profile: LockedProfile; createdAt: string; ready: boolean } | null = null
): BundledPluginDocument[] {
  const metadata = new Map(
    definitions.map(([key, name, summary, tags]) => [key, { name, summary, tags }])
  );
  const seen = new Set<string>();
  const apiEntries = new Set(published?.profile.deployment?.apiEntryIds ?? []);
  const pins = new Map(published?.profile.artifacts.map((pin) => [pin.name, pin]) ?? []);
  return rows.map((row) => {
    const key = keyByEntryId[row.id] ?? row.id.replace(/^keeco-/, '');
    if (seen.has(key)) throw new Error(`Duplicate market projection for ${key}`);
    seen.add(key);
    const display = metadata.get(key) ?? {
      name: row.name,
      summary: 'KeeCo 内置 Cordis 能力。',
      tags: ['内置', '能力']
    };
    const pin = row.active && apiEntries.has(row.id) ? pins.get(row.name) : undefined;
    const readme = bundledPluginDocumentation(key)[0];
    return {
      ...(row.session ? { sessionModule: row.session } : {}),
      schemaVersion: 'keeco.plugin.display/v3',
      product: {
        sourceNamespace: 'bundled',
        packageKey: key,
        name: {
          zh: display.name,
          ...(bundledPluginEnglish[key] ? { en: bundledPluginEnglish[key][0] } : {})
        },
        summary: {
          zh: display.summary,
          ...(bundledPluginEnglish[key] ? { en: bundledPluginEnglish[key][1] } : {})
        },
        ...(readme ? { documentation: readme.content } : {}),
        publisher: 'KeeCo',
        publisherOrigin: 'first-party',
        distributionSource: 'bundled',
        delivery: 'builtin-static',
        sceneTags: display.tags,
        contracts: ['cordis.service']
      },
      release:
        pin && published
          ? {
              sourceNamespace: 'bundled',
              releaseId: published.profile.publicationId,
              releaseDigest: pin.digest,
              version: pin.version,
              protocol: 'builtin',
              delivery: 'builtin-static',
              compatibility: {},
              permissionSummary: [],
              publishedAt: published.createdAt,
              catalogOnly: true
            }
          : null,
      context: {
        kind: 'enterprise',
        installation: row.active ? 'installed' : 'not-installed',
        health:
          row.active && !unavailableKeys.has(key) && (published?.ready ?? true)
            ? 'available'
            : 'unavailable'
      },
      actions: []
    };
  });
}
