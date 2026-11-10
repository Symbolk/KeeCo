import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import { applicationCatalog } from '../applications/catalog';
import {
  Bot,
  Brush,
  Boxes,
  Building2,
  FileSearch,
  Gauge,
  Globe2,
  Network,
  ShieldCheck,
  Tags,
  UserRoundCog,
  WalletCards
} from 'lucide-react';
import type {
  ApplicationPage,
  DesktopMenuApplication,
  DesktopMenuGroup,
  ManagementScope
} from './types';
import { restoredManagementCapabilities } from './restoredCapabilities';

function restoredPages(applicationId: string): ApplicationPage[] {
  return restoredManagementCapabilities
    .filter((item) => item.applicationId === applicationId)
    .map((item) => ({
      id: item.key,
      label: item.name,
      path: item.path,
      pending: true,
      permissions: item.permissions,
      aliases: item.aliases
    }));
}

/**
 * 管理与个人应用及页面的权威注册表；数量由 menuApplications/countRegistryPages 派生。
 * 未接通与无用途分别判断，尚未接通页面保留入口并标记 pending。
 */

const platformApplications: DesktopMenuApplication[] = [
  {
    id: 'platform.overview',
    name: '平台总览',
    description: '跨租户运营概览、风险与待办',
    scope: 'platform',
    icon: { glyph: Gauge },
    entrancePermissions: ['tenant.manage'],
    pages: restoredPages('platform.overview')
  },
  {
    id: 'platform.tenants',
    name: '租户 / 工作区',
    description: '创建、修改与治理平台租户',
    scope: 'platform',
    icon: { glyph: Building2 },
    entrancePermissions: ['tenant.manage'],
    pages: [
      {
        id: 'workspaces',
        label: '租户 / 工作区',
        path: 'workspaces',
        aliases: ['租户', '工作区', '平台租户']
      }
    ]
  },
  {
    id: 'platform.ai-resources',
    name: 'AI 资源供给',
    description: '平台标准模型资产与元数据',
    scope: 'platform',
    icon: { glyph: Boxes },
    entrancePermissions: ['platform.catalog.manage'],
    pages: [
      {
        id: 'model-specs',
        label: '标准模型资产',
        path: 'model-specs',
        aliases: ['模型资产', '模型规格']
      }
    ]
  },
  {
    id: 'platform.login-hosts',
    name: '域名与准入',
    description: '登录域名与 OAuth 准入配置',
    scope: 'platform',
    icon: { glyph: Globe2 },
    entrancePermissions: ['tenant.manage'],
    pages: [
      {
        id: 'login-hosts',
        label: '域名与准入',
        path: 'login-hosts',
        aliases: ['域名', '登录域名', '准入']
      }
    ]
  },
  {
    id: 'platform.audit',
    name: '平台审计',
    description: '平台管理操作追溯（待接通）',
    scope: 'platform',
    icon: { glyph: ShieldCheck },
    entrancePermissions: ['platform.audit.view'],
    pages: [{ id: 'audit', label: '平台审计', path: 'audit' }]
  },
  {
    id: 'platform.operations',
    name: '运行与运维',
    description: '平台实例、沙箱、容量、告警与运行事件',
    scope: 'platform',
    icon: { glyph: Network },
    entrancePermissions: ['tenant.manage'],
    pages: restoredPages('platform.operations')
  },
  {
    id: 'platform.cost-governance',
    name: '平台成本与用量',
    description: '跨租户用量聚合与成本分析',
    scope: 'platform',
    icon: { glyph: WalletCards },
    entrancePermissions: ['tenant.manage'],
    pages: restoredPages('platform.cost-governance')
  },
  {
    id: 'platform.branding',
    name: '网站外观设置',
    description: '品牌、站点外观与上传资源',
    scope: 'platform',
    icon: { glyph: Brush },
    entrancePermissions: ['tenant.manage'],
    pages: [
      {
        id: 'branding',
        label: '网站外观设置',
        path: 'branding',
        aliases: ['品牌', '外观设置', '网站外观']
      }
    ]
  }
];

