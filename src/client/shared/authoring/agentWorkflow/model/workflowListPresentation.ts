import type { Workflow, WorkflowGraphSummary, WorkflowUsageSummary } from '@keeco/shared/api';
import { presentAgentReleaseStatus } from './agentCatalogPresentation';
import { workflowNodeKindLabel } from './workflowNodeCatalog';

export const WORKFLOW_PLACEHOLDER_DESCRIPTION = '描述这个工作流要完成的目标';

const BOUNDARY_NODE_KINDS = new Set(['Start', 'End']);

export interface WorkflowUserView {
  displayName: string;
  email?: string;
}

export interface WorkflowActorView {
  label: string;
  detail?: string;
}

export interface WorkflowGraphChip {
  kind: string;
  label: string;
  count: number;
}

export interface WorkflowGraphView {
  nodeCount: number;
  empty: boolean;
  chips: WorkflowGraphChip[];
}

export interface WorkflowStatusView {
  label: string;
  color?: string;
  detail?: string;
}

export function presentWorkflowDescription(description?: string) {
  const text = description?.trim() ?? '';
  if (!text || text === WORKFLOW_PLACEHOLDER_DESCRIPTION) {
    return '尚未填写目标';
  }
  return text;
}

export function shortenWorkflowActorId(value: string) {
  const id = value.trim();
  if (id.length <= 10) return id;
  return `${id.slice(0, 4)}…${id.slice(-4)}`;
}

export interface WorkflowUserSource {
  id?: string;
  displayName?: string;
  name?: string;
  email?: string;
}

export function presentWorkflowActor(
  value?: string,
  usersById?: ReadonlyMap<string, WorkflowUserView>
): WorkflowActorView {
  const id = value?.trim();
  if (!id) return { label: '—' };
  const user = usersById?.get(id);
  if (user) {
    const email = user.email?.trim();
    return {
      label: user.displayName,
      detail: email && email !== user.displayName ? email : undefined
    };
  }
  return { label: shortenWorkflowActorId(id) };
}

export function workflowUsersById(
  users?: Iterable<WorkflowUserSource> | null,
  currentUser?: WorkflowUserSource | null
) {
  const byId = new Map<string, WorkflowUserView>();
  addWorkflowUser(byId, currentUser);
  for (const user of users ?? []) {
    addWorkflowUser(byId, user);
  }
  return byId;
}

function addWorkflowUser(byId: Map<string, WorkflowUserView>, user?: WorkflowUserSource | null) {
  if (!user) return;
  const id = user.id?.trim();
  if (!id) return;
  const displayName = user.displayName?.trim() || user.name?.trim();
  const email = user.email?.trim();
  if (!displayName && !email) return;
  const existing = byId.get(id);
  byId.set(id, {
    displayName: displayName || existing?.displayName || email || id,
    email: email || existing?.email
  });
}

const ATTENTION_LABELS: Record<
  NonNullable<Workflow['attention']>,
  { label: string; color?: string }
> = {
  empty: { label: '尚未编排', color: 'warning' },
  issues: { label: '待处理', color: 'error' },
  blocked: { label: '草稿异常', color: 'error' },
  ready: { label: '可发布', color: 'success' }
};

export function presentWorkflowReleaseStatus(
  status: Workflow['releaseStatus']
): WorkflowStatusView {
  if (status === 'revoked') return { label: '已撤销', color: 'error' };
  return presentAgentReleaseStatus(status);
}

export function presentWorkflowAttention(workflow: Workflow): WorkflowStatusView {
  const attention = workflow.attention ?? 'empty';
  const view = ATTENTION_LABELS[attention] ?? { label: attention };
  if (attention === 'issues' && (workflow.issueCount ?? 0) > 0) {
    return { ...view, label: `${workflow.issueCount} 项待处理` };
  }
  return view;
}

export function presentWorkflowUsage(usage?: WorkflowUsageSummary): WorkflowStatusView {
  if (!usage) {
    return { label: '—', detail: '生产运行次数尚未接入' };
  }
  if (usage.total === 0) {
    return { label: '尚未使用' };
  }
  const parts: string[] = [];
  if (usage.failed > 0) parts.push(`${usage.failed} 次失败`);
  if (usage.active > 0) parts.push(`${usage.active} 次进行中`);
  return {
    label: `${usage.total} 次`,
    detail: parts.join(' · ') || undefined,
    color: usage.failed > 0 ? 'error' : usage.active > 0 ? 'processing' : undefined
  };
}

export function presentWorkflowGraph(graph?: WorkflowGraphSummary): WorkflowGraphView {
  const kinds = graph?.kinds ?? [];
  const nodeCount = graph?.nodeCount ?? 0;
  const authored = kinds.filter((item) => !BOUNDARY_NODE_KINDS.has(item.kind));
  const visible = authored.length > 0 ? authored : kinds;
  return {
    nodeCount,
    empty: authored.length === 0,
    chips: visible.map((item) => ({
      kind: item.kind,
      label: workflowNodeKindLabel(item.kind),
      count: item.count
    }))
  };
}

export function workflowMatchesKeyword(
  workflow: Workflow,
  keyword: string,
  usersById?: ReadonlyMap<string, WorkflowUserView>
) {
  const query = keyword.trim().toLowerCase();
  if (!query) return true;
  const createdBy = presentWorkflowActor(workflow.createdBy, usersById);
  const updatedBy = presentWorkflowActor(workflow.updatedBy, usersById);
  const graph = presentWorkflowGraph(workflow.graph);
  const haystack = [
    workflow.name,
    presentWorkflowDescription(workflow.description),
    workflow.id,
    createdBy.label,
    createdBy.detail,
    updatedBy.label,
    updatedBy.detail,
    presentWorkflowReleaseStatus(workflow.releaseStatus).label,
    presentWorkflowAttention(workflow).label,
    presentWorkflowUsage(workflow.usage).label,
    String(graph.nodeCount),
    ...graph.chips.map((chip) => `${chip.label} ${chip.kind}`)
  ]
    .join(' ')
    .toLowerCase();
  return haystack.includes(query);
}
