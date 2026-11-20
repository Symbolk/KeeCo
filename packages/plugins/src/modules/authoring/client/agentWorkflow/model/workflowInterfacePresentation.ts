import type { WorkflowSpec } from '@keeco/plugins/builtin/agents/client/lifecycle';
import type { Workflow } from '@keeco/shared/api/types/workflow';
import { presentWorkflowReleaseStatus } from './workflowListPresentation';

const SCHEMA_TYPE_LABELS: Record<string, string> = {
  string: '文本',
  number: '数字',
  integer: '整数',
  boolean: '布尔',
  object: '对象',
  array: '列表',
  null: '空'
};

const TRIGGER_LABELS: Record<string, string> = {
  manual: '手动',
  conversation: '对话',
  agentCall: '智能体调用',
  http: 'HTTP',
  schedule: '定时',
  event: '事件',
  queue: '队列',
  webhook: 'Webhook'
};

function schemaForReference(spec: WorkflowSpec, schemaRef: string) {
  const name = schemaRef.match(/^#\/schemas\/([^/]+)$/)?.[1];
  if (!name) return undefined;
  return spec.graph.schemas.find((schema) => schema.name === name)?.schema;
}

function schemaTypeLabel(schema: { type: string; items?: { type: string } }): string {
  if (schema.type === 'array') {
    const item = schema.items ? SCHEMA_TYPE_LABELS[schema.items.type] : undefined;
    return item ? `${item}列表` : '列表';
  }
  return SCHEMA_TYPE_LABELS[schema.type] ?? schema.type;
}

export function presentWorkflowSchemaFields(spec: WorkflowSpec, schemaRef: string): string[] {
  const schema = schemaForReference(spec, schemaRef);
  if (!schema) return ['尚未定义'];
  if (schema.type !== 'object' || schema.properties.length === 0) {
    return [schemaTypeLabel(schema)];
  }
  return schema.properties.map((property) => {
    const required = schema.required.includes(property.name);
    const type = schemaTypeLabel(property.schema);
    return required ? `${property.name} · ${type} · 必填` : `${property.name} · ${type}`;
  });
}

export function presentWorkflowTriggers(spec: WorkflowSpec): string[] {
  if (spec.triggerContract.triggers.length === 0) return ['尚未配置'];
  return spec.triggerContract.triggers.map((trigger) => {
    const label = TRIGGER_LABELS[trigger.kind] ?? trigger.kind;
    if (trigger.kind === 'http') return `${label} · ${trigger.http.method} ${trigger.http.path}`;
    if (trigger.kind === 'schedule') return `${label} · ${trigger.schedule.cron}`;
    return label;
  });
}

export function presentWorkflowCanvasMeta(input: {
  scopeName?: string;
  draftVersion?: number;
  issueCount: number;
  authoredNodeCount: number;
  releaseStatus?: Workflow['releaseStatus'];
}): string {
  const scope = input.scopeName?.trim();
  const check =
    input.authoredNodeCount === 0
      ? '尚未编排'
      : input.issueCount > 0
        ? `${input.issueCount} 项待处理`
        : '检查通过';
  const release =
    !input.releaseStatus || input.releaseStatus === 'not_released'
      ? '尚未发布'
      : presentWorkflowReleaseStatus(input.releaseStatus).label;
  return [
    scope ? `${scope}资源` : undefined,
    input.draftVersion != null ? `草稿修订 ${input.draftVersion}` : undefined,
    check,
    release
  ]
    .filter((part) => part)
    .join(' · ');
}
