import type {
  AgentExecutionObservationView,
  AgentOperationStatus,
  AgentOperationView,
  AgentWorkflowExecutionObservationView
} from '@keeco/shared/api';
import type { AgentProcessStep } from './AgentWorkspaceContext';

/**
 * Project an agent execution observation into the safe transcript step list.
 * Every operation kind maps to attribution-level copy only: skill disclosures
 * name the pinned skill key, never the instruction body.
 */

function workStepStatus(status: AgentOperationStatus): AgentProcessStep['status'] {
  if (status === 'pending' || status === 'running') return 'running';
  if (status === 'succeeded') return 'done';
  return 'failed';
}

function operationDuration(operation: AgentOperationView) {
  if (!operation.startedAt || !operation.completedAt) return undefined;
  const startedAt = Date.parse(operation.startedAt);
  const completedAt = Date.parse(operation.completedAt);
  if (!Number.isFinite(startedAt) || !Number.isFinite(completedAt) || completedAt < startedAt) {
    return undefined;
  }
  return completedAt - startedAt;
}

function statusDetail(
  status: AgentOperationStatus,
  completed: string,
  running: string,
  failed: string
) {
  if (status === 'succeeded') return completed;
  if (status === 'pending' || status === 'running') return running;
  return failed;
}

function modelWorkStep(
  operation: AgentOperationView,
  modelIndex: number,
  modelCount: number
): AgentProcessStep {
  const first = modelIndex === 0;
  const last = modelIndex === modelCount - 1;
  const title =
    modelCount === 1
      ? '理解并完成回答'
      : first
        ? '理解你的问题'
        : last
          ? '整理回答'
          : '结合新信息继续思考';
  const completed = first
    ? '已确认问题重点和处理方式'
    : last
      ? '已结合获得的信息组织回答'
      : '已根据新信息调整回答思路';

  return {
    id: operation.id,
    kind: 'reasoning',
    title,
    detail: statusDetail(
      operation.status,
      completed,
      first ? '正在理解你的问题' : '正在整理已有信息',
      '这一步没有完成'
    ),
    status: workStepStatus(operation.status),
    durationMs: operationDuration(operation)
  };
}

function pluginWorkStep(operation: AgentOperationView): AgentProcessStep {
  const binding = operation.pluginBindingId?.trim().toLocaleLowerCase() ?? '';
  const action = operation.operation?.trim().toLocaleLowerCase() ?? '';
  const memory =
    /memory/.test(binding) || /recall_context|append_message|commit_session/.test(action);

  if (memory) {
    const writes = /append_message|commit_session/.test(action);
    return {
      id: operation.id,
      kind: 'memory',
      title: writes ? '记住本轮内容' : '回忆相关内容',
      detail: statusDetail(
        operation.status,
        writes ? '已将本轮对话加入记忆' : '已参考与当前问题相关的历史内容',
        writes ? '正在整理本轮记忆' : '正在回忆相关内容',
        '本轮记忆处理没有完成'
      ),
      status: workStepStatus(operation.status),
      durationMs: operationDuration(operation)
    };
  }

  const skill = /(^|[-_:])skill([-_:]|$)/.test(binding);
  if (skill) {
    const title = /summari[sz]e|summary/.test(action)
      ? '整理并提炼内容'
      : /analy[sz]e/.test(action)
        ? '分析相关内容'
        : '使用已配置技能';
    return {
      id: operation.id,
      kind: 'skill_call',
      title,
      detail: statusDetail(
        operation.status,
        '已完成所需的技能处理',
        '正在使用适合当前任务的技能',
        '这项技能没有完成'
      ),
      status: workStepStatus(operation.status),
      durationMs: operationDuration(operation)
    };
  }

  const title = /search|query|lookup|retrieve|browse/.test(action)
    ? '查找相关资料'
    : /calendar|schedule|event/.test(action)
      ? '查看相关日程'
      : /file|document|attachment/.test(action)
        ? '读取相关文件'
        : '使用所需工具';

  return {
    id: operation.id,
    kind: 'plugin_call',
    title,
    detail: statusDetail(
      operation.status,
      '已完成回答所需的信息处理',
      '正在完成回答所需的操作',
      '这项操作没有完成'
    ),
    status: workStepStatus(operation.status),
    durationMs: operationDuration(operation)
  };
}

/**
 * Skill disclosures project attribution only: which pinned skill was loaded
 * or read, never the instruction body. The detail names the skill key so the
 * transcript stays auditable without leaking content.
 */