const tenantApplications: DesktopMenuApplication[] = [
  {
    id: 'tenant.overview',
    name: '工作区总览',
    description: '租户用量与健康概览',
    scope: 'tenant',
    requiresTenant: true,
    entrancePermissions: ['workspace.access'],
    icon: { glyph: Gauge },
    pages: [
      { id: 'overview', label: '总览', path: '', aliases: ['总览驾驶舱', '驾驶舱', '首页'] },
      ...restoredPages('tenant.overview')
    ]
  },
  {
    id: 'tenant.models-and-providers',
    name: '模型与供应商',
    description: '供应商、模型目录与网关排障',
    scope: 'tenant',
    requiresTenant: true,
    entrancePermissions: ['workspace.access'],
    icon: { glyph: Network },
    pages: [
      {
        id: 'endpoints',
        label: '供应商',
        path: 'endpoints',
        aliases: ['API 网关路由', '网关路由', '供应商接入']
      },
      {
        id: 'models',
        label: '模型',
        path: 'models',
        aliases: ['模型目录'],
        details: ['models/new']
      },
      {
        id: 'speech-recognition',
        label: '语音识别',
        path: 'speech-recognition',
        aliases: ['语音', 'ASR', '转写']
      },
      {
        id: 'gateway-security',
        label: '网关安全策略',
        path: 'gateway-security',
        aliases: ['安全', '网关安全'],
        permissions: ['api.manage']
      },
      {
        id: 'traces',
        label: '模型请求',
        path: 'traces',
        aliases: ['链路追踪', '调用链', 'Tracing', '排障'],
        details: ['traces/detail', 'traces/span']
      }
    ]
  },
  {
    id: 'tenant.tags',
    name: '全局标签',
    description: '标签资产与资源关联检索',
    scope: 'tenant',
    requiresTenant: true,
    entrancePermissions: ['workspace.access'],
    icon: { glyph: Tags },
    pages: [{ id: 'tags', label: '全局标签', path: 'tags', aliases: ['标签'] }]
  },
  {
    id: 'tenant.agent-apps',
    name: '智能体与应用',
    description: '智能体、工作流、插件与技能治理',
    scope: 'tenant',
    requiresTenant: true,
    entrancePermissions: ['workspace.access'],
    icon: { glyph: Bot },
    pages: [
      {
        id: 'agent-center',
        label: '智能体管理',
        path: 'agent',
        aliases: ['智能体'],
        details: ['agent/studio', 'agent/git-studio', 'agent/source-studio']
      },
      {
        id: 'workflows',
        label: '工作流管理',
        path: 'workflows',
        aliases: ['工作流', '流程编排'],
        details: ['workflow']
      },
      {
        id: 'observability',
        label: '运行监控',
        path: 'agent/observability',
        aliases: ['运行记录', '执行观察']
      },
      { id: 'plugins', label: '插件治理', path: 'plugins', aliases: ['插件'] },
      { id: 'skills', label: '技能管理', path: 'skills', aliases: ['技能'] },
      {
        id: 'websearch',
        label: 'WebSearch 策略',
        path: 'websearch',
        aliases: ['搜索策略', '联网搜索']
      }
    ]
  },
  {
    id: 'tenant.organization',
    name: '组织与访问',
    description: '用户、团队与企业集成',
    scope: 'tenant',
    requiresTenant: true,
    entrancePermissions: ['workspace.access'],
    icon: { glyph: UserRoundCog },
    pages: [
      {
        id: 'users',
        label: '用户管理',
        path: 'users',
        permissions: ['user.create'],
        aliases: ['成员管理']
      },
      {
        id: 'login-events',
        label: '登录记录',
        path: 'login-events',
        permissions: ['user.create', 'audit.view']
      },
      {
        id: 'default-password',
        label: '默认初始密码',
        path: 'default-password',
        permissions: ['user.create'],
        pending: true,
        aliases: ['初始凭据策略', '初始密码']
      },
      { id: 'teams', label: '团队与成员', path: 'teams', aliases: ['团队'] },
      {
        id: 'enterprise-integration',
        label: '企业集成',
        path: 'enterprise-integration',
        aliases: ['组织同步', '集成']
      }
    ]
  },
  {
    id: 'tenant.cost-governance',
    name: '成本与治理',
    description: '用量分析、预算配额与多币种换算',
    scope: 'tenant',
    requiresTenant: true,
    entrancePermissions: ['workspace.access'],
    icon: { glyph: WalletCards },
    pages: [
      {
        id: 'usage',
        label: '用量分析',
        path: 'usage',
        permissions: ['usage.viewAll'],
        aliases: ['用量', '成本']
      },
      {
        id: 'exchange-rates',
        label: '汇率管理',
        path: 'exchange-rates',
        permissions: ['usage.viewAll'],
        aliases: ['汇率']
      },
      ...restoredPages('tenant.cost-governance')
    ]
  },
  {
    id: 'tenant.operations',
    name: '运行与运维',
    description: '工作区实例、沙箱、容量、告警与运行事件',
    scope: 'tenant',
    requiresTenant: true,
    icon: { glyph: Network },
    entrancePermissions: ['workspace.access'],
    pages: restoredPages('tenant.operations')
  },
  {
    id: 'tenant.audit',
    name: '操作审计',
    description: '租户管理操作追溯（待接通）',
    scope: 'tenant',
    requiresTenant: true,
    entrancePermissions: ['workspace.access'],
    icon: { glyph: FileSearch },
    pages: [
      {
        id: 'audit',
        label: '操作审计',
        path: 'audit',
        permissions: ['audit.view']
      }
    ]
  }
];

