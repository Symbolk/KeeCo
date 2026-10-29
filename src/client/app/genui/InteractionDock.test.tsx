/**
 * 统一 Session — InteractionDock: approvals and questions above the composer.
 *
 * What is asserted: an approval card shows the mode that asked, the target
 * and the concrete changes, and hands its own request to the decision
 * handler exactly once while in flight; a failed decision stays on the card;
 * questions answer by option or free text; several pending items page left
 * and right in one panel; nothing pending renders nothing.
 */

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import InteractionDock from './InteractionDock';
import type { ApprovalRequest } from './approvalPresentation';
import type { SessionItemView } from '../session/types';

const api = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('@keeco/shared/api', async (original) => ({
  ...(await original<typeof import('@keeco/shared/api')>()),
  apiGet: api.get
}));
beforeEach(() => {
  api.get.mockReset().mockResolvedValue({ offer: null, offerDigest: null });
});
afterEach(() => {
  cleanup();
});

const request: ApprovalRequest = {
  itemId: 'call:edit',
  runId: 'run-1',
  callId: 'edit',
  requestDigest: 'a'.repeat(64),
  action: '编辑文档',
  target: '季度报告.docx',
  category: 'edit',
  mode: 'on_demand',
  reason: '将执行所列修改。仅授权本次调用，不会开启持续授权。',
  changes: ['替换文字：“旧标题” → “新标题”'],
  more: 2
};

const question = (payload: unknown): SessionItemView => ({
  itemId: 'q:1',
  sessionId: 's1',
  kind: 'question',
  parentItemId: null,
  revision: 1,
  throughCursor: 'cur-1',
  audience: 'members',
  payload
});

