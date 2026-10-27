import { assetLocalization } from '@keeco/contracts';
import { bundledPluginEnglish, bundledPluginTagEnglish } from './bundled-plugin-translations.js';
import type { AssetLocalization } from '@keeco/contracts';
import { bundledPluginDocumentation } from './bundled-plugin-documentation.js';
import type { LockedProfile } from '@keeco/plugins';

/** Process-owned Cordis capabilities visible in the market. These entries are
 * informational: installation and rollback remain owned by application
 * composition, so a tenant cannot unload identity, budgets or the run loop. */
export interface BundledPluginDocument {
  /** Runtime adapter metadata from the mounted plugin, not marketplace state. */
  sessionModule?: import('@keeco/plugins').SessionPluginDescription;
  schemaVersion: 'tlaic.plugin.display/v1' | 'keeco.plugin.display/v2' | 'keeco.plugin.display/v4';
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
  ['connector-feishu', '飞书日历', '读取已授权的飞书日历与日程。', ['日历']],
  [
    'connector-tencent-meeting',
    '腾讯会议',
    '读取已授权的会议日程，支持网页授权或日历同步账号。',
    ['会议', '日历']
  ],
  [
    'meeting',
    '会议',
    '在共享会话中录音、转写和整理会议，内含纪要核对、需求、问题与行动分析技能。',
    ['会议', '技能']
  ],
  ['coding', '编程', '提供需求分析、开发验证、Git 管理和代码审查的版本化技能。', ['代码', '技能']],
  [
    'benchmark-registry',
    '评测基准目录',
    '登记评测基准及其版本，供技能评测选择和复用。',
    ['评测', '目录']
  ],
  ['evaluation', '技能评测', '执行技能评测方案，记录试验结果、进度和评测证据。', ['评测', '技能']],
  [
    'bench-skillsbench',
    'SkillsBench 评测',
    '接入 SkillsBench 任务集，用于技能开发和独立验证。',
    ['评测', '技能']
  ],
  [
    'genui',
    '交互卡片',
    '按已注册协议在会话中展示表单、选项和数据卡片，并处理用户回应。',
    ['交互', '会话']
  ],
  ['h2h', '交心', '维护个人交心会话及其关系上下文。', ['陪伴', '会话']],
  [
    'intent-router',
    '会话导航',
    '根据用户意图提供项目和会话候选，由用户选择去向。',
    ['导航', '会话']
  ],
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
    '自动化任务 · 会话服务',
    '在会话中创建和管理任务，写操作经确认后保存。',
    ['自动化', '创建']
  ],
  ['sandbox', '代码执行环境', '为获准的调试和执行提供隔离文件与命令环境。', ['执行', '代码']],
  [
    'agent-creator',
    '智能体创建',
    '在会话中创建智能体及配套技能，测试后确认发布。',
    ['智能体', '创建']
  ],
  ['skill-creator', '技能创建', '在会话中生成、测试并确认发布个人技能。', ['技能', '创建']],
  [
    'agent-optimizer',
    '智能体优化',
    '固定模型与依赖，评测指令候选并在会话中确认采用。',
    ['智能体', '优化']
  ],
  [
    'skill-optimizer',
    '技能优化',
    '通过开发案例和独立验证改进技能指令，确认后采用。',
    ['技能', '优化']
  ],
  ['foundation', '插件生命周期', '记录插件的加载与释放事件，供运行诊断查询。', ['运行', '诊断']],
  ['skills', '技能运行', '管理技能发布、内容读取和使用授权。', ['技能', '授权']],
  [
    'workflow-runs',
    '工作流运行',
    '执行工作流步骤，保存运行状态并处理等待与恢复。',
    ['工作流', '运行']
  ],
  ['monitor', '运行监测', '记录有界诊断事件并提供运行状态观察。', ['诊断', '运行']],
  [
    'agent-context',
    '智能体上下文',
    '为智能体提供会话、记忆与任务执行上下文。',
    ['智能体', '上下文']
  ],
  ['identity', '账号身份', '维护账号、登录方式与登录会话。', ['账号', '身份']],
  ['team-spaces', '团队成员', '管理团队成员关系及相应的资源访问范围。', ['团队', '授权']],
  ['document', '文档管理', '保存文档版本、修改提案与操作回执。', ['文档', '编辑']],
  ['office', '办公文档', '创建、检查和修改 Word、Excel 与 PowerPoint 文件。', ['文档', '办公']],
  ['whiteboard', '白板', '创建和编辑白板，绘制图形、连接线与文字。', ['白板', '绘图']],
  ['knowledge', '知识库', '导入、索引和检索已授权的知识库资料。', ['知识', '检索']],
  ['directory', '通讯录', '查询已授权的成员、部门与组织信息。', ['通讯录', '协作']],
  [
    'browser',
    '浏览器操作',
    '通过已连接的浏览器读取网页，并执行获准的页面操作。',
    ['浏览器', '工具']
  ],
  ['computer', '电脑操作', '通过受信宿主查看屏幕，并执行获准的键鼠操作。', ['桌面', '工具']],
  ['speech', '语音转写', '使用已配置的语音服务将音频转为文字，并管理转写连接。', ['语音', '转写']],
  [
    'meeting-agenda',
    '会议日程',
    '同步已连接日历的会议日程，管理提醒与关联会话。',
    ['日程', '会议']
  ],
  [
    'connections',
    '连接管理',
    '管理外部服务连接、账号授权与凭据更新，按授权范围调用服务。',
    ['连接', '授权']
  ],
  ['connector-devices', '设备连接', '在连接目录中查询已配对设备及其连接状态。', ['设备', '连接']],
  [
    'host-network',
    '本机网络',
    '读取本机网络地址，为设备发现与连接提供网络信息。',
    ['网络', '设备']
  ],
  [
    'device-discovery',
    '局域网设备发现',
    '发现局域网中的 KeeCo 设备，供用户选择配对。',
    ['设备', '发现']
  ],
  ['peer-connections', '设备互联', '管理设备配对、加密连接和资源访问授权。', ['设备', '授权']],
  [
    'connector-http-request',
    'HTTP 请求',
    '向已授权的 HTTPS 服务发送 GET 或 POST 请求，并返回响应。',
    ['连接', '网络']
  ],
  [
    'connector-github',
    'GitHub',
    '连接 GitHub 账号，按授权范围读取仓库、分支并执行已开放的仓库操作。',
    ['连接', '代码']
  ],
  [
    'connector-gitee',
    'Gitee',
    '连接 Gitee 账号，按授权范围读取仓库、分支并执行已开放的仓库操作。',
    ['连接', '代码']
  ],
  [
    'personal-local-storage',
    '本地数据存储',
    '在本机 SQLite 数据库中保存应用数据。',
    ['数据', '存储']
  ],
  [
    'personal-local-sessions',
    '本地会话存储',
    '保存本机项目、会话、消息与资源关联。',
    ['会话', '存储']
  ],
  [
    'personal-local-model-catalog',
    '本地模型目录',
    '保存本机模型配置、目录与发布版本。',
    ['模型', '存储']
  ],
  [
    'personal-local-runs',
    '本地任务执行',
    '记录本机任务、工具调用与执行状态，支持中断后恢复。',
    ['任务', '运行']
  ],
  ['credentials', '凭据', '加密保存插件和服务连接所需的凭据，按授权提供使用。', ['凭据', '授权']],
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
  ['agent-loop', '智能体执行', '推进智能体任务，记录调用结果并处理失败恢复。', ['智能体', '执行']],
  ['memory', '记忆', '保存会话记忆，供智能体按授权范围检索。', ['记忆', '会话']],
  ['automation', '自动化任务', '创建、管理和执行自动化任务，查看运行结果。', ['自动化', '定时']],
  ['automation-skills', '自动化任务 · 技能', '提供任务创建、管理、审批与结果查询的配套技能。', ['自动化', '任务']],
  ['tags', '标签服务', '维护能力目录与模型使用的标签。', ['目录', '标签']],
  ['websearch', '联网检索', '按资源授权与策略调用已配置的检索和网页读取服务。', ['检索', '工具']],
  ['conversion', '技能提炼', '把任务执行经验整理为待审核的技能候选。', ['任务', '技能']],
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
      name: '未命名插件',
      summary: '',
      tags: []
    };
    const pin = row.active && apiEntries.has(row.id) ? pins.get(row.name) : undefined;
    const readme = bundledPluginDocumentation(key)[0];
    return {
      ...(row.session ? { sessionModule: row.session } : {}),
      schemaVersion: 'keeco.plugin.display/v4',
      product: {
        sourceNamespace: 'bundled',
        packageKey: key,
        ...assetLocalization({
          name: display.name,
          summary: display.summary,
          i18n: {
            defaultLocale: 'zh-CN',
            translations: {
              'zh-CN': {
                name: display.name,
                summary: display.summary,
                ...Object.fromEntries(display.tags.map((tag, index) => [`sceneTags.${index}`, tag]))
              },
              ...(bundledPluginEnglish[key]
                ? {
                    en: {
                      name: bundledPluginEnglish[key][0],
                      summary: bundledPluginEnglish[key][1],
                      ...Object.fromEntries(
                        display.tags.map((tag, index) => [
                          `sceneTags.${index}`,
                          bundledPluginTagEnglish[tag] ?? tag
                        ])
                      )
                    }
                  }
                : { en: { name: 'Unnamed plugin', summary: '' } })
            }
          }
        }),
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