const personalApplications: DesktopMenuApplication[] = [
  {
    id: 'personal.center',
    get name() {
      return applicationCatalog.profile.name;
    },
    get description() {
      return applicationCatalog.profile.description;
    },
    scope: 'personal',
    icon: { glyph: applicationCatalog.profile.icon },
    pages: [
      {
        id: 'overview',
        get label() {
          return interfaceCopy('概览');
        },
        path: '/profile',
        aliases: ['个人概览', '账户']
      },
      {
        id: 'token',
        get label() {
          return interfaceCopy('Token 用量');
        },
        path: '/profile/token',
        webOnly: true,
        aliases: ['Token', '令牌用量']
      },
      {
        id: 'billing',
        get label() {
          return interfaceCopy('费用账单');
        },
        path: '/profile/billing',
        webOnly: true,
        aliases: ['账单', '费用']
      },
      {
        id: 'model-access',
        get label() {
          return interfaceCopy('模型接入');
        },
        path: '/profile/model-access',
        aliases: ['个人模型']
      },
      {
        id: 'api-keys',
        label: 'API Keys',
        path: '/profile/api-keys',
        aliases: ['API Key', '密钥']
      },
      {
        id: 'devices',
        get label() {
          return interfaceCopy('登录设备');
        },
        path: '/profile/devices',
        aliases: ['设备管理', '主设备', '在线设备']
      },
      {
        id: 'downloads',
        get label() {
          return interfaceCopy('下载应用');
        },
        path: '/profile/downloads',
        webOnly: true,
        aliases: ['客户端', '安装包', 'Windows', 'macOS']
      }
    ]
  }
];

/** 管理端注册表的全部大菜单应用。 */
export const menuApplications: DesktopMenuApplication[] = [
  ...platformApplications,
  ...tenantApplications,
  ...personalApplications
];

/**
 * 按功能范畴组织的展示目录；工作应用、个人中心优先。分组可以混合不同
 * 管理范围，权限与路由仍由各应用的 scope 决定。系统入口引用现有桌面应用 ID。
 */
export const menuGroups: DesktopMenuGroup[] = [
  {
    id: 'group.work',
    name: '工作应用',
    applicationIds: [
      'files',
      'knowledge',
      'memory',
      'agents',
      'matters',
      'market',
      'session',
      'automation',
      'conversion'
    ]
  },
  {
    id: 'group.personal',
    name: '个人中心',
    applicationIds: ['personal.center', 'authorizations', 'settings', 'notifications']
  },
  {
    id: 'group.overview',
    name: '运营总览',
    applicationIds: ['tenant.overview', 'platform.overview']
  },
  {
    id: 'group.organization',
    name: '组织与空间',
    applicationIds: ['tenant.organization', 'platform.tenants']
  },
  {
    id: 'group.ai',
    name: 'AI 与应用管理',
    applicationIds: [
      'tenant.models-and-providers',
      'tenant.agent-apps',
      'platform.ai-resources',
      'tenant.tags'
    ]
  },
  {
    id: 'group.cost',
    name: '成本与用量',
    applicationIds: ['tenant.cost-governance', 'platform.cost-governance']
  },
  {
    id: 'group.operations',
    name: '运行与审计',
    applicationIds: ['tenant.operations', 'platform.operations', 'tenant.audit', 'platform.audit']
  },
  {
    id: 'group.site',
    name: '网站与准入',
    applicationIds: ['platform.branding', 'platform.login-hosts']
  }
];

export function menuApplicationById(id: string): DesktopMenuApplication | undefined {
  return menuApplications.find((application) => application.id === id);
}

export function menuApplicationsForScope(scope: ManagementScope): DesktopMenuApplication[] {
  return menuApplications.filter((application) => application.scope === scope);
}

/** 注册表页面总数——结构校验与验收统计用。 */
export function countRegistryPages(): number {
  return menuApplications.reduce((total, application) => total + application.pages.length, 0);
}

export type { ApplicationPage, DesktopMenuApplication, DesktopMenuGroup };
