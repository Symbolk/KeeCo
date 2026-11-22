import { pluginCatalogMetadata } from '@keeco/plugins/composition/catalog-metadata';
import { bundledContentDisplay } from '@keeco/plugins/composition/content-display';

/** Host infrastructure entries; plugin product copy comes from its owner. */
const infrastructure: [string, { name: string; summary: string; tags: string[] }][] = [
  [
    'plugin-resources',
    {
      name: '插件资源',
      summary: '管理已发布技能和智能体的版本、安装与会话选择。',
      tags: ['技能', '智能体']
    }
  ],
  [
    'sandbox',
    {
      name: '代码执行环境',
      summary: '为获准的调试和执行提供隔离文件与命令环境。',
      tags: ['执行', '代码']
    }
  ],
  [
    'foundation',
    {
      name: '插件生命周期',
      summary: '记录插件的加载与释放事件，供运行诊断查询。',
      tags: ['运行', '诊断']
    }
  ],
  [
    'monitor',
    {
      name: '运行监测',
      summary: '记录有界诊断事件并提供运行状态观察。',
      tags: ['诊断', '运行']
    }
  ],
  [
    'agent-context',
    {
      name: '智能体上下文',
      summary: '为智能体提供会话、记忆与任务执行上下文。',
      tags: ['智能体', '上下文']
    }
  ],
  [
    'identity',
    {
      name: '账号身份',
      summary: '维护账号、登录方式与登录会话。',
      tags: ['账号', '身份']
    }
  ],
  [
    'team-spaces',
    {
      name: '团队成员',
      summary: '管理团队成员关系及相应的资源访问范围。',
      tags: ['团队', '授权']
    }
  ],
  [
    'personal-local-storage',
    {
      name: '本地数据存储',
      summary: '在本机 SQLite 数据库中保存应用数据。',
      tags: ['数据', '存储']
    }
  ],
  [
    'personal-local-sessions',
    {
      name: '本地会话存储',
      summary: '保存本机项目、会话、消息与资源关联。',
      tags: ['会话', '存储']
    }
  ],
  [
    'personal-local-model-catalog',
    {
      name: '本地模型目录',
      summary: '保存本机模型配置、目录与发布版本。',
      tags: ['模型', '存储']
    }
  ],
  [
    'personal-local-runs',
    {
      name: '本地任务执行',
      summary: '记录本机任务、工具调用与执行状态，支持中断后恢复。',
      tags: ['任务', '运行']
    }
  ],
  [
    'budget',
    {
      name: '预算与用量',
      summary: '管理执行限流及模型和非模型用量记账。',
      tags: ['预算', '用量']
    }
  ],
  [
    'native-tools',
    {
      name: '原生工具',
      summary: '向智能体提供受信的任务执行工具。',
      tags: ['工具', '智能体']
    }
  ],
  [
    'execution-binding',
    {
      name: '执行绑定',
      summary: '解析执行时的资源与插件绑定。',
      tags: ['智能体', '执行']
    }
  ],
  [
    'agent-driver',
    {
      name: '智能体驱动',
      summary: '提供受信的模型调用与执行驱动。',
      tags: ['智能体', '执行']
    }
  ],
  [
    'agent-loop',
    {
      name: '智能体执行',
      summary: '推进智能体任务，记录调用结果并处理失败恢复。',
      tags: ['智能体', '执行']
    }
  ],
  [
    'tags',
    {
      name: '标签服务',
      summary: '维护能力目录与模型使用的标签。',
      tags: ['目录', '标签']
    }
  ],
  [
    'governed-keys',
    {
      name: '受管网关密钥',
      summary: '管理服务账户使用的受管模型网关密钥。',
      tags: ['身份', '模型']
    }
  ],
  [
    'app-store',
    {
      name: '资源发布与安装',
      summary: '管理已发布资源的版本、安装记录和访问权限。',
      tags: ['工具']
    }
  ],
  [
    'identity-principal',
    {
      name: '请求身份',
      summary: '将经过验证的请求关联到当前主体。',
      tags: ['身份']
    }
  ],
  [
    'identity-authorization',
    {
      name: '操作授权',
      summary: '按主体和请求操作核对授权。',
      tags: ['授权']
    }
  ],
  [
    'identity-local-owner-principal',
    {
      name: '本机所有者身份',
      summary: '在受信宿主内解析设备所有者身份。',
      tags: ['身份']
    }
  ],
  [
    'app-store-external-containers',
    {
      name: '插件数据存储',
      summary: '按安装记录隔离插件的加密数据。',
      tags: ['存储']
    }
  ]
];
export const bundledPluginMetadata = new Map([
  ...infrastructure,
  ...[...pluginCatalogMetadata].flatMap(([key, value]) =>
    value.name && value.summary && value.tags
      ? [[key, { name: value.name, summary: value.summary, tags: value.tags }] as const]
      : []
  ),
  ...bundledContentDisplay
]);
