import type { SessionTaskMode } from '@keeco/contracts';

/** Mode narrows execution; it never grants a capability or bypasses approval. */
export function taskModeAllowsTool(
  mode: SessionTaskMode | undefined,
  facts:
    | {
        sideEffect: 'none' | 'idempotent' | 'external-unknown';
        executionPin?: { capability: string; operation?: string } | undefined;
      }
    | null
    | undefined
) {
  if (mode === undefined || mode === 'execute') return true;
  if (!facts) return false;
  if (facts.sideEffect === 'none') return true;
  const pin = facts.executionPin;
  if (!pin || pin.operation !== undefined) return false;
  // These native bookkeeping capabilities affect this conversation only.
  return ['session.question', 'agent.finish', ...(mode === 'plan' ? ['agent.plan'] : [])].includes(
    pin.capability
  );
}

export function inheritedTaskMode(
  parent: SessionTaskMode | undefined,
  requested: SessionTaskMode | undefined
): SessionTaskMode | undefined {
  if (parent === 'ask') return 'ask';
  if (parent === 'plan') return requested === 'ask' ? 'ask' : 'plan';
  return requested ?? parent;
}

export function taskModeInstruction(mode: SessionTaskMode | undefined): string {
  if (mode === 'ask')
    return '当前为问答模式。只读取已授权资料、代码和状态并回答问题，不修改项目或外部资源，不运行有副作用的命令。需要实施时说明下一步，等待用户通过新输入选择执行。工具权限仍须逐项校验。';
  if (mode === 'plan')
    return '当前为计划模式。读取实际资料与代码，澄清必要问题，维护可审阅的方案与验收标准。agent.plan 只记录调查、澄清、编写方案的实际进度；待实施步骤写入最终方案，不能标为已经完成。最终答复完整呈现建议实施步骤、关键约束及验证方式，用户可从方案审阅入口开始执行。不要实施业务变更、提交代码或运行有副作用的命令。方案就绪后交给用户审阅；批准方案不等于授予资源权限。';
  return '';
}
