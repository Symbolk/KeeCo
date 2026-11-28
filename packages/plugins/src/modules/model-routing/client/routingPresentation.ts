import { interfaceCopy } from '@keeco/shared/interfaceCopy';

const reasons: Record<string, string> = {
  cost: '预计费用较低',
  'cost-unknown': '费用未知，保留原模型',
  'cache-retained': '保留缓存收益',
  retained: '保留原模型',
  default: '沿用默认模型',
  explicit: '按明确选择',
  role: '按任务角色',
  priority: '按候选顺序',
  policy: '按路由策略'
};

export const modelRoutingReasonLabel = (reason: string) =>
  Object.hasOwn(reasons, reason)
    ? interfaceCopy(reasons[reason]!)
    : reason
      ? interfaceCopy('未识别的原因（{{reason}}）', { reason })
      : interfaceCopy('未记录');

const explanations: Record<string, string> = {
  cost: '在符合要求且有可比报价的候选中，按预计费用选择模型。',
  'cost-unknown': '选用模型没有可计算的费用估算；记录未提供更具体的报价缺失原因。',
  'cache-retained': '策略保留了带有输入缓存记录的上一模型。',
  retained: '策略保留了上一模型。',
  default: '策略返回了当时的默认模型；记录未提供更具体的保留原因。',
  explicit: '采用调用方明确指定的模型。',
  role: '采用此任务角色的偏好模型。',
  priority: '按保存的候选顺序，选择首个通过路由检查的模型。',
  policy: '由记录中的路由策略返回该模型。'
};
export const modelRoutingReasonExplanation = (reason: string) =>
  Object.hasOwn(explanations, reason) ? interfaceCopy(explanations[reason]!) : undefined;
