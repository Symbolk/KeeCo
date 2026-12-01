import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OfficePreviewProvider, useOfficePreview } from '@keeco/plugins/documents/client';
import type { CollaborationRunView } from '@keeco/shared/api';
import { CollaborationRunInvocationTrace } from './CollaborationRunInvocationTrace';

function PreviewOpenProbe() {
  const { officePreviewOpen } = useOfficePreview();
  return officePreviewOpen ? <div>preview-open</div> : null;
}

afterEach(cleanup);

function run(): CollaborationRunView {
  return {
    collaborationId: 'collaboration-1',
    runId: 'run-1',
    status: 'running',
    presentation: {
      lifecycle: 'active',
      stage: 2,
      label: '执行中',
      detail: '正在执行',
      activity: '正在执行',
      tone: 'running',
      allowedActions: ['cancel']
    },
    strategy: 'supervisor',
    goal: { id: 'goal-1', title: '整理会议纪要', outcome: '', successCriteria: [] },
    steps: [
      {
        id: 'step-1',
        role: 'delegate',
        status: 'running',
        agentName: '会议助手',
        attempt: 1,
        dependsOn: [],
        agentLoop: {
          status: 'running',
          turns: [
            {
              number: 1,
              steps: [
                { kind: 'analysis', status: 'succeeded', sequence: 1 },
                {
                  kind: 'skill',
                  status: 'succeeded',
                  sequence: 2,
                  subject: 'brainstorming',
                  operation: 'load'
                },
                {
                  kind: 'tool',
                  status: 'running',
                  sequence: 3,
                  subject: 'web.search',
                  operation: 'search'
                },
                {
                  kind: 'plugin',
                  status: 'pending',
                  sequence: 4,
                  subject: 'github',
                  operation: 'read_pull_request'
                },
                {
                  kind: 'plugin',
                  status: 'running',
                  sequence: 5,
                  subject: '联网检索',
                  title: '正在检索公开网络',
                  operation: 'search_web'
                }
              ]
            }
          ]
        }
      }
    ],
    usage: {
      tokens: 0,
      costMicros: 0,
      maxTokens: 0,
      maxCostMicros: 0,
      handoffs: 0,
      replans: 0
    },
    createdAt: '2026-08-20T06:00:00Z',
    updatedAt: '2026-08-20T06:00:02Z'
  };
}