describe('InteractionDock', () => {
  it('allows full native write content to be reviewed without treating it as markup', async () => {
    const content = '<script>unsafe()</script>\nsecond line\n'.repeat(100);
    const { container } = render(
      <InteractionDock
        questions={[]}
        approvals={[{ ...request, fileContent: content }]}
        onAnswer={vi.fn()}
        onDecideApproval={vi.fn()}
      />
    );
    expect(container.querySelector('details')).toBeNull();
    expect(container.querySelector('.keeco-review-text')?.textContent).toBe(content);
    expect(screen.getByRole('button', { name: '写入内容，查看全文' })).toBeTruthy();
    expect(container.querySelector('script')).toBeNull();
    expect(await screen.findByRole('button', { name: '仅本次允许' })).toBeTruthy();
  });
  it('renders multiline file previews as text and keeps the unified decision controls', async () => {
    const after = 'const html = "<script>unsafe()</script>";\nexport { html };\n';
    render(
      <InteractionDock
        questions={[]}
        approvals={[
          {
            ...request,
            action: 'ZCode · 创建文件',
            changes: [],
            more: 0,
            fileChange: { before: null, after }
          }
        ]}
        onAnswer={vi.fn()}
        onDecideApproval={vi.fn()}
      />
    );
    expect(
      screen.getByRole('button', { name: '修改后，查看全文' }).querySelector('.keeco-review-text')
        ?.textContent
    ).toBe(after);
    expect(screen.getByText('文件尚不存在')).toBeTruthy();
    expect(await screen.findByRole('button', { name: '仅本次允许' })).toBeTruthy();
    expect(
      screen.getByRole('button', { name: '修改后，查看全文' }).querySelector('script')
    ).toBeNull();
  });
  it('uses the same answer handler and submission lock when a conversational prompt is skipped', async () => {
    const onAnswer = vi.fn().mockResolvedValue(undefined);
    const item = question({
      question: '最近想推进什么？',
      options: ['项目', '学习'],
      responseMode: 'respond'
    });
    render(
      <InteractionDock
        questions={[item]}
        approvals={[]}
        onAnswer={onAnswer}
        onDecideApproval={vi.fn()}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: '先跳过' }));
    await waitFor(() => expect(onAnswer).toHaveBeenCalledTimes(1));
    expect(onAnswer).toHaveBeenCalledWith([
      { item, answer: '这次先跳过，不用追问，也不要把跳过当成我的长期偏好。' }
    ]);
    await waitFor(() =>
      expect((screen.getByRole('button', { name: '先跳过' }) as HTMLButtonElement).disabled).toBe(
        true
      )
    );
  });
  it('explains stale approval decisions in the user language', async () => {
    render(
      <InteractionDock
        questions={[]}
        approvals={[request]}
        onAnswer={vi.fn()}
        onDecideApproval={async () => {
          throw new Error('stale');
        }}
      />
    );
    fireEvent.click(await screen.findByRole('button', { name: '仅本次允许' }));
    expect((await screen.findByRole('alert')).textContent).toContain('这项确认已失效');
  });
  it('renders nothing when nothing waits on the user', () => {
    const { container } = render(
      <InteractionDock
        questions={[]}
        approvals={[]}
        onAnswer={vi.fn()}
        onDecideApproval={vi.fn()}
      />
    );
    expect(container.firstChild).toBeNull();
  });

  it('shows a readable approval card and decides with the request itself', async () => {
    let finish!: () => void;
    const onDecideApproval = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));
    render(
      <InteractionDock
        questions={[]}
        approvals={[request]}
        onAnswer={vi.fn()}
        onDecideApproval={onDecideApproval}
      />
    );
    const card = screen.getByRole('article', { name: '需要确认：编辑文档' });
    expect(within(card).getByText('本次任务 · 帮我批准')).toBeTruthy();
    expect(within(card).getByText('· 季度报告.docx', { exact: false })).toBeTruthy();
    expect(within(card).getByText('替换文字：“旧标题” → “新标题”')).toBeTruthy();
    expect(within(card).getByText('另有 2 项')).toBeTruthy();
    expect(card.textContent).not.toMatch(/run-1|aaaa/);
    fireEvent.click(await within(card).findByRole('button', { name: '仅本次允许' }));
    fireEvent.click(within(card).getByRole('button', { name: '仅本次允许' }));
    expect(onDecideApproval).toHaveBeenCalledTimes(1);
    expect(onDecideApproval).toHaveBeenCalledWith(request, 'approved');
    expect((within(card).getByRole('button', { name: '拒绝' }) as HTMLButtonElement).disabled).toBe(
      true
    );
    finish();
    await waitFor(() =>
      expect(
        (within(card).getByRole('button', { name: '拒绝' }) as HTMLButtonElement).disabled
      ).toBe(false)
    );
  });

  it('keeps a failed decision on the card', async () => {
    render(
      <InteractionDock
        questions={[]}
        approvals={[request]}
        onAnswer={vi.fn()}
        onDecideApproval={vi.fn(() => Promise.reject(new Error('该请求已过期')))}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: '拒绝' }));
    expect((await screen.findByRole('alert')).textContent).toBe('该请求已过期');
  });

  it('answers a question by option or by free text', () => {
    const onAnswer = vi.fn();
    const { rerender } = render(
      <InteractionDock
        questions={[question({ question: '使用哪个数据源？', options: ['旧的', '新的'] })]}
        approvals={[]}
        onAnswer={onAnswer}
        onDecideApproval={vi.fn()}
      />
    );
    fireEvent.click(screen.getByRole('radio', { name: '新的' }));
    expect(onAnswer).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '回答' }));
    expect(onAnswer).toHaveBeenLastCalledWith([
      { item: expect.objectContaining({ itemId: 'q:1' }), answer: '新的' }
    ]);
    rerender(
      <InteractionDock
        questions={[
          { ...question({ question: '出发时间？', reason: '影响行程安排' }), itemId: 'q:2' }
        ]}
        approvals={[]}
        onAnswer={onAnswer}
        onDecideApproval={vi.fn()}
      />
    );
    expect(screen.getByText('影响行程安排')).toBeTruthy();
    fireEvent.change(screen.getByRole('textbox', { name: '回答' }), {
      target: { value: '上午九点' }
    });
    fireEvent.keyDown(screen.getByRole('textbox', { name: '回答' }), {
      key: 'Enter',
      ctrlKey: true
    });
    expect(onAnswer).toHaveBeenLastCalledWith([
      { item: expect.objectContaining({ itemId: 'q:2' }), answer: '上午九点' }
    ]);
  });

  it('accepts a free-text answer beside the offered options', () => {
    const onAnswer = vi.fn();
    render(
      <InteractionDock
        questions={[question({ question: '使用哪个数据源？', options: ['旧的', '新的'] })]}
        approvals={[]}
        onAnswer={onAnswer}
        onDecideApproval={vi.fn()}
      />
    );
    const other = screen.getByRole('textbox', { name: '其他回答' });
    expect(other.getAttribute('placeholder')).toBe('输入其他回答');
    fireEvent.change(other, { target: { value: '两个都用' } });
    fireEvent.click(screen.getByRole('button', { name: '回答' }));
    expect(onAnswer).toHaveBeenCalledWith([
      { item: expect.objectContaining({ itemId: 'q:1' }), answer: '两个都用' }
    ]);
  });

  it('keeps multi-question choices local across pages and submits the complete group once', async () => {
    let reject!: (error: Error) => void;
    const onAnswer = vi.fn(
      () =>
        new Promise<void>((_resolve, fail) => {
          reject = fail;
        })
    );
    const first = question({
      question: '听众？',
      options: ['团队', '客户'],
      askedByRun: 'r',
      sourceInputSeq: 1
    });
    const second = {
      ...question({
        question: '材料？',
        options: ['已有', '没有'],
        askedByRun: 'r',
        sourceInputSeq: 1
      }),
      itemId: 'q:2'
    };
    render(
      <InteractionDock
        questions={[first, second]}
        approvals={[]}
        onAnswer={onAnswer}
        onDecideApproval={vi.fn()}
      />
    );
    fireEvent.click(screen.getByRole('radio', { name: '团队' }));
    expect(onAnswer).not.toHaveBeenCalled();
    expect(
      (screen.getByRole('button', { name: '提交全部回答' }) as HTMLButtonElement).disabled
    ).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: '下一项' }));
    fireEvent.click(screen.getByRole('radio', { name: '没有' }));
    fireEvent.click(screen.getByRole('button', { name: '上一项' }));
    expect((screen.getByRole('radio', { name: '团队' }) as HTMLInputElement).checked).toBe(true);
    expect(onAnswer).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '提交全部回答' }));
    fireEvent.click(screen.getByRole('button', { name: '下一项' }));
    fireEvent.click(screen.getByRole('button', { name: '提交全部回答' }));
    expect(onAnswer).toHaveBeenCalledTimes(1);
    expect(onAnswer).toHaveBeenCalledWith([
      { item: first, answer: '团队' },
      { item: second, answer: '没有' }
    ]);
    reject(new Error('提交失败'));
    expect((await screen.findByRole('alert')).textContent).toBe('提交失败');
    expect((screen.getByRole('radio', { name: '没有' }) as HTMLInputElement).checked).toBe(true);
  });

  it('pages through everything that waits, one item at a time', () => {
    const second: ApprovalRequest = {
      ...request,
      itemId: 'call:run',
      callId: 'run',
      action: '运行命令'
    };
    const pending = question({ question: '使用哪个数据源？', options: ['旧的', '新的'] });
    const { rerender } = render(
      <InteractionDock
        questions={[pending]}
        approvals={[request, second]}
        onAnswer={vi.fn()}
        onDecideApproval={vi.fn()}
      />
    );
    expect(screen.getAllByRole('article')).toHaveLength(1);
    expect(screen.getByText('1 / 3')).toBeTruthy();
    expect((screen.getByRole('button', { name: '上一项' }) as HTMLButtonElement).disabled).toBe(
      true
    );
    fireEvent.click(screen.getByRole('button', { name: '下一项' }));
    expect(screen.getByRole('article', { name: '需要确认：运行命令' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '下一项' }));
    expect(screen.getByRole('article', { name: '待回应问题' })).toBeTruthy();
    expect((screen.getByRole('button', { name: '下一项' }) as HTMLButtonElement).disabled).toBe(
      true
    );
    fireEvent.click(screen.getByRole('button', { name: '上一项' }));
    // The shown approval resolves: the entry that took its place is shown.
    rerender(
      <InteractionDock
        questions={[pending]}
        approvals={[request]}
        onAnswer={vi.fn()}
        onDecideApproval={vi.fn()}
      />
    );
    expect(screen.getByRole('article', { name: '待回应问题' })).toBeTruthy();
    expect(screen.getByText('2 / 2')).toBeTruthy();
    rerender(
      <InteractionDock
        questions={[]}
        approvals={[request]}
        onAnswer={vi.fn()}
        onDecideApproval={vi.fn()}
      />
    );
    expect(screen.getByRole('article', { name: '需要确认：编辑文档' })).toBeTruthy();
    expect(screen.queryByRole('navigation', { name: '切换待处理事项' })).toBeNull();
  });
});

