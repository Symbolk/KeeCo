import { describe, expect, it } from 'vitest';
import {
  approvalCardMeta,
  approvalFactDetails,
  approvalPlanItems,
  approvalRiskTone,
  readableApprovalTitle
} from './approvalDisplay';

describe('readableApprovalTitle', () => {
  it('keeps a concrete subject and action', () => {
    expect(readableApprovalTitle('是否允许“消息插件”执行“发送消息”？')).toBe(
      '允许“消息插件”发送消息？'
    );
  });

  it('does not show an opaque id and generic invoke as the ask', () => {
    expect(
      readableApprovalTitle('是否允许“01a03ed3-413d-770e-8ba4-6f1d506754f8”执行“invoke”？', [
        { label: '操作类型', value: '插件' },
        { label: '风险级别', value: '高' }
      ])
    ).toBe('允许这个插件调用外部能力？');
  });

  it('leaves an already-readable title unchanged', () => {
    expect(readableApprovalTitle('允许“消息插件”发送消息？')).toBe('允许“消息插件”发送消息？');
  });

  it('uses the goal as the parent-run ask', () => {
    expect(readableApprovalTitle('批准执行本轮运行？', [], '你好')).toBe('开始执行「你好」？');
  });
});

describe('approvalPlanItems', () => {
  it('lists named agents from the current run instead of step counts', () => {
    expect(
      approvalPlanItems(
        [{ agentName: '创建助手', role: 'delegate' }],
        [
          { label: '执行步骤', value: '1' },
          { label: '参与智能体', value: '1' }
        ]
      )
    ).toEqual([{ agentName: '创建助手', roleLabel: '将执行' }]);
  });

  it('reads named steps from the approval payload when the run is absent', () => {
    expect(approvalPlanItems([], [{ label: '步骤 1', value: '创建助手 · 执行' }])).toEqual([
      { agentName: '创建助手', roleLabel: '将执行' }
    ]);
  });
});

describe('approvalFactDetails', () => {
  it('drops count-only pills once the plan list is visible', () => {
    expect(
      approvalFactDetails(
        [
          { label: '执行步骤', value: '1' },
          { label: '参与智能体', value: '1' },
          { label: '操作类型', value: '插件' }
        ],
        true
      )
    ).toEqual([{ label: '操作类型', value: '插件' }]);
  });
});

describe('approvalRiskTone', () => {
  it('keeps ordinary permission copy as a footnote', () => {
    expect(approvalRiskTone([], '按已发布权限执行，不会扩大权限。')).toBe('note');
  });

  it('keeps high-risk plugin copy as a warning', () => {
    expect(
      approvalRiskTone(
        [{ label: '风险级别', value: '高' }],
        '此操作可能修改外部数据或触发外部动作。'
      )
    ).toBe('warn');
  });
});

describe('approvalCardMeta', () => {
  it('joins kind and risk without repeating the confirmation', () => {
    expect(
      approvalCardMeta([
        { label: '操作类型', value: '插件' },
        { label: '风险级别', value: '高' }
      ])
    ).toBe('插件 · 高风险');
  });
});