describe('CollaborationRunInvocationTrace', () => {
  it('signals a Document revision only after a real Cordis Office receipt succeeds', () => {
    const updated = vi.fn();
    window.addEventListener('office-document-updated', updated);
    try {
      const value = run();
      value.steps = [];
      value.activities = [
        { activityId: 'office-write', kind: 'tool', status: 'running', operation: 'transact' }
      ];
      const { rerender } = render(<CollaborationRunInvocationTrace run={value} running={true} />);
      expect(updated).not.toHaveBeenCalled();

      value.activities = [
        {
          activityId: 'office-write',
          kind: 'tool',
          status: 'succeeded',
          operation: 'transact',
          details: [
            {
              label: 'Document 回执',
              items: [
                [
                  { label: '文档 ID', text: 'doc-1' },
                  { label: '版本', text: '4' }
                ]
              ]
            },
            {
              label: 'Cordis 插件作用域',
              items: [[{ label: '插件', text: 'keeco-office' }]]
            }
          ]
        }
      ];
      rerender(<CollaborationRunInvocationTrace run={{ ...value }} running={false} />);
      expect(updated).toHaveBeenCalledOnce();
      expect(updated).toHaveBeenCalledWith(
        expect.objectContaining({ detail: { documentId: 'doc-1', version: 4 } })
      );
      rerender(<CollaborationRunInvocationTrace run={{ ...value }} running={false} />);
      expect(updated).toHaveBeenCalledOnce();
    } finally {
      window.removeEventListener('office-document-updated', updated);
    }
  });

  it('shows an unapproved call as unexecuted after its step ends while retaining the receipt', () => {
    const value = run();
    value.steps[0]!.agentLoop!.turns[0]!.steps = [
      { kind: 'tool', status: 'pending', operation: 'write', subject: 'Office' }
    ];
    const { rerender } = render(<CollaborationRunInvocationTrace run={value} running={false} />);
    expect(screen.getAllByText('待执行')).toHaveLength(2);
    value.steps[0]!.status = 'failed';
    rerender(<CollaborationRunInvocationTrace run={{ ...value }} running={false} />);
    expect(screen.getAllByText('未执行')).toHaveLength(2);
    expect(screen.queryByText('待执行')).toBeNull();
    expect(value.steps[0]!.agentLoop!.turns[0]!.steps[0]!.status).toBe('pending');
  });

  it('updates the recorded status in place while keeping an opened result expanded', () => {
    const value = run();
    value.steps = [];
    value.activities = [
      {
        activityId: 'read-scope',
        kind: 'tool',
        status: 'running',
        operation: 'read_file',
        title: '读取审查范围',
        output: '已读取第一部分'
      }
    ];
    const { container, rerender } = render(<CollaborationRunInvocationTrace run={value} running />);
    const details = container.querySelector('details')!;
    details.open = true;
    fireEvent(details, new Event('toggle'));
    expect(screen.queryByText('已完成')).toBeNull();
    expect(screen.getByText('执行中')).toBeTruthy();
    const updated = {
      ...value,
      activities: [
        { ...value.activities[0]!, status: 'succeeded' as const, output: '已读取全部范围' }
      ]
    };
    rerender(<CollaborationRunInvocationTrace run={updated} running={false} />);
    expect(container.querySelector('details')).toBe(details);
    expect(details.open).toBe(true);
    expect(screen.getByText('已完成')).toBeTruthy();
    expect(screen.queryByText('执行中')).toBeNull();
    expect(screen.getByText('已读取全部范围')).toBeTruthy();
  });

  it('keeps workflow status visible without trace entry points', () => {
    const value = run();
    value.status = 'succeeded';
    value.steps[0].agentLoop!.turns[0].steps = [
      {
        activityId: 'call-a',
        kind: 'workflow',
        status: 'succeeded',
        subject: '简历建档',
        workflowExecutionId: 'exec-a',
        workflowExecutionStatus: 'waiting',
        output: { secret: 'private-resume' }
      },
      {
        activityId: 'call-b',
        kind: 'plugin',
        status: 'running',
        subject: '简历建档',
        workflowExecutionId: 'exec-b',
        workflowExecutionStatus: 'running'
      },
      { activityId: 'call-c', kind: 'workflow', status: 'pending', subject: '尚未创建的调用' }
    ];
    const { container } = render(<CollaborationRunInvocationTrace run={value} running={false} />);
    expect(container.querySelector('details')).toBeNull();
    expect(container.querySelector('pre')).toBeNull();
    expect(container.textContent).not.toContain('private-resume');
    expect(container.querySelector('[data-status="waiting"]')).toBeTruthy();

    expect(screen.queryByRole('button', { name: /轨迹/ })).toBeNull();

    expect(screen.queryByRole('button', { name: /轨迹/ })).toBeNull();
    expect(container.querySelector('[data-status="pending"]')).toBeTruthy();
    expect(screen.getByText('等待中')).toBeTruthy();
    expect(screen.getByText('待执行')).toBeTruthy();
    expect(screen.queryByText(/状态待更新|启动失败|已取消|尚未启动/u)).toBeNull();
  });

  it('shows only real invocations and keeps them after completion', () => {
    const { rerender } = render(<CollaborationRunInvocationTrace run={run()} running />);
    const trace = screen.getByRole('group', { name: '调用过程' });
    expect(within(trace).queryByText('理解需求')).toBeNull();
    expect(within(trace).queryByText('执行步骤')).toBeNull();
    expect(within(trace).queryByText('分析与整理')).toBeNull();
    expect(screen.queryByRole('button', { name: /轨迹/ })).toBeNull();
    expect(
      [...trace.querySelectorAll('.collaboration-call-verb')].map((node) => node.textContent)
    ).toEqual(['加载', '检索', '阅读', '正在检索公开网络']);
    expect(screen.queryByRole('button', { name: /轨迹/ })).toBeNull();
    expect(within(trace).getByText('brainstorming')).toBeTruthy();
    expect(within(trace).getByText('github')).toBeTruthy();
    expect(within(trace).queryByText('read_pull_request')).toBeNull();
    expect(within(trace).queryByText('search_web')).toBeNull();
    expect(screen.queryByRole('button', { name: /轨迹/ })).toBeNull();
    expect(within(trace).queryByText(/调用中|等待调用|调用失败|已取消/u)).toBeNull();
    const progress = screen.getAllByRole('progressbar');
    expect(progress.length).toBeGreaterThan(0);
    expect(progress.every((bar) => !bar.hasAttribute('aria-valuenow'))).toBe(true);

    rerender(<CollaborationRunInvocationTrace run={run()} running={false} />);
    expect(screen.queryByRole('progressbar')).toBeNull();
    expect(screen.getByRole('group', { name: '调用过程' })).toBeTruthy();
    expect(
      within(screen.getByRole('group', { name: '调用过程' })).getByText('阅读', {
        selector: '.collaboration-call-verb'
      })
    ).toBeTruthy();
  });

  it('keeps call ownership and presents returned sources without dumping structured receipts', async () => {
    const value = run();
    const activity = value.steps[0]!.agentLoop!.turns[0]!.steps[4]!;
    Object.assign(activity, {
      activityId: 'search-1',
      status: 'succeeded',
      subject: '模型原生搜索',
      title: '正在检索公开网络',
      output: { sources: [{ title: '搜索结果', url: 'https://example.com/time' }] },
      startedAt: '2026-08-20T06:00:00Z',
      completedAt: '2026-08-20T06:00:01Z'
    });
    value.steps.push({
      ...value.steps[0]!,
      id: 'other',
      agentName: '核验助手',
      agentLoop: undefined
    });
    const { rerender } = render(
      <CollaborationRunInvocationTrace run={value} stepId="step-1" running={false} />
    );
    const fileLink = screen
      .getAllByRole('link', { name: '搜索结果' })
      .find((link) => link.classList.contains('collaboration-call-file'));
    expect(fileLink?.getAttribute('href')).toBe('https://example.com/time');
    expect(screen.queryByText('search_web')).toBeNull();
    expect(screen.getByText('正在检索公开网络')).toBeTruthy();
    expect(screen.queryByText('模型原生搜索')).toBeNull();
    fireEvent.click(fileLink!.closest('summary')!);
    const sources = await screen.findAllByRole('link', { name: '搜索结果' });
    expect(sources[0]?.getAttribute('href')).toBe('https://example.com/time');
    expect(screen.getAllByText('1.0s').length).toBeGreaterThan(0);
    for (const duration of screen.getAllByText('1.0s')) {
      expect(duration.closest('.collaboration-event-summary')).toBeNull();
      expect(
        duration.closest('.collaboration-call-meta')?.querySelector('.collaboration-event-status')
      ).toBeTruthy();
    }
    expect(screen.queryByLabelText('检索 搜索结果 返回内容')).toBeNull();
    expect(screen.queryByText(/"url"/)).toBeNull();
    expect(screen.queryByText('来源')).toBeNull();
    expect(screen.queryByText('类型')).toBeNull();
    expect(screen.queryByText('执行者')).toBeNull();
    expect(screen.queryByText('第 1 轮')).toBeNull();
    rerender(<CollaborationRunInvocationTrace run={value} stepId="other" running={false} />);
    expect(screen.queryByRole('group', { name: '调用过程' })).toBeNull();
  });

  it.each(['succeeded', 'failed', 'cancelled'] as const)(
    'shows a running call as the tool in progress, then keeps the observed return after %s',
    async (status) => {
      const value = run();
      value.steps[0]!.agentLoop!.turns[0]!.steps = [
        {
          activityId: 'stable-call',
          kind: 'tool',
          operation: 'read_file',
          title: '读取文件',
          status: 'running'
        }
      ];
      const { container, rerender } = render(
        <CollaborationRunInvocationTrace run={value} running />
      );
      const sequence = container.querySelector('.collaboration-call-sequence')!;
      expect(sequence).toBeTruthy();
      expect(screen.getByText('读取文件', { selector: '.collaboration-call-verb' })).toBeTruthy();
      expect(screen.queryByText('read_file')).toBeNull();
      expect(sequence.querySelector('li.is-running')).toBeTruthy();
      expect(screen.queryByText(/调用中|等待调用|调用失败|已取消/u)).toBeNull();
      expect(sequence.querySelector('details')).toBeNull();
      expect(screen.queryByText('来源')).toBeNull();
      expect(screen.queryByText('执行者')).toBeNull();
      const settled = structuredClone(value);
      Object.assign(settled.steps[0]!.agentLoop!.turns[0]!.steps[0]!, {
        status,
        output: '<script>not executable</script>'
      });
      rerender(<CollaborationRunInvocationTrace run={settled} running />);
      const row = screen.getByText('读取文件').closest('li')!;
      const details = row.querySelector('details');
      expect(container.querySelector(`li.is-${status}`)).toBeTruthy();
      expect(details?.open).toBe(false);
      fireEvent.click(row.querySelector('summary')!);
      expect(details?.open).toBe(true);
      const output = await screen.findByLabelText('读取文件 返回内容');
      expect(output.textContent).toBe('<script>not executable</script>');
      expect(output.querySelector('script')).toBeNull();
      expect(output.closest('details')).toBeTruthy();
    }
  );

  it('shows plugin operations as flat rows without dumping structured machine receipts', () => {
    const value = run();
    value.steps[0]!.agentLoop!.turns[0]!.steps = [
      { kind: 'tool', status: 'succeeded', operation: 'read', activityId: 'read-1' },
      {
        kind: 'plugin',
        status: 'failed',
        subject: 'Search Plugin',
        operation: 'search',
        activityId: 'search-1',
        output: { error: '连接超时' }
      }
    ];
    render(<CollaborationRunInvocationTrace run={value} running={false} />);
    expect(screen.getByText('阅读', { selector: '.collaboration-call-verb' })).toBeTruthy();
    expect(screen.getByText('检索', { selector: '.collaboration-call-verb' })).toBeTruthy();
    expect(document.querySelector('li.is-failed')).toBeTruthy();
    expect(screen.queryByText('当前记录未提供可展示的返回内容。')).toBeNull();
    expect(screen.queryByLabelText('search 返回内容')).toBeNull();
    expect(screen.queryByText('连接超时')).toBeNull();
    expect(screen.queryByText(/调用中|等待调用|调用失败|已取消/u)).toBeNull();
  });

  it('shows real host tools without host control bookkeeping', () => {
    const value = run();
    value.steps = [];
    value.activities = [
      {
        activityId: 'create-1',
        kind: 'tool',
        status: 'succeeded',
        subject: 'KeeCo-Office',
        operation: 'office_create',
        output: { documentId: 'doc-1' }
      },
      {
        activityId: 'review-1',
        kind: 'tool',
        status: 'running',
        subject: '主持人',
        operation: 'host_review',
        title: '检查交付结果'
      }
    ];
    render(<CollaborationRunInvocationTrace run={value} running />);
    const trace = screen.getByRole('group', { name: '调用过程' });
    expect(within(trace).getByText('创建', { selector: '.collaboration-call-verb' })).toBeTruthy();
    expect(within(trace).queryByText('office_create')).toBeNull();
    expect(within(trace).queryByText('host_review')).toBeNull();
    expect(within(trace).queryByText('检查交付结果')).toBeNull();
    expect(within(trace).queryByText('主持人')).toBeNull();
    expect(within(trace).queryByText('来源')).toBeNull();
    expect(within(trace).queryByText('操作')).toBeNull();
    expect(within(trace).queryByText('类型')).toBeNull();
    expect(within(trace).queryByText('执行者')).toBeNull();
    expect(within(trace).queryByText('第 0 轮')).toBeNull();
    expect(within(trace).queryByText('已返回')).toBeNull();
    expect(within(trace).queryByText('已结束')).toBeNull();
  });

  it('turns a recorded Office title into a document link', () => {
    const value = run();
    value.steps = [];
    value.activities = [
      {
        activityId: 'inspect-1',
        kind: 'tool',
        status: 'succeeded',
        subject: 'KeeCo-Office',
        operation: 'office_inspect',
        output: { documentId: 'doc-1', format: 'pptx', result: { title: '季度报告' } }
      }
    ];
    render(
      <OfficePreviewProvider>
        <PreviewOpenProbe />
        <CollaborationRunInvocationTrace run={value} running={false} />
      </OfficePreviewProvider>
    );
    expect(screen.getByText('阅读', { selector: '.collaboration-call-verb' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '季度报告' }));
    expect(screen.getByText('preview-open')).toBeTruthy();
    expect(screen.queryByText('office_inspect')).toBeNull();
    expect(screen.queryByText(/\.pptx/u)).toBeNull();
  });

  it('heads a run of plugin calls with the plugin name instead of repeating it per row', () => {
    const value = run();
    value.steps = [];
    value.activities = [
      {
        activityId: 'inspect-1',
        kind: 'tool',
        status: 'succeeded',
        subject: 'KeeCo-Office',
        operation: 'office_inspect',
        startedAt: '2026-08-20T06:00:01Z',
        output: { documentId: 'doc-1', format: 'pptx' }
      },
      {
        activityId: 'propose-1',
        kind: 'tool',
        status: 'failed',
        subject: 'KeeCo-Office',
        operation: 'office_propose',
        startedAt: '2026-08-20T06:00:02Z',
        output: { error: 'target_missing', guidance: 'Use observed IDs.' }
      },
      {
        activityId: 'search-1',
        kind: 'tool',
        status: 'succeeded',
        subject: '模型原生搜索',
        operation: 'search_web',
        startedAt: '2026-08-20T06:00:03Z',
        output: { sources: [{ title: '公开资料', url: 'https://example.com/a' }] }
      }
    ];
    const { container } = render(<CollaborationRunInvocationTrace run={value} running={false} />);
    const sequence = container.querySelector('.collaboration-call-sequence')!;
    expect(
      [...sequence.children].map((node) =>
        node.classList.contains('collaboration-plugin-span') ? 'plugin' : 'call'
      )
    ).toEqual(['plugin', 'call']);
    const span = sequence.querySelector('.collaboration-plugin-span')!;
    expect(span.querySelector('.collaboration-event-kind')?.textContent).toBe('插件调用');
    expect(span.querySelector('.collaboration-plugin-name')?.textContent).toBe('KeeCo-Office');
    expect(span.querySelector('.collaboration-event-summary')?.textContent).toBe(
      '阅读 · 提案 · 2 次调用'
    );
    expect(screen.getAllByText('KeeCo-Office')).toHaveLength(1);
    expect(
      [...span.querySelectorAll('.collaboration-plugin-calls .collaboration-event-copy')].map(
        (node) => node.textContent?.replace('工具调用', '')
      )
    ).toEqual(['阅读', '提案目标不存在']);
    expect(
      [...span.querySelectorAll('.collaboration-plugin-calls .collaboration-event-status')].map(
        (node) => node.textContent
      )
    ).toEqual(['已完成', '执行异常']);
    expect(screen.queryByText(/Use observed IDs/u)).toBeNull();
    expect(screen.queryByText(/演示文稿/u)).toBeNull();
    expect(span.querySelectorAll('li.is-failed')).toHaveLength(1);
    expect(screen.getByText('检索', { selector: '.collaboration-call-verb' })).toBeTruthy();
  });

  it('lists each Office operation in occurrence order without inventing model prose', () => {
    const value = run();
    value.steps = [];
    value.activities = [
      {
        activityId: 'inspect-failed-1',
        kind: 'tool',
        status: 'failed',
        subject: 'KeeCo-Office',
        operation: 'office_inspect',
        startedAt: '2026-08-20T06:00:01Z',
        output: { error: 'conflict' }
      },
      {
        activityId: 'inspect-succeeded',
        kind: 'tool',
        status: 'succeeded',
        subject: 'KeeCo-Office',
        operation: 'office_inspect',
        startedAt: '2026-08-20T06:00:02Z',
        output: { documentId: 'doc-1' }
      },
      {
        activityId: 'propose-failed',
        kind: 'tool',
        status: 'failed',
        subject: 'KeeCo-Office',
        operation: 'office_propose',
        startedAt: '2026-08-20T06:00:03Z',
        output: { error: 'retryable' }
      },
      {
        activityId: 'propose-succeeded',
        kind: 'tool',
        status: 'succeeded',
        subject: 'KeeCo-Office',
        operation: 'office_propose',
        startedAt: '2026-08-20T06:00:04Z',
        output: { proposalId: 'proposal-1' }
      }
    ];
    render(<CollaborationRunInvocationTrace run={value} running={false} />);
    expect(screen.queryByText('提出修改')).toBeNull();
    expect(screen.queryByText('AI 修改提案已生成')).toBeNull();
    expect(screen.queryByText('含异常记录')).toBeNull();
    expect(screen.queryByText(/版本刷新|服务重试/)).toBeNull();
    expect(screen.queryByText('调用失败')).toBeNull();
    expect(document.querySelectorAll('li.is-failed')).toHaveLength(2);
    expect(screen.getAllByText('阅读', { selector: '.collaboration-call-verb' })).toHaveLength(2);
    expect(screen.getAllByText('提案', { selector: '.collaboration-call-verb' })).toHaveLength(2);
    expect(screen.queryByText('office_inspect')).toBeNull();
    expect(screen.queryByText('office_propose')).toBeNull();
    expect(screen.queryByText('proposal-1')).toBeNull();
  });

  it('keeps failed and succeeded compose calls as separate rows', () => {
    const value = run();
    value.steps = [];
    value.activities = [
      {
        activityId: 'compose-invalid',
        kind: 'tool',
        status: 'failed',
        subject: 'KeeCo-Office',
        operation: 'office_compose',
        output: { error: 'invalid_arguments' }
      },
      {
        activityId: 'compose-succeeded',
        kind: 'tool',
        status: 'succeeded',
        subject: 'KeeCo-Office',
        operation: 'office_compose',
        output: { documentId: 'doc-1', version: 2 }
      }
    ];
    render(<CollaborationRunInvocationTrace run={value} running={false} />);
    expect(screen.queryByText('编写内容')).toBeNull();
    expect(screen.queryByText('PPT 内容已生成')).toBeNull();
    expect(screen.queryByText(/参数校正/)).toBeNull();
    expect(screen.queryByText('调用失败')).toBeNull();
    expect(document.querySelectorAll('li.is-failed')).toHaveLength(1);
    expect(screen.getAllByText('编写', { selector: '.collaboration-call-verb' })).toHaveLength(2);
    expect(screen.queryByText('office_compose')).toBeNull();
    expect(screen.queryByText('documentId')).toBeNull();
  });

  it('keeps a stale sealed Office selection as an auditable failed invocation', () => {
    const value = run();
    value.steps = [];
    value.activities = [
      {
        activityId: 'inspect-stale',
        kind: 'tool',
        status: 'failed',
        subject: 'KeeCo-Office',
        operation: 'office_inspect',
        startedAt: '2026-08-20T06:00:01Z',
        output: { error: 'version_conflict' }
      }
    ];
    render(<CollaborationRunInvocationTrace run={value} running={false} />);
    expect(screen.queryByText('调用失败')).toBeNull();
    expect(document.querySelector('li.is-failed')).toBeTruthy();
    expect(screen.getByText('阅读', { selector: '.collaboration-call-verb' })).toBeTruthy();
    expect(screen.queryByText('office_inspect')).toBeNull();
    expect(screen.queryByText('文档已更新，请重新关联批注')).toBeNull();
    expect(screen.queryByText('已停止重试；文档未修改，批注仍保留')).toBeNull();
  });

  it('omits the frontend succeeded label and lists host calls in occurrence order', () => {
    const value = run();
    value.steps = [];
    value.activities = [
      {
        activityId: 'inspect-1',
        kind: 'tool',
        status: 'succeeded',
        subject: 'KeeCo-Office',
        operation: 'office_inspect',
        startedAt: '2026-08-20T06:00:06Z',
        output: { documentId: 'doc-1' }
      },
      {
        activityId: 'failed-1',
        kind: 'tool',
        status: 'failed',
        subject: 'KeeCo-Office',
        operation: 'office_transact',
        startedAt: '2026-08-20T06:00:04Z',
        output: { error: 'conflict' }
      },
      {
        activityId: 'create-1',
        kind: 'tool',
        status: 'succeeded',
        subject: 'KeeCo-Office',
        operation: 'office_create',
        startedAt: '2026-08-20T06:00:01Z',
        output: { documentId: 'doc-1' }
      }
    ];
    const { container } = render(<CollaborationRunInvocationTrace run={value} running={false} />);
    expect(screen.queryByText('已返回')).toBeNull();
    expect(screen.queryByText('已结束')).toBeNull();
    expect(screen.queryByText('调用失败')).toBeNull();
    expect(document.querySelector('li.is-failed')).toBeTruthy();
    expect(
      [...container.querySelectorAll('.collaboration-call-verb')].map((node) => node.textContent)
    ).toEqual(['创建', '写入', '阅读']);
    expect(container.querySelector('.collaboration-call-status')).toBeNull();
  });

  it('does not render lifecycle, steps, or analysis when no invocation exists', () => {
    const withoutInvocations = run();
    withoutInvocations.steps[0]!.agentLoop!.turns[0]!.steps = [
      { kind: 'analysis', status: 'running', sequence: 1 }
    ];
    render(<CollaborationRunInvocationTrace run={withoutInvocations} running />);
    expect(screen.queryByRole('group', { name: /过程/ })).toBeNull();
  });
});

