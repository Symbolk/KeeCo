import {
  Activity,
  AlertTriangle,
  AudioLines,
  Bell,
  Bot,
  Brush,
  Boxes,
  Building2,
  DatabaseZap,
  FileSearch,
  Gauge,
  GitBranch,
  Globe2,
  KeyRound,
  LogIn,
  Network,
  PlugZap,
  Puzzle,
  RefreshCcw,
  Route,
  ServerCog,
  ShieldCheck,
  Sparkles,
  Tags,
  UserRoundCog,
  WalletCards,
  Workflow
} from 'lucide-react';
import type { ComponentType } from 'react';
import type { Permission } from '@tlaic/shared/auth';
import { tenantRoute } from './routing';

export type AdminNavigationView = 'center' | 'tenant';

export type AdminNavigationGroupKey =
  | 'workbench'
  | 'ai-resources'
  | 'public-infrastructure'
  | 'agent-apps'
  | 'organization'
  | 'operations'
  | 'cost-governance'
  | 'security-audit'
  | 'platform-settings';

export interface AdminNavigationGroup {
  key: AdminNavigationGroupKey;
  i18nKey: string;
  label: string;
}

export interface AdminNavigationItemDefinition {
  key: string;
  view: AdminNavigationView;
  group: AdminNavigationGroupKey;
  icon: ComponentType<{ size?: number; className?: string }>;
  i18nKey: string;
  fallbackLabel: string;
  to: string;
  requiredAnyPermissions?: Permission[];
}

export const adminNavigationGroups: AdminNavigationGroup[] = [
  { key: 'workbench', i18nKey: 'nav.groups.workbench', label: '运营工作台' },
  { key: 'ai-resources', i18nKey: 'nav.groups.aiResources', label: 'AI 资源供给' },
  {
    key: 'public-infrastructure',
    i18nKey: 'nav.groups.publicInfrastructure',
    label: '公共基础设施'
  },
  { key: 'agent-apps', i18nKey: 'nav.groups.agentApps', label: '智能体和应用' },
  { key: 'organization', i18nKey: 'nav.groups.organization', label: '组织与访问' },
  { key: 'operations', i18nKey: 'nav.groups.operations', label: '运行与运维' },
  { key: 'cost-governance', i18nKey: 'nav.groups.costGovernance', label: '成本与治理' },
  { key: 'security-audit', i18nKey: 'nav.groups.securityAudit', label: '安全与审计' },
  { key: 'platform-settings', i18nKey: 'nav.groups.platformSettings', label: '平台设置' }
];

export function buildCenterNavigation(): AdminNavigationItemDefinition[] {
  return [
    {
      key: 'overview',
      view: 'center',
      group: 'workbench',
      icon: Gauge,
      i18nKey: 'nav.center.overview',
      fallbackLabel: '总览驾驶舱',
      to: '/center',
      requiredAnyPermissions: ['tenant.manage']
    },
    {
      key: 'risks',
      view: 'center',
      group: 'workbench',
      icon: AlertTriangle,
      i18nKey: 'nav.center.risks',
      fallbackLabel: '风险与待办',
      to: '/center/risks',
      requiredAnyPermissions: ['tenant.manage', 'platform.audit.view']
    },
    {
      key: 'tenants',
      view: 'center',
      group: 'workbench',
      icon: Building2,
      i18nKey: 'nav.center.tenants',
      fallbackLabel: '租户 / 工作区',
      to: '/center/workspaces',
      requiredAnyPermissions: ['tenant.manage']
    },
    {
      key: 'model-specs',
      view: 'center',
      group: 'ai-resources',
      icon: Boxes,
      i18nKey: 'nav.center.modelSpecs',
      fallbackLabel: '标准模型资产',
      to: '/center/model-specs',
      requiredAnyPermissions: ['platform.catalog.manage']
    },
    {
      key: 'instances',
      view: 'center',
      group: 'operations',
      icon: ServerCog,
      i18nKey: 'nav.center.instances',
      fallbackLabel: '实例与运行时',
      to: '/center/instances',
      requiredAnyPermissions: ['tenant.manage']
    },
    {
      key: 'sandboxes',
      view: 'center',
      group: 'operations',
      icon: Boxes,
      i18nKey: 'nav.center.sandboxes',
      fallbackLabel: 'Sandbox 治理',
      to: '/center/sandboxes',
      requiredAnyPermissions: ['sandbox.read']
    },
    {
      key: 'capacity',
      view: 'center',
      group: 'operations',
      icon: Gauge,
      i18nKey: 'nav.center.capacity',
      fallbackLabel: '容量与调度',
      to: '/center/capacity',
      requiredAnyPermissions: ['tenant.manage']
    },
    {
      key: 'observability',
      view: 'center',
      group: 'operations',
      icon: Bell,
      i18nKey: 'nav.center.observability',
      fallbackLabel: '可观测与告警',
      to: '/center/observability',
      requiredAnyPermissions: ['tenant.manage']
    },
    {
      key: 'runtime-events',
      view: 'center',
      group: 'operations',
      icon: Workflow,
      i18nKey: 'nav.center.runtimeEvents',
      fallbackLabel: '运行事件追踪',
      to: '/center/runtime-events',
      requiredAnyPermissions: ['tenant.manage']
    },
    {
      key: 'usage',
      view: 'center',
      group: 'cost-governance',
      icon: WalletCards,
      i18nKey: 'nav.center.usage',
      fallbackLabel: '平台用量分析',
      to: '/center/usage',
      requiredAnyPermissions: ['tenant.manage']
    },
    {
      key: 'audit',
      view: 'center',
      group: 'security-audit',
      icon: ShieldCheck,
      i18nKey: 'nav.center.audit',
      fallbackLabel: '平台审计',
      to: '/center/audit',
      requiredAnyPermissions: ['platform.audit.view']
    },
    {
      key: 'login-hosts',
      view: 'center',
      group: 'platform-settings',
      icon: Globe2,
      i18nKey: 'nav.center.loginHosts',
      fallbackLabel: '域名与准入',
      to: '/center/login-hosts',
      requiredAnyPermissions: ['tenant.manage']
    },
    {
      key: 'branding',
      view: 'center',
      group: 'platform-settings',
      icon: Brush,
      i18nKey: 'nav.center.branding',
      fallbackLabel: '网站外观设置',
      to: '/center/branding',
      requiredAnyPermissions: ['tenant.manage']
    }
  ];
}

