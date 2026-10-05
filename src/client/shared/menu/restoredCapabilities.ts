import type { Permission } from '../auth/rbac';
import type { ManagementScope } from './types';

/** Required management tasks previously hidden because their service contracts were incomplete.
 * Keep purpose and readiness separate. This metadata never grants API access.
 */
export interface RestoredManagementCapability {
  scope: Exclude<ManagementScope, 'personal'>;
  path: string;
  key: string;
  applicationId: string;
  group: 'workbench' | 'operations' | 'cost-governance';
  name: string;
  requirement: string;
  status: string;
  permissions?: Permission[];
  aliases?: string[];
}

const operations = [
  {
    path: 'instances',
    name: '实例与运行时',
    requirement: '查看运行实例、服务状态、所在节点与异常原因，定位运行故障。',
    status: '当前基础探活与页面所需的实例监控契约尚未接通，不能据此判定实例健康。'
  },
  {
    path: 'sandboxes',
    name: 'Sandbox 治理',
    aliases: ['沙箱', '隔离环境'],
    requirement: '查看隔离环境及归属，诊断运行问题并管理生命周期。',
    status: '独立沙箱管理的数据、诊断和治理操作尚未接通。'
  },
  {
    path: 'capacity',
    name: '容量与调度',
    requirement: '查看节点容量、资源占用与排队情况，管理任务调度。',
    status: '容量指标与实际调度动作尚未接通，空响应不代表资源充足。'
  },
  {
    path: 'observability',
    name: '可观测与告警',
    requirement: '查看服务指标、告警与通知规则，跟踪异常处置。',
    status: '指标汇总、告警查询和处置流程尚未接通，不能展示为零告警或全部正常。'
  },
  {
    path: 'runtime-events',
    name: '运行事件追踪',
    requirement: '按实例、任务和时间追踪运行事件，定位失败及其影响范围。',
    status: '通用运行事件查询和处置尚未接通；智能体运行监控与网关链路追踪仍可从原入口访问。'
  }
];

export const restoredManagementCapabilities: RestoredManagementCapability[] = [
  {
    scope: 'platform',
    path: '',
    key: 'overview',
    applicationId: 'platform.overview',
    group: 'workbench',
    name: '平台总览',
    requirement: '从平台运营视角汇总租户、资源、用量、运行健康与待处理事项。',
    status: '跨租户统计与健康数据尚未接通，不使用固定零值或正常状态代替实际数据。',
    permissions: ['tenant.manage']
  },
  ...(['platform', 'tenant'] as const).flatMap((scope): RestoredManagementCapability[] => [
    {
      scope,
      path: 'risks',
      key: 'risks',
      applicationId: `${scope}.overview`,
      group: 'workbench',
      name: '风险与待办',
      requirement:
        scope === 'platform'
          ? '汇总跨租户的异常、资源风险和平台待办，定位受影响工作区。'
          : '汇总当前工作区的异常、资源风险与待处理事项，跟踪处置结果。',
      status: '风险来源与处置流程尚未接通，当前无法判断待办数量。',
      ...(scope === 'platform' ? { permissions: ['tenant.manage'] as Permission[] } : {})
    },
    ...operations.map((item): RestoredManagementCapability => ({
      ...item,
      scope,
      key: item.path,
      applicationId: `${scope}.operations`,
      group: 'operations',
      requirement: `${scope === 'platform' ? '平台范围：跨租户和共享基础设施。' : '控制台范围：仅当前工作区。'}${item.requirement}`,
      ...(scope === 'platform'
        ? { permissions: ['tenant.manage'] as Permission[] }
        : item.path === 'sandboxes'
          ? { permissions: ['sandbox.read'] as Permission[] }
          : {})
    }))
  ]),
  {
    scope: 'platform',
    path: 'usage',
    key: 'usage',
    applicationId: 'platform.cost-governance',
    group: 'cost-governance',
    name: '平台用量分析',
    requirement: '按租户、模型和时间汇总平台消耗，分析成本分布与趋势。',
    status: '平台范围的用量聚合尚未接通；控制台与个人用量仍使用各自的真实数据来源。',
    permissions: ['tenant.manage']
  },
  {
    scope: 'tenant',
    path: 'quotas',
    key: 'quotas',
    applicationId: 'tenant.cost-governance',
    group: 'cost-governance',
    name: '预算与配额',
    aliases: ['预算', '配额', '限额'],
    requirement: '管理工作区、团队和用户的预算、配额及超限行为，跟踪实际消耗。',
    status: '此页面的读取、保存与执行契约尚未接通；平台租户治理中的既有配额配置继续保留。',
    permissions: ['quota.manage']
  }
];