it('keeps internal identifiers out of plugin conversation rows', () => {
  const value = run();
  value.steps = [];
  value.activities = [
    {
      activityId: 'custom-search',
      kind: 'tool',
      status: 'succeeded',
      subject: '搜索插件',
      operation: 'custom_lookup'
    }
  ];
  const { container } = render(<CollaborationRunInvocationTrace run={value} running={false} />);
  expect(container.querySelector('.is-expandable')).toBeNull();
  expect(screen.queryByText('custom_lookup')).toBeNull();
  expect(screen.queryByText('调用方法')).toBeNull();
});

it('shows admitted plugin copy, actual work counters and expandable process facts', () => {
  const value = run();
  value.steps = [];
  value.activities = [
    {
      activityId: 'search-progress',
      kind: 'plugin',
      status: 'running',
      subject: '博查联网搜索',
      operation: 'invoke',
      process: {
        attribution: { name: '博查联网搜索', vendor: 'TongminLAIC', version: '1.0' },
        method: 'invoke',
        status: 'invoking',
        copyKey: {
          contractId: 'harness.tool.v1',
          contractVersion: 'v1',
          method: 'invoke',
          status: 'invoking'
        },
        copy: { 'zh-CN': '搜索网页', 'en-US': 'Searching the web' },
        progress: { completed: 2, total: 3 }
      }
    }
  ];
  const activity = value.activities![0]!;
  const { container } = render(
    <CollaborationRunInvocationTrace
      run={value}
      running
      items={[
        {
          id: activity.activityId!,
          kind: 'plugin',
          title: activity.subject!,
          detail: '',
          status: 'running',
          stepId: '',
          agentName: 'KeeCo',
          turn: 1,
          activity
        }
      ]}
    />
  );
  expect(container.querySelector('.collaboration-plugin-head')?.textContent).toContain(
    'Searching the web'
  );
  expect(screen.getAllByRole('progressbar')).toHaveLength(1);
  expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('2');
  expect(screen.getByRole('progressbar').getAttribute('aria-valuemax')).toBe('3');
  expect(screen.getByText('2 / 3')).toBeTruthy();
  expect(screen.queryByText('调用方法')).toBeNull();
  expect(screen.queryByText('插件版本')).toBeNull();
  expect(screen.queryByText('1.0')).toBeNull();
});