function skillWorkStep(operation: AgentOperationView): AgentProcessStep {
  const key = operation.skillKey?.trim() ?? '';
  const read = operation.operation === 'skill_read';
  const subject = key || '已配置技能';
  const file = operation.skillPath?.trim();
  const reference = file ? `文件 ${file}` : '参考资料';
  return {
    id: operation.id,
    kind: 'skill_call',
    title: read ? '查阅技能参考资料' : '加载技能指令',
    detail: statusDetail(
      operation.status,
      read ? `已读取技能 ${subject} 的${reference}` : `已加载技能 ${subject} 的执行指令`,
      read ? `正在阅读技能 ${subject} 的${reference}` : `正在加载技能 ${subject} 的执行指令`,
      '这项技能操作没有完成'
    ),
    status: workStepStatus(operation.status),
    durationMs: operationDuration(operation)
  };
}

function workflowWorkStep(
  operation: AgentOperationView,
  linked: AgentWorkflowExecutionObservationView | undefined
): AgentProcessStep {
  const workflowSubject = operation.workflowId?.trim() || '';
  const linkedStatus = linked?.status;
  const subjectDetail = workflowSubject ? `工作流 ${workflowSubject}` : '与当前问题相关的工作流程';
  const runningDetail =
    linkedStatus === 'waiting'
      ? `工作流等待中：${subjectDetail}`
      : `正在执行工作流：${subjectDetail}`;
  return {
    id: operation.id,
    kind: 'workflow_call',
    title: '执行工作流',
    detail: statusDetail(
      operation.status,
      `工作流已完成：${subjectDetail}`,
      runningDetail,
      `工作流没有完成：${subjectDetail}`
    ),
    status: workStepStatus(operation.status),
    durationMs: operationDuration(operation)
  };
}

function artifactWorkStep(operation: AgentOperationView): AgentProcessStep {
  return {
    id: operation.id,
    kind: 'artifact_call',
    title: '启动隔离运行环境',
    detail: statusDetail(
      operation.status,
      '已在隔离环境中启动智能体服务',
      '正在准备并启动隔离运行环境',
      '隔离运行环境没有成功启动'
    ),
    status: workStepStatus(operation.status),
    durationMs: operationDuration(operation)
  };
}

function coalesceMemorySteps(steps: AgentProcessStep[]) {
  const memorySteps = steps.filter((step) => step.kind === 'memory');
  if (memorySteps.length <= 1) return steps;

  const firstMemoryIndex = steps.findIndex((step) => step.kind === 'memory');
  const recalled = memorySteps.some((step) => step.title === '回忆相关内容');
  const remembered = memorySteps.some((step) => step.title === '记住本轮内容');
  const failed = memorySteps.some((step) => step.status === 'failed');
  const running = memorySteps.some((step) => step.status === 'running');
  const durationMs = memorySteps.reduce((total, step) => total + (step.durationMs ?? 0), 0);
  const grouped: AgentProcessStep = {
    id: `memory-${memorySteps[0]!.id}`,
    kind: 'memory',
    title: '使用会话记忆',
    detail:
      recalled && remembered
        ? '已回忆相关内容，并记住本轮对话'
        : recalled
          ? '已参考与当前问题相关的历史内容'
          : '已将本轮对话加入记忆',
    status: failed ? 'failed' : running ? 'running' : 'done',
    durationMs: durationMs > 0 ? durationMs : undefined
  };

  const result = steps.filter((step) => step.kind !== 'memory');
  result.splice(firstMemoryIndex, 0, grouped);
  return result;
}

export function agentWorkStepsFromObservation(
  observation: AgentExecutionObservationView
): AgentProcessStep[] {
  const operations = [...observation.operations].sort(
    (left, right) => left.sequence - right.sequence
  );
  const workflowExecutionByOperation = new Map<string, AgentWorkflowExecutionObservationView>();
  for (const linked of observation.workflowExecutions ?? []) {
    if (linked.agentOperationId) {
      workflowExecutionByOperation.set(linked.agentOperationId, linked);
    }
  }
  const modelOperations = operations.filter((operation) => operation.kind === 'model_call');
  let modelIndex = 0;
  const steps = operations.map((operation) => {
    if (operation.kind === 'model_call') {
      const step = modelWorkStep(operation, modelIndex, modelOperations.length);
      modelIndex += 1;
      return step;
    }
    if (operation.kind === 'workflow_call') {
      return workflowWorkStep(operation, workflowExecutionByOperation.get(operation.id));
    }
    if (operation.kind === 'artifact_call') return artifactWorkStep(operation);
    if (operation.kind === 'skill_call') return skillWorkStep(operation);
    return pluginWorkStep(operation);
  });
  return coalesceMemorySteps(steps);
}