export function buildTenantNavigation(tenantId: string): AdminNavigationItemDefinition[] {
  const path = (suffix = '', values?: Record<string, string>) =>
    tenantRoute(tenantId, suffix, values);

  return [
    {
      key: 'overview',
      view: 'tenant',
      group: 'workbench',
      icon: Gauge,
      i18nKey: 'nav.tenant.overview',
      fallbackLabel: '总览驾驶舱',
      to: path()
    },
    {
      key: 'risks',
      view: 'tenant',
      group: 'workbench',
      icon: AlertTriangle,
      i18nKey: 'nav.tenant.risks',
      fallbackLabel: '风险与待办',
      to: path('risks')
    },
    {
      key: 'endpoints',
      view: 'tenant',
      group: 'ai-resources',
      icon: Network,
      i18nKey: 'nav.tenant.endpoints',
      fallbackLabel: 'API 网关路由',
      to: path('endpoints')
    },
    {
      key: 'models',
      view: 'tenant',
      group: 'ai-resources',
      icon: Boxes,
      i18nKey: 'nav.tenant.models',
      fallbackLabel: '模型目录',
      to: path('models')
    },
    {
      key: 'tags',
      view: 'tenant',
      group: 'public-infrastructure',
      icon: Tags,
      i18nKey: 'nav.tenant.tags',
      fallbackLabel: '全局标签',
      to: path('tags')
    },
    {
      key: 'agent-center',
      view: 'tenant',
      group: 'agent-apps',
      icon: Bot,
      i18nKey: 'nav.tenant.agentCenter',
      fallbackLabel: '智能体管理',
      to: path('agent')
    },
    {
      key: 'workflows',
      view: 'tenant',
      group: 'agent-apps',
      icon: GitBranch,
      i18nKey: 'nav.tenant.workflows',
      fallbackLabel: '工作流管理',
      to: path('workflows')
    },
    {
      key: 'agent-runtime-observability',
      view: 'tenant',
      group: 'agent-apps',
      icon: Activity,
      i18nKey: 'nav.tenant.agentRuntimeObservability',
      fallbackLabel: '运行监控',
      to: path('agent/observability')
    },
    {
      key: 'plugins',
      view: 'tenant',
      group: 'agent-apps',
      icon: Puzzle,
      i18nKey: 'nav.tenant.plugins',
      fallbackLabel: '插件治理',
      to: path('plugins')
    },
    {
      key: 'skills',
      view: 'tenant',
      group: 'agent-apps',
      icon: Sparkles,
      i18nKey: 'nav.tenant.skills',
      fallbackLabel: '技能管理',
      to: path('skills')
    },
    {
      key: 'websearch',
      view: 'tenant',
      group: 'agent-apps',
      icon: Globe2,
      i18nKey: 'nav.tenant.websearch',
      fallbackLabel: 'WebSearch 策略',
      to: path('websearch')
    },
    {
      key: 'users',
      view: 'tenant',
      group: 'organization',
      icon: UserRoundCog,
      i18nKey: 'nav.tenant.users',
      fallbackLabel: '用户管理',
      to: path('users'),
      requiredAnyPermissions: ['user.create']
    },
    {
      key: 'login-events',
      view: 'tenant',
      group: 'organization',
      icon: LogIn,
      i18nKey: 'nav.tenant.loginEvents',
      fallbackLabel: '登录记录',
      to: path('login-events'),
      requiredAnyPermissions: ['user.create', 'audit.view']
    },
    {
      key: 'teams',
      view: 'tenant',
      group: 'organization',
      icon: Building2,
      i18nKey: 'nav.tenant.teams',
      fallbackLabel: '团队与成员',
      to: path('teams')
    },
    {
      key: 'enterprise-integration',
      view: 'tenant',
      group: 'organization',
      icon: PlugZap,
      i18nKey: 'nav.tenant.enterpriseIntegration',
      fallbackLabel: '企业集成',
      // Channel binding + org directory sync + login email domains.
      // Real SSO/OAuth login config is platform-side (login hosts).
      to: path('enterprise-integration')
    },
    {
      key: 'default-password',
      view: 'tenant',
      group: 'organization',
      icon: KeyRound,
      i18nKey: 'nav.tenant.defaultPassword',
      fallbackLabel: '默认初始密码',
      to: path('default-password')
    },
    {
      key: 'instances',
      view: 'tenant',
      group: 'operations',
      icon: ServerCog,
      i18nKey: 'nav.tenant.instances',
      fallbackLabel: '实例与运行时',
      to: path('instances')
    },
    {
      key: 'sandboxes',
      view: 'tenant',
      group: 'operations',
      icon: Boxes,
      i18nKey: 'nav.tenant.sandboxes',
      fallbackLabel: 'Sandbox 治理',
      to: path('sandboxes'),
      requiredAnyPermissions: ['sandbox.read']
    },
    {
      key: 'capacity',
      view: 'tenant',
      group: 'operations',
      icon: Gauge,
      i18nKey: 'nav.tenant.capacity',
      fallbackLabel: '容量与调度',
      to: path('capacity')
    },
    {
      key: 'observability',
      view: 'tenant',
      group: 'operations',
      icon: Bell,
      i18nKey: 'nav.tenant.observability',
      fallbackLabel: '可观测与告警',
      to: path('observability')
    },
    {
      key: 'runtime-events',
      view: 'tenant',
      group: 'operations',
      icon: Activity,
      i18nKey: 'nav.tenant.runtimeEvents',
      fallbackLabel: '运行事件追踪',
      to: path('runtime-events')
    },
    {
      key: 'gateway-security',
      view: 'tenant',
      group: 'ai-resources',
      icon: ShieldCheck,
      i18nKey: 'nav.tenant.gatewaySecurity',
      fallbackLabel: '网关安全策略',
      to: path('gateway-security')
    },
    {
      key: 'traces',
      view: 'tenant',
      group: 'ai-resources',
      icon: Route,
      i18nKey: 'nav.tenant.traces',
      fallbackLabel: '链路追踪',
      to: path('traces')
    },
    {
      key: 'speech-recognition',
      view: 'tenant',
      group: 'ai-resources',
      icon: AudioLines,
      i18nKey: 'nav.tenant.speechRecognition',
      fallbackLabel: '语音识别',
      to: path('speech-recognition')
    },
    {
      key: 'usage',
      view: 'tenant',
      group: 'cost-governance',
      icon: WalletCards,
      i18nKey: 'nav.tenant.usage',
      fallbackLabel: '用量分析',
      to: path('usage')
    },
    {
      key: 'exchange-rates',
      view: 'tenant',
      group: 'cost-governance',
      icon: RefreshCcw,
      i18nKey: 'nav.tenant.exchangeRates',
      fallbackLabel: '汇率管理',
      to: path('exchange-rates')
    },
    {
      key: 'quotas',
      view: 'tenant',
      group: 'cost-governance',
      icon: DatabaseZap,
      i18nKey: 'nav.tenant.quotas',
      fallbackLabel: '预算与配额',
      to: path('quotas')
    },
    {
      key: 'audit',
      view: 'tenant',
      group: 'security-audit',
      icon: FileSearch,
      i18nKey: 'nav.tenant.audit',
      fallbackLabel: '操作审计',
      to: path('audit')
    }
  ];
}

export function resolveAdminActiveKey(
  pathname: string,
  items: AdminNavigationItemDefinition[],
  fallbackKey: string
): string {
  if (pathname.includes('/teams/')) return 'teams';

  // Keep the workflow list and editor under one active navigation item.
  if (/\/workflows(\/|$)/.test(pathname) || /\/workflow(\/|$)/.test(pathname)) {
    return 'workflows';
  }
  if (/\/agent\/observability(\/|$)/.test(pathname)) {
    return 'agent-runtime-observability';
  }
  if (/\/agent(\/|$)/.test(pathname)) {
    return 'agent-center';
  }

  const match = items
    .filter((item) => {
      const itemPath = item.to.split('?')[0];
      return pathname === itemPath || pathname.startsWith(`${itemPath}/`);
    })
    .sort((left, right) => right.to.length - left.to.length)[0];

  return match?.key ?? fallbackKey;
}
