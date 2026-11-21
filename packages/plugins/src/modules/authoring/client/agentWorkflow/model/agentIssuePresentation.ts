import type { AgentValidationIssue } from './workflowValidation';

export interface AgentIssuePresentation {
  title: string;
  guidance: string;
  technicalDetails: string;
}

export function presentAgentIssue(issue: AgentValidationIssue): AgentIssuePresentation {
  const common = { technicalDetails: issue.message };
  switch (issue.reason) {
    case 'model_required':
      return {
        ...common,
        title: '还没有选择智能体模型',
        guidance: '选择一个已授权模型后再运行或发布。'
      };
    case 'instructions_required':
      return {
        ...common,
        title: '智能体任务还没有写清楚',
        guidance: '补充任务目标、执行边界和完成标准。'
      };
    case 'turn_limit_invalid':
      return {
        ...common,
        title: '执行轮次设置无效',
        guidance: '把最多执行轮次调整到 1–16。'
      };
    case 'input_contract_invalid':
      return {
        ...common,
        title: '智能体输入输出合同无效',
        guidance: '恢复标准模型请求输入和模型响应输出。'
      };
    case 'plugin_unavailable':
      return {
        ...common,
        title: '智能体插件已经不可用',
        guidance: '移除失效插件，再从当前插件或技能中重新选择。'
      };
    case 'plugin_invalid':
      return {
        ...common,
        title: '智能体插件配置无效',
        guidance: '重新选择插件及其操作，并补全用途说明。'
      };
    case 'plugin_duplicate':
      return {
        ...common,
        title: '同一插件被重复授权',
        guidance: '每个插件操作只保留一项。'
      };
    default:
      break;
  }

  switch (issue.code) {
    case 'duplicate_node_id':
      return {
        ...common,
        title: '智能体结构发生节点冲突',
        guidance: '重新创建当前智能体草稿后再配置。'
      };
    case 'entry_node_missing':
    case 'incomplete_control_flow':
      return {
        ...common,
        title: '智能体执行结构不完整',
        guidance: '智能体必须保持“开始 → 智能体执行 → 输出（可选）→ 结束”。'
      };
    default:
      return {
        ...common,
        title: '智能体配置还没有准备好',
        guidance: '检查模型、系统提示词和已授权插件后再运行。'
      };
  }
}
