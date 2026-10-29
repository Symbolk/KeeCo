import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { CollaborationRunInputRequestView } from '@keeco/shared/api';
import { AgentInputRequestCard } from './AgentInputRequestCard';

const request: CollaborationRunInputRequestView = {
  type: 'input_request',
  status: 'pending',
  interactionId: 'input-1',
  stepId: 'step-01',
  agentName: 'KeeCo',
  prompt: '您希望如何提供论文信息？',
  options: [
    '我自己去搜索后粘贴文本',
    '请基于您已知的代表性论文直接生成（无需实时链接）',
    '提供本地文件/URL让我读取'
  ],
  expectedVersion: 1,
  deadline: '2026-08-31T01:46:00Z'
};

describe('AgentInputRequestCard', () => {
  it('renders one radio per option and submits the last option with optional text', () => {
    const onChange = vi.fn();
    const onSubmitAnswer = vi.fn();
    const { rerender } = render(
      <AgentInputRequestCard
        request={request}
        value=""
        pending={false}
        onChange={onChange}
        onSubmit={vi.fn()}
        onSubmitAnswer={onSubmitAnswer}
      />
    );

    expect(screen.getAllByRole('radio')).toHaveLength(3);
    fireEvent.click(screen.getByRole('radio', { name: '提供本地文件/URL让我读取' }));
    expect(onChange).toHaveBeenCalledWith('提供本地文件/URL让我读取');

    rerender(
      <AgentInputRequestCard
        request={request}
        value="提供本地文件/URL让我读取"
        pending={false}
        onChange={onChange}
        onSubmit={vi.fn()}
        onSubmitAnswer={onSubmitAnswer}
      />
    );

    fireEvent.change(screen.getByRole('textbox', { name: '补充说明' }), {
      target: { value: 'https://example.com/paper.pdf' }
    });
    fireEvent.click(screen.getByRole('button', { name: '确认继续' }));
    expect(onSubmitAnswer).toHaveBeenCalledWith(
      '提供本地文件/URL让我读取：https://example.com/paper.pdf'
    );
  });

  it('uses checkboxes for multiple selection', () => {
    const { container } = render(
      <AgentInputRequestCard
        request={{ ...request, selectionMode: 'multiple', options: ['摘要', '引用'] }}
        value=""
        pending={false}
        onChange={vi.fn()}
        onSubmit={vi.fn()}
      />
    );

    expect(container.querySelectorAll('input[type="checkbox"]')).toHaveLength(2);
    expect(container.querySelectorAll('input[type="radio"]')).toHaveLength(0);
    expect(screen.queryByRole('button', { name: '稍后补充' })).toBeNull();
  });

  it('retains a submitted structured reply until the server resolves its request', () => {
    const structuredRequest = {
      ...request,
      options: [],
      prompt:
        '```ask-human-help\n' +
        JSON.stringify({
          version: '1',
          id: 'review-scope',
          title: '请明确审查对象',
          fields: [{ id: 'scope', type: 'short_text', label: '审查范围', required: true }]
        }) +
        '\n```'
    };
    const props = {
      request: structuredRequest,
      value: '',
      pending: false,
      onChange: vi.fn(),
      onSubmit: vi.fn(),
      onSubmitAnswer: vi.fn()
    };
    const { container, rerender } = render(<AgentInputRequestCard {...props} />);
    expect(screen.queryByText('KeeCo')).toBeNull();
    expect(screen.queryByText('这里需要你看一眼')).toBeNull();
    expect(screen.queryByText(/回复截止/)).toBeNull();
    fireEvent.change(screen.getByRole('textbox', { name: '审查范围' }), {
      target: { value: '九月发布前的权限审查' }
    });
    fireEvent.click(screen.getByRole('button', { name: '提交并继续' }));
    expect(props.onSubmitAnswer).toHaveBeenCalledWith(
      '我已完成“请明确审查对象”的补充：\n- 审查范围：九月发布前的权限审查'
    );
    rerender(<AgentInputRequestCard {...props} pending />);
    expect(screen.getByRole('status').textContent).toContain('正在提交信息');
    expect(container.querySelector('fieldset')?.disabled).toBe(true);
    expect(screen.getByRole('textbox', { name: '审查范围' }).matches(':disabled')).toBe(true);
    rerender(<AgentInputRequestCard {...props} error="连接中断，请重试" />);
    expect(screen.getByRole('alert').textContent).toBe('连接中断，请重试');
    expect((screen.getByRole('textbox', { name: '审查范围' }) as HTMLInputElement).value).toBe(
      '九月发布前的权限审查'
    );
    expect(container.querySelectorAll('h3')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: '提交并继续' }));
    expect(props.onSubmitAnswer).toHaveBeenCalledTimes(2);
    expect(props.onSubmitAnswer.mock.calls[1]).toEqual(props.onSubmitAnswer.mock.calls[0]);
  });
});

it('keeps a failed reply note on retry and does not carry it into another request', () => {
  const submit = vi.fn();
  const props = {
    request,
    value: request.options[0]!,
    pending: false,
    onChange: vi.fn(),
    onSubmit: vi.fn(),
    onSubmitAnswer: submit
  };
  const { rerender } = render(<AgentInputRequestCard {...props} />);
  fireEvent.change(screen.getByRole('textbox', { name: '补充说明' }), {
    target: { value: '这次只看摘要' }
  });
  rerender(<AgentInputRequestCard {...props} error="提交失败" />);
  fireEvent.click(screen.getByRole('button', { name: '确认继续' }));
  expect(submit).toHaveBeenLastCalledWith(`${request.options[0]}；补充说明：这次只看摘要`);
  rerender(<AgentInputRequestCard {...props} request={{ ...request, interactionId: 'input-2' }} />);
  expect((screen.getByRole('textbox', { name: '补充说明' }) as HTMLInputElement).value).toBe('');
  fireEvent.click(screen.getByRole('button', { name: '确认继续' }));
  expect(submit).toHaveBeenLastCalledWith(request.options[0]);
});
