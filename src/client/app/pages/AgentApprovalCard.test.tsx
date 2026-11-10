import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { AgentApprovalCard } from './AgentApprovalCard';
import type { AgentApprovalRequest } from './agentComposerContext';

afterEach(cleanup);
const request: AgentApprovalRequest = {
  interactionId: 'approval-1',
  scope: 'operation',
  title: '授权创建 PPTX？',
  description: '由 KeeCo Office 执行',
  risk: '此操作可能修改外部数据。',
  details: [{ label: '风险级别', value: '高' }],
  expectedVersion: 2,
  review: { operation: '创建 PPTX', target: '年度工作汇报', preview: '{"format":"pptx"}' },
  approve: { label: '允许', decisionKey: 'allow-1', decisionDigest: 'digest-1' },
  reject: { label: '拒绝', decisionKey: 'deny-1', decisionDigest: 'digest-2' }
};

it('shows the concrete scope and call, and keeps separate bound allow/reject decisions', () => {
  const decide = vi.fn();
  const { rerender } = render(
    <AgentApprovalCard
      request={request}
      pending={false}
      goalTitle="准备年度汇报"
      steps={[{ agentName: '信息核验助手' }]}
      onDecide={decide}
    />
  );
  expect(screen.getByText('授权范围：仅本次操作')).toBeTruthy();
  expect(screen.getByText('年度工作汇报')).toBeTruthy();
  expect(screen.getByText('信息核验助手')).toBeTruthy();
  expect(screen.getByText('调用内容')).toBeTruthy();
  expect(screen.getByText('{"format":"pptx"}')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '仅允许本次操作' }));
  expect(decide).toHaveBeenLastCalledWith(request.approve, true);
  fireEvent.click(screen.getByRole('button', { name: '拒绝本次操作' }));
  expect(decide).toHaveBeenLastCalledWith(request.reject, false);
  rerender(
    <AgentApprovalCard request={request} pending error="版本已变化，请重新核对" onDecide={decide} />
  );
  expect(
    screen
      .getAllByRole('button')
      .filter((button) => !button.getAttribute('aria-label')?.endsWith('，查看全文'))
      .every((button) => (button as HTMLButtonElement).disabled)
  ).toBe(true);
  expect(screen.getByRole('alert').textContent).toContain('版本已变化');
});

it('does not offer an uninformed operation approval when call evidence is missing', () => {
  render(
    <AgentApprovalCard
      request={{ ...request, review: undefined }}
      pending={false}
      onDecide={vi.fn()}
    />
  );
  expect(screen.getByRole('button', { name: '仅允许本次操作' })).toHaveProperty('disabled', true);
  expect(screen.getByRole('button', { name: '拒绝本次操作' })).toHaveProperty('disabled', false);
});

it('distinguishes a plan authorization from a single operation', () => {
  render(
    <AgentApprovalCard
      request={{ ...request, scope: 'run', title: '开始执行「年度汇报」？', review: undefined }}
      pending={false}
      onDecide={vi.fn()}
    />
  );
  expect(screen.getByText('授权范围：仅本轮规划')).toBeTruthy();
  expect(screen.getByRole('button', { name: '批准本轮规划' })).toHaveProperty('disabled', false);
});

it('presents an exact Host call as one operation while retaining the run decision contract', () => {
  const decide = vi.fn();
  const hostRequest = { ...request, scope: 'run' as const };
  render(
    <AgentApprovalCard
      request={hostRequest}
      pending={false}
      goalTitle="先提问然后创建并写入导出，重复整段用户原始请求"
      goalOutcome="不应替代当前操作的说明"
      steps={[{ agentName: '上一轮已完成的助手' }]}
      onDecide={decide}
    />
  );
  expect(screen.getByText('授权范围：仅本次操作')).toBeTruthy();
  expect(screen.queryByText('所属任务')).toBeNull();
  expect(screen.queryByText('上一轮已完成的助手')).toBeNull();
  expect(screen.queryByText('不应替代当前操作的说明')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '仅允许本次操作' }));
  expect(decide).toHaveBeenLastCalledWith(hostRequest.approve, true);
  expect(hostRequest.scope).toBe('run');
});
