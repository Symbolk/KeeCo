import { useState } from 'react';
import { z } from 'zod';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@keeco/components/basic';
import { apiCommand, apiQuery } from '@keeco/shared/api/client';
import { interfaceCopy as copy } from '@keeco/shared/interfaceCopy';
import type { SessionCallOwner } from '@keeco/client-ui';
import WorkflowSteps from './WorkflowSteps';
import WorkflowCapsule from './WorkflowCapsule';
import './workflowSteps.css';
import {
  cardModel,
  graphNode,
  type CardNode,
  type Headline,
  type WorkflowProgress
} from './workflowCardModel';

const headlines: Record<Headline, [string, 'normal' | 'done' | 'attention' | 'error']> = {
  running: ['执行中', 'attention'],
  waiting_user: ['等待原网页接管', 'attention'],
  completed: ['已完成', 'done'],
  needs_review: ['已中断，请先核对页面结果', 'error'],
  failed: ['执行中断', 'error'],
  unknown: ['结果待核对', 'attention'],
  cancelled: ['已取消', 'normal'],
  waiting: ['等待确认', 'attention'],
  superseded: ['已由新输入接续', 'normal']
};

/** Poll persisted progress after handback as well as while the original call is running. */
function useWorkflowProgress(owner: SessionCallOwner) {
  const waiting = (owner.result as { status?: string } | undefined)?.status === 'waiting_user';
  const running = (owner.status === 'running' || waiting) && !!owner.runId && !!owner.callId;
  return useQuery<{ progress: WorkflowProgress | null }, Error, WorkflowProgress | null>({
    queryKey: ['keeco.workflow.progress', owner.sessionId, owner.runId, owner.callId],
    enabled: running,
    retry: false,
    refetchInterval: (query) => {
      const status = (query.state.data?.progress?.result as { status?: string } | undefined)
        ?.status;
      return running && status !== 'completed' && status !== 'needs_review' ? 1000 : false;
    },
    queryFn: ({ signal }) =>
      apiQuery<{ progress: WorkflowProgress | null }>(
        `/api/v1/runs/${encodeURIComponent(owner.runId!)}/calls/${encodeURIComponent(
          owner.callId!
        )}/progress`,
        { signal }
      ),
    select: (value) => value.progress ?? null
  });
}

export default function WorkflowCallCard(owner: SessionCallOwner) {
  const progress = useWorkflowProgress(owner);
  const model = cardModel(owner, progress.isError ? null : progress.data);
  const [locating, setLocating] = useState(false);
  const [locationNotice, setLocationNotice] = useState('');
  // The ordinary call row already shows transport state when no workflow facts are available.
  if (!model || (!model.nodes.length && !model.message && !model.missing.length)) return null;
  const [label, tone] = headlines[model.headline];
  const finished = model.nodes.filter((node) => node.state === 'completed').length;
  const skipped = model.nodes.filter((node) => node.state === 'skipped').length;
  const count = copy('已完成 {{v0}}/{{v1}}', { v0: finished, v1: model.nodes.length });
  const status =
    model.headline === 'completed'
      ? skipped
        ? copy('已完成，跳过 {{v0}} 个节点', { v0: skipped })
        : count
      : [
          copy(
            model.headline === 'waiting_user' && model.missing.length ? '等待你在原网页填写' : label
          ),
          model.nodes.length ? count : ''
        ]
          .filter(Boolean)
          .join(' · ');
  const { waitingForm } = model;
  const openBrowser = owner.openBrowserResource;
  const locateForm = async () => {
    if (!waitingForm || !openBrowser || locating) return;
    const { resourceId, nodeId, handoffId } = waitingForm;
    setLocating(true);
    setLocationNotice('');
    try {
      await openBrowser(resourceId);
      const { located } = await apiCommand<{ located: boolean }>(
        '/api/v1/interactions/' + encodeURIComponent(resourceId) + '/workflow-form',
        { sessionId: owner.sessionId, nodeId, handoffId }
      );
      if (!located) setLocationNotice(copy('表单当前不可定位，请在已打开的网页中核对。'));
    } catch {
      setLocationNotice(copy('无法定位原网页表单，请检查网页资源后重试。'));
    } finally {
      setLocating(false);
    }
  };
  return (
    <section className="sess-workflow-card" aria-label={copy('工作流执行')}>
      <WorkflowCapsule title={copy('执行步骤')} status={status} tone={tone} nodes={model.nodes}>
        <div className="sess-workflow-card-body">
          {model.message ? <p className="sess-workflow-card-message">{model.message}</p> : null}
          {model.missing.length ? (
            <p className="sess-workflow-card-missing">
              {copy('还缺：{{v0}}', { v0: model.missing.join(', ') })}
            </p>
          ) : null}
          {model.nodes.length ? (
            <WorkflowSteps
              nodes={model.nodes}
              renderAction={(node) =>
                openBrowser && node.id === waitingForm?.nodeId ? (
                  <Button size="small" loading={locating} onClick={() => void locateForm()}>
                    {copy('定位原网页表单')}
                  </Button>
                ) : null
              }
            />
          ) : null}
          {locationNotice ? (
            <p className="sess-workflow-card-missing" role="status">
              {locationNotice}
            </p>
          ) : null}
        </div>
      </WorkflowCapsule>
    </section>
  );
}