it('keeps multiline Enter as a newline and locks a successful answer until projection arrives', async () => {
  const onAnswer = vi.fn().mockResolvedValue(undefined);
  render(
    <InteractionDock
      questions={[question({ question: '补充需求？' })]}
      approvals={[]}
      onAnswer={onAnswer}
      onDecideApproval={vi.fn()}
    />
  );
  expect(screen.queryByRole('button', { name: '详细回答' })).toBeNull();
  const input = screen.getByRole('textbox', { name: '回答' });
  expect(input.tagName).toBe('TEXTAREA');
  fireEvent.change(input, { target: { value: '第一行\n第二行' } });
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(onAnswer).not.toHaveBeenCalled();
  fireEvent.keyDown(input, { key: 'Enter', ctrlKey: true });
  await screen.findByText('已提交，正在继续…');
  fireEvent.click(screen.getByRole('button', { name: '回答' }));
  expect(onAnswer).toHaveBeenCalledTimes(1);
  expect(onAnswer.mock.calls[0][0][0].answer).toBe('第一行\n第二行');
});

it('keeps refusal available while options load and does not offer approval after a read failure', async () => {
  let fail!: (error: Error) => void;
  api.get.mockImplementationOnce(
    () =>
      new Promise((_, reject) => {
        fail = reject;
      })
  );
  const decide = vi.fn();
  render(
    <InteractionDock
      questions={[]}
      approvals={[request]}
      onAnswer={vi.fn()}
      onDecideApproval={decide}
    />
  );
  expect(screen.getByRole('status').textContent).toBe('正在读取授权选项…');
  expect(screen.queryByRole('button', { name: '仅本次允许' })).toBeNull();
  expect((screen.getByRole('button', { name: '拒绝' }) as HTMLButtonElement).disabled).toBe(false);
  await act(async () => fail(new Error('read failed')));
  expect(screen.getByRole('alert').textContent).toContain('授权选项暂时无法读取');
  expect(screen.queryByRole('button', { name: '仅本次允许' })).toBeNull();
  expect(decide).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '重试' }));
  fireEvent.click(await screen.findByRole('button', { name: '仅本次允许' }));
  expect(decide).toHaveBeenCalledWith(request, 'approved');
});

