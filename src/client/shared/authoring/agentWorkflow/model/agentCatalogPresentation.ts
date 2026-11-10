import { assetSearchText } from '@keeco/contracts';
import type { AvailableAgentGrant, Agent } from '@keeco/shared/api';

export type AgentSourceKind = NonNullable<Agent['sourceKind']>;
export type AgentInspectionStatus = NonNullable<Agent['inspectionStatus']>;
export type AgentEnvironmentStatus = NonNullable<Agent['environmentStatus']>;

const SOURCE_LABELS: Record<AgentSourceKind, string> = {
  native: '平台原生',
  git: 'Git 仓库',
  oci: 'OCI 镜像（已停用）',
  source: '源代码',
  template: '模板'
};

const INSPECTION_LABELS: Record<AgentInspectionStatus, { label: string; color?: string }> = {
  not_started: { label: '未检查' },
  running: { label: '检查中', color: 'processing' },
  passed: { label: '检查通过', color: 'success' },
  failed: { label: '检查失败', color: 'error' },
  blocked: { label: '策略未通过', color: 'error' },
  risk_accepted: { label: '风险已接受', color: 'warning' },
  not_applicable: { label: '不适用' }
};

const RELEASE_LABELS: Record<
  NonNullable<Agent['releaseStatus']>,
  { label: string; color?: string }
> = {
  not_released: { label: '未发布' },
  stable: { label: '稳定版已发布', color: 'success' },
  beta: { label: '测试版已发布', color: 'processing' },
  canary: { label: '灰度版已发布', color: 'warning' }
};

const ENVIRONMENT_LABELS: Record<AgentEnvironmentStatus, { label: string; color?: string }> = {
  platform: { label: '平台托管' },
  not_configured: { label: '未配置' },
  ready: { label: '已就绪', color: 'success' },
  needs_resolution: { label: '待完善', color: 'warning' },
  blocked: { label: '受阻', color: 'error' }
};

const GRANT_STATUS_LABELS = {
  enabled: { label: '已授权', color: 'success' },
  disabled: { label: '已停用', color: 'default' },
  suspended: { label: '已暂停', color: 'warning' }
} as const;

const VISIBILITY_LABELS = {
  tenant: '全员可见',
  private: '仅所有者',
  users: '指定成员'
} as const;

export function presentAgentSourceKind(kind: Agent['sourceKind']): string {
  if (!kind) return '平台原生';
  return SOURCE_LABELS[kind] ?? kind;
}

export function presentAgentInspectionStatus(status: Agent['inspectionStatus']): {
  label: string;
  color?: string;
} {
  if (!status) return { label: '未检查' };
  return INSPECTION_LABELS[status] ?? { label: status };
}

export function presentAgentEnvironmentStatus(status: Agent['environmentStatus']): {
  label: string;
  color?: string;
} {
  if (!status) return { label: '未配置' };
  return ENVIRONMENT_LABELS[status] ?? { label: status };
}

export function presentAgentReleaseStatus(status: Agent['releaseStatus']): {
  label: string;
  color?: string;
} {
  return RELEASE_LABELS[status ?? 'not_released'];
}

export function findAgentGrant(
  agentId: string,
  grants: AvailableAgentGrant[] | undefined
): AvailableAgentGrant | undefined {
  return (grants ?? []).find((entry) => entry.grant.agentId === agentId);
}

export function presentAgentAuthorization(
  agentId: string,
  grants: AvailableAgentGrant[] | undefined
): { label: string; color?: string; detail?: string } {
  const grant = findAgentGrant(agentId, grants);
  if (!grant) {
    return { label: '未授权' };
  }
  const status = GRANT_STATUS_LABELS[grant.grant.status] ?? {
    label: grant.grant.status
  };
  const visibility = VISIBILITY_LABELS[grant.grant.visibility.scope];
  return {
    ...status,
    detail: visibility
  };
}

export function agentMatchesKeyword(agent: Agent, keyword: string): boolean {
  const query = keyword.trim().toLowerCase();
  if (!query) return true;
  const haystack = [assetSearchText(agent), agent.id, presentAgentSourceKind(agent.sourceKind)]
    .join(' ')
    .toLowerCase();
  return haystack.includes(query);
}
