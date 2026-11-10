export type ApprovalPlanStep = {
  agentName: string;
  role?: string;
};

export function readableApprovalTitle(
  title: string,
  details: Array<{ label: string; value: string }> = [],
  goalTitle = ''
): string {
  const trimmedGoal = goalTitle.trim();
  if (trimmedGoal && /批准执行本轮|开始执行这轮任务/.test(title)) {
    return `开始执行「${trimmedGoal}」？`;
  }
  const match = title.trim().match(/^是否允许[“"](.+?)[”"](?:执行[“"](.+?)[”"])?(?:继续执行)?？$/);
  if (!match) return title;
  const subject = match[1] ?? '';
  const operation = match[2] ?? '';
  const kind = detailValue(details, '操作类型') || '插件';
  if (isReadableAction(operation) && isReadableSubject(subject)) {
    return `允许“${subject}”${operation}？`;
  }
  if (isReadableAction(operation)) {
    return `允许${operation}？`;
  }
  if (isReadableSubject(subject)) {
    return `允许“${subject}”调用外部能力？`;
  }
  return `允许这个${kind}调用外部能力？`;
}

export function approvalCardMeta(details: Array<{ label: string; value: string }>): string {
  const kind = detailValue(details, '操作类型');
  const risk = detailValue(details, '风险级别');
  return [kind, risk ? `${risk}风险` : ''].filter(Boolean).join(' · ');
}

export function approvalPlanItems(
  steps: ApprovalPlanStep[] = [],
  details: Array<{ label: string; value: string }> = []
): Array<{ agentName: string; roleLabel: string }> {
  const fromSteps = steps
    .map((step) => ({
      agentName: step.agentName.trim() || '智能体',
      roleLabel: approvalRoleLabel(step.role)
    }))
    .filter((step) => step.agentName);
  if (fromSteps.length) return fromSteps;
  return details.flatMap((item) => {
    if (!/^步骤\s*\d+$/.test(item.label.trim())) return [];
    const [agentName, roleLabel] = item.value.split(' · ').map((part) => part.trim());
    if (!agentName) return [];
    return [{ agentName, roleLabel: approvalRoleLabel(roleLabel) }];
  });
}

export function approvalFactDetails(
  details: Array<{ label: string; value: string }>,
  hasPlan: boolean
): Array<{ label: string; value: string }> {
  return details.filter((item) => {
    if (/^(执行步骤|参与智能体)$/.test(item.label)) return false;
    if (hasPlan && /^步骤\s*\d+$/.test(item.label.trim())) return false;
    return true;
  });
}

export function approvalRoleLabel(role?: string): string {
  switch (role) {
    case 'review':
    case '审阅':
    case '将审阅':
      return '将审阅';
    case 'synthesize':
    case '汇总':
    case '将汇总':
      return '将汇总';
    default:
      return '将执行';
  }
}

export function approvalRiskTone(
  details: Array<{ label: string; value: string }> = [],
  risk = ''
): 'warn' | 'note' {
  const level = detailValue(details, '风险级别');
  if (level === '高' || level === '严重') return 'warn';
  if (/难以撤销|外部数据|外部动作/.test(risk)) return 'warn';
  return 'note';
}

export function approvalActorMark(name: string): string {
  return [...name.trim()][0] || '智';
}

function detailValue(details: Array<{ label: string; value: string }>, label: string): string {
  return details.find((item) => item.label === label)?.value.trim() ?? '';
}

function isReadableSubject(value: string): boolean {
  return Boolean(value.trim()) && !isOpaqueIdentity(value);
}

function isReadableAction(value: string): boolean {
  const action = value.trim();
  if (!action || isOpaqueIdentity(action) || /^(invoke|call|execute|run|apply)$/i.test(action)) {
    return false;
  }
  return /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(action) || /\s/.test(action);
}

function isOpaqueIdentity(value: string): boolean {
  const text = value.trim();
  if (!text) return true;
  if (/^sha256:/i.test(text)) return true;
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(text)) return true;
  if (/^[0-9A-HJKMNP-TV-Z]{26}$/.test(text)) return true;
  return /^[0-9a-f]{16,}$/i.test(text);
}