it('drops old task choices immediately when the request changes and ignores late offer responses', async () => {
  const offer = {
    title: '读取文件',
    scopeLabel: '当前项目',
    canAllowTask: true,
    canRemember: true,
    accountAuthorized: false,
    confirmationRequired: false,
    capability: 'read',
    executorKey: 'native'
  };
  api.get.mockResolvedValueOnce({ offer, offerDigest: 'offer-one' });
  const decide = vi.fn();
  const view = (r: ApprovalRequest) => (
    <InteractionDock questions={[]} approvals={[r]} onAnswer={vi.fn()} onDecideApproval={decide} />
  );
  const { rerender } = render(view(request));
  await screen.findByRole('button', { name: '本任务允许' });
  expect(screen.queryByRole('button', { name: '仅本次允许' })).toBeNull();
  let resolveOld!: (value: unknown) => void;
  api.get.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        resolveOld = resolve;
      })
  );
  rerender(view({ ...request, requestDigest: 'digest-two' }));
  expect(screen.queryByRole('button', { name: '本任务允许' })).toBeNull();
  expect(screen.queryByRole('button', { name: '以后都允许' })).toBeNull();
  const secondSignal = api.get.mock.lastCall![1].signal as AbortSignal;
  rerender(view({ ...request, requestDigest: 'digest-three' }));
  await screen.findByRole('button', { name: '仅本次允许' });
  expect(secondSignal.aborted).toBe(true);
  await act(async () => resolveOld({ offer, offerDigest: 'old-offer' }));
  expect(screen.queryByRole('button', { name: '本任务允许' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '仅本次允许' }));
  expect(decide).toHaveBeenCalledWith(
    expect.objectContaining({ requestDigest: 'digest-three' }),
    'approved'
  );
});

it('retains explicit one-time decisions for hosts without persistent permission support', () => {
  const decide = vi.fn();
  render(
    <InteractionDock
      allowPersistentPermission={false}
      questions={[]}
      approvals={[request]}
      onAnswer={vi.fn()}
      onDecideApproval={decide}
    />
  );
  fireEvent.click(screen.getByRole('button', { name: '仅本次允许' }));
  expect(api.get).not.toHaveBeenCalled();
  expect(decide).toHaveBeenCalledWith(request, 'approved');
});