const gap = z.object({
  node: z.string(),
  kind: z.enum(['request', 'source', 'page', 'network', 'identity']),
  role: z.string().optional(),
  reason: z.string().optional(),
  operation: z.object({ method: z.string(), path: z.string() }).optional(),
  path: z.string().optional(),
  method: z.string().optional(),
  locations: z
    .array(z.object({ path: z.string(), start: z.number(), end: z.number().optional() }))
    .default([])
});

const draft = z.object({
  status: z.enum(['incomplete_draft', 'awaiting_evidence']),
  workflow: z.object({
    schema: z.literal('mcp.workflow/2'),
    nodes: z.array(graphNode.extend({ verify: z.object({ tool: z.string() }).optional() }))
  }),
  catalog: z.object({ tools: z.array(z.object({ name: z.string() })) }),
  missing: z.array(gap)
});

const gapLabels = {
  request: '接口契约',
  source: '源码证据',
  page: '页面证据',
  network: '响应结构证据',
  identity: '身份接口'
} as const;
const reasonLabels: Readonly<Record<string, string>> = {
  operation_required: '待确认',
  identity_operation_required: '待确认',
  request_unresolved: '接口未识别',
  request_ambiguous: '有多个候选接口',
  request_incompatible: '接口与运行时不兼容',
  request_contract_unconfirmed: '请求契约待确认',
  analysis_truncated: '分析结果未完整返回'
};

function EvidenceGaps({ missing }: { missing: z.infer<typeof gap>[] }) {
  if (!missing.length) return null;
  return (
    <ul className="sess-workflow-evidence" aria-label={copy('待补证据')}>
      {missing.map(({ kind, role, reason, operation, method, path, locations }, index) => {
        const endpoint = operation ?? (method && path ? { method, path } : undefined);
        return (
          <li key={index}>
            <span>
              {copy(role === 'readback' && kind === 'request' ? '回读接口' : gapLabels[kind])}
            </span>
            <span>{copy(reason && reasonLabels[reason] ? reasonLabels[reason] : '待补证')}</span>
            {endpoint ? (
              <code>
                {endpoint.method} {endpoint.path}
              </code>
            ) : null}
            {locations.map(({ path: file, start, end }) => (
              <code key={`${file}:${start}:${end ?? start}`}>
                {file}:{start}
                {end && end > start ? `–${end}` : ''}
              </code>
            ))}
          </li>
        );
      })}
    </ul>
  );
}

export function WorkflowDraftCard(owner: SessionCallOwner) {
  if (owner.status !== 'succeeded' && owner.status !== 'completed') return null;
  const parsed = draft.safeParse(owner.result);
  if (!parsed.success) return null;
  const { workflow, catalog, missing } = parsed.data;
  const tools = new Set(catalog.tools.map(({ name }) => name));
  const byNode = new Map<string, z.infer<typeof gap>[]>();
  for (const item of missing) {
    const items = byNode.get(item.node);
    if (items) items.push(item);
    else byNode.set(item.node, [item]);
  }
  const nodes: CardNode[] = workflow.nodes.map(({ tool, verify, ...node }) => ({
    ...node,
    ...(tool && tools.has(tool) ? { tool } : {}),
    ...(verify && tools.has(verify.tool) ? { verify: verify.tool } : {}),
    state: byNode.has(node.id) ? 'awaiting_evidence' : 'draft'
  }));

  return (
    <section className="sess-workflow-card" aria-label={copy('流程草稿')}>
      <WorkflowCapsule
        title={copy('流程草稿')}
        status={copy('待补证据 {{v0}} 项', { v0: missing.length })}
        tone={missing.length ? 'attention' : 'normal'}
        nodes={nodes}
      >
        <div className="sess-workflow-card-body">
          <WorkflowSteps
            nodes={nodes}
            prerequisite={
              byNode.has('identity')
                ? {
                    title: copy('身份确认'),
                    content: <EvidenceGaps missing={byNode.get('identity') ?? []} />
                  }
                : undefined
            }
            renderDetails={(node) =>
              byNode.has(node.id) ? <EvidenceGaps missing={byNode.get(node.id)!} /> : null
            }
          />
        </div>
      </WorkflowCapsule>
    </section>
  );
}