it('shows plugin-declared inputs and result samples for unrelated plugin types without mixing calls', () => {
  const value = run();
  value.steps = [];
  value.activities = [
    {
      activityId: 'a',
      kind: 'tool',
      status: 'succeeded',
      subject: '资料检索',
      operation: 'custom',
      title: '查找相关资料',
      details: [
        { label: '查询内容', items: [[{ label: '关键词', text: 'Agent Memory' }]] },
        {
          label: '结果样例',
          items: [
            [
              { label: '标题', text: '研究 A' },
              { label: '来源', text: '论文页面', url: 'https://example.com/a' },
              { label: '摘要', text: 'a'.repeat(64) }
            ]
          ]
        }
      ]
    },
    {
      activityId: 'b',
      kind: 'tool',
      status: 'running',
      subject: '文档助手',
      operation: 'different',
      title: '整理内容',
      details: [{ label: '本次操作', items: [[{ label: '文档名称', text: '项目周报' }]] }]
    }
  ];
  const { container } = render(<CollaborationRunInvocationTrace run={value} running />);
  const search = container.querySelector('[data-activity-id="a"]')!;
  const document = container.querySelector('[data-activity-id="b"]')!;
  expect(search.textContent).toContain('关键词：Agent Memory');
  expect(search.textContent).not.toContain('项目周报');
  expect(document.textContent).toContain('文档名称：项目周报');
  expect(document.textContent).not.toContain('研究 A');
  fireEvent.click(search.querySelector('summary')!);
  expect(search.querySelector('.collaboration-call-details a')?.getAttribute('href')).toBe(
    'https://example.com/a'
  );
  expect(search.querySelector('.collaboration-call-details')?.textContent).toContain('研究 A');
  expect(search.querySelector('.collaboration-call-details .is-long dd')?.textContent).toBe(
    'a'.repeat(64)
  );
});
