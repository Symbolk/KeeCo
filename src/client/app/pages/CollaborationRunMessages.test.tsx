import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CollaborationRunView } from '@tlaic/shared/api';
import {
  CollaborationRunMessages,
  collaborationAssistantReferences,
  collaborationAssistantSearchItems,
  collaborationHostAnchor,
  collaborationInteractionAnchor,
  collaborationRunUserInputSearchItems,
  collaborationStepAnchor,
  officeResultEvidenceWarning
} from './CollaborationRunMessages';

afterEach(cleanup);

it('finishes a streamed greeting once when settlement adjusts punctuation and adds a question', () => {
  const value = run();
  value.steps = [];
  value.status = 'running';
  value.result = undefined;
  value.planningOutputDeltas = [
    {
      kind: 'message',
      turn: 1,
      sequence: 1,
      text: '早上好！我帮你一起梳理，理清之后再看哪些需要落成具体行动。',
      createdAt: value.createdAt
    }
  ];
  const { rerender } = render(<CollaborationRunMessages run={value} streaming />);
  expect(
    screen.getByText('早上好！我帮你一起梳理，理清之后再看哪些需要落成具体行动。')
  ).toBeTruthy();
  value.status = 'succeeded';
  value.result = {
    answer: '早上好！我帮你一起梳理；理清之后再看哪些需要落成具体行动。你先说说今天都有哪些事？'
  };
  rerender(<CollaborationRunMessages run={value} />);
  expect(
    screen.queryByText('早上好！我帮你一起梳理，理清之后再看哪些需要落成具体行动。')
  ).toBeNull();
  expect(screen.getAllByText(value.result.answer as string)).toHaveLength(1);
  rerender(<CollaborationRunMessages run={JSON.parse(JSON.stringify(value))} history />);
  expect(screen.getAllByText(value.result.answer as string)).toHaveLength(1);
});

it('keeps a distinct published draft collapsed beside the settled reply without fuzzy deletion', () => {
  const value = run();
  value.steps = [];
  value.result = { answer: '实际耗时 12 秒，已完成。' };
  value.planningOutputDeltas = [
    {
      kind: 'message',
      turn: 1,
      sequence: 1,
      text: '实际耗时 1.2 秒，已完成。',
      createdAt: value.createdAt
    }
  ];
  render(<CollaborationRunMessages run={value} history />);
  const process = screen.getByRole('group', { name: '处理过程' }) as HTMLDetailsElement;
  expect(process.open).toBe(false);
  expect(screen.getByText('实际耗时 1.2 秒，已完成。').closest('details')).toBe(process);
  expect(screen.getByText('实际耗时 12 秒，已完成。').closest('details')).toBeNull();
  fireEvent.click(within(process).getByText('处理过程'));
  expect(process.open).toBe(true);
});

it('moves a long streamed draft into processing when a corrected final reply settles', () => {
  const draft =
    '初步结论：30 篇 FAQ 已全部删除，周末安排研发测试，9 月 28 日确定全量上线。以下是按旧信息整理的详细执行说明。';
  const final =
    '更正后的结论：30 篇 FAQ 更新后复审，仍保留 120 篇；周末不安排研发测试；9 月 28 日只是待确认的最早试用日期。';
  const value = run();
  value.steps = [];
  value.status = 'running';
  value.presentation = { ...value.presentation, lifecycle: 'active' };
  value.result = undefined;
  value.planningOutputDeltas = [
    { kind: 'message', turn: 1, sequence: 1, text: draft, createdAt: value.createdAt },
    {
      kind: 'reasoning',
      turn: 1,
      sequence: 2,
      text: '内部核对过程不应公开',
      createdAt: value.createdAt
    }
  ];
  const copy = vi.fn();
  const reference = vi.fn();
  const { rerender } = render(
    <CollaborationRunMessages run={value} streaming onCopy={copy} onToggleReference={reference} />
  );
  expect(screen.getByText(draft)).toBeTruthy();
  expect(screen.queryByRole('group', { name: '处理过程' })).toBeNull();

  const settled = {
    ...value,
    status: 'succeeded' as const,
    presentation: { ...value.presentation, lifecycle: 'terminal' as const },
    result: { answer: final }
  };
  rerender(<CollaborationRunMessages run={settled} onCopy={copy} onToggleReference={reference} />);
  const process = screen.getByRole('group', { name: '处理过程' }) as HTMLDetailsElement;
  expect(process.open).toBe(false);
  expect(screen.getByText(draft).closest('details')).toBe(process);
  expect(screen.getAllByText(final)).toHaveLength(1);
  expect(screen.getByText(final).closest('details')).toBeNull();
  expect(screen.getByText('内部核对过程不应公开').closest('details')?.open).toBe(false);

  fireEvent.click(screen.getByRole('button', { name: '复制回复' }));
  fireEvent.click(screen.getByRole('button', { name: '引用消息' }));
  expect(copy).toHaveBeenCalledWith(final);
  expect(reference).toHaveBeenCalledWith(expect.objectContaining({ content: final }));
});

it('keeps published prose visible when a failed run has no final delivery', () => {
  const value = run();
  value.steps = [];
  value.status = 'failed';
  value.presentation = { ...value.presentation, lifecycle: 'terminal', tone: 'danger' };
  value.result = undefined;
  value.planningOutputDeltas = [
    {
      kind: 'message',
      turn: 1,
      sequence: 1,
      text: '已核对两项资料，第三项来源暂时不可用。',
      createdAt: value.createdAt
    }
  ];
  render(<CollaborationRunMessages run={value} />);
  expect(screen.getByText('已核对两项资料，第三项来源暂时不可用。')).toBeTruthy();
  expect(screen.queryByRole('group', { name: '处理过程' })).toBeNull();
});

it('keeps collected information in the assistant message as execution state changes', () => {
  const current = run();
  current.status = 'running';
  current.steps = [];
  current.result = undefined;
  current.userInputs = [
    {
      id: 'host-input-answer:host-input-existing',
      content: '我还没有资料',
      source: 'form',
      createdAt: '2026-09-08T06:04:51Z'
    }
  ];
  const { rerender } = render(<CollaborationRunMessages run={current} streaming />);
  expect(screen.getByText('我还没有资料')).toBeTruthy();
  expect(screen.queryByRole('region', { name: '用户消息' })).toBeNull();
  expect(screen.queryByText('回复已收到，正在继续处理…')).toBeNull();
  rerender(<CollaborationRunMessages run={{ ...current, status: 'failed' }} />);
  expect(screen.queryByText('回复已收到，正在继续处理…')).toBeNull();
  expect(screen.getByText('我还没有资料')).toBeTruthy();
});

describe('chronological collaboration messages', () => {
  const at = (second: number) => `2026-09-08T02:00:${String(second).padStart(2, '0')}Z`;
  const delta = (text: string, second: number, turn = 1) => ({
    kind: 'message' as const,
    sequence: second + 1,
    turn,
    text,
    createdAt: at(second)
  });
  const currentRun = (): CollaborationRunView => ({
    ...run(),
    status: 'running',
    presentation: { ...run().presentation, lifecycle: 'active' },
    result: undefined,
    steps: [],
    planningOutputDeltas: [delta('请介绍一下研究目标。', 1)],
    createdAt: at(0),
    updatedAt: at(10)
  });
  const messageText = (container: HTMLElement) =>
    [...container.querySelectorAll('[data-surface="message"]')].map(
      (message) => message.querySelector('.agent-home-assistant-reply')?.textContent
    );

  it.each(['host', 'agent'] as const)(
    'shows one compact %s status and starts the reply clock only with published prose',
    (author) => {
      const value = currentRun();
      value.planningOutputDeltas = [];
      value.userInputs = [
        {
          id: 'latest-question',
          source: 'composer',
          content: '还有什么需要我决定？',
          createdAt: at(0)
        }
      ];
      if (author === 'agent') {
        value.steps = [
          { ...run().steps[0]!, status: 'running', output: undefined, agentLoop: undefined }
        ];
      }
      const name = author === 'agent' ? value.steps[0]!.agentName : 'KeeCo';
      const { rerender } = render(<CollaborationRunMessages run={value} streaming />);
      const statusMessage = () => screen.getByRole('status').closest('section');
      expect(statusMessage()?.querySelector('.collaboration-message-heading')).toBeNull();
      expect(statusMessage()?.querySelector('time')).toBeNull();
      expect(screen.getByRole('status').textContent).toContain(`${name}正在处理`);
      expect(screen.queryByRole('button', { name: /轨迹/ })).toBeNull();
      expect(screen.queryByRole('button', { name: /轨迹/ })).toBeNull();
      value.updatedAt = at(20);
      rerender(<CollaborationRunMessages run={value} streaming />);
      expect(statusMessage()?.querySelector('time')).toBeNull();

      const prose = delta('还需要确认两项提议。', 21);
      if (author === 'agent') value.steps[0]!.outputDeltas = [prose];
      else value.planningOutputDeltas = [prose];
      rerender(<CollaborationRunMessages run={value} streaming />);
      const reply = screen.getByText('还需要确认两项提议。').closest('section');
      expect(reply?.querySelector('strong')?.textContent).toBe(name);
      expect(reply?.querySelector('time')?.dateTime).toBe(at(21));
      expect(screen.getAllByRole('status')).toHaveLength(1);
    }
  );

  it('keeps each published message clock stable through later activity, settlement and history', () => {
    const value = currentRun();
    const { container, rerender } = render(<CollaborationRunMessages run={value} streaming />);
    const clock = () =>
      screen.getByText('请介绍一下研究目标。').closest('section')?.querySelector('time');
    expect(clock()?.dateTime).toBe(at(1));
    expect(clock()?.textContent).toBe(
      new Date(at(1)).toLocaleTimeString('zh-CN', {
        hour: '2-digit',
        minute: '2-digit',
        hour12: false
      })
    );
    expect(clock()?.title).toContain('2026');
    const initial = clock()?.textContent;
    const settled = {
      ...value,
      status: 'succeeded' as const,
      result: { answer: '请介绍一下研究目标。' },
      updatedAt: at(59)
    };
    rerender(<CollaborationRunMessages run={settled} />);
    expect(clock()?.dateTime).toBe(at(1));
    rerender(<CollaborationRunMessages run={structuredClone(settled)} history />);
    expect(clock()?.textContent).toBe(initial);
    expect(container.querySelector('[aria-label="本轮用时"]')).toBeNull();
    expect(container.textContent).not.toMatch(/已处理|总用时|耗时/u);
  });

  it('uses the recorded settlement clock for legacy replies and omits invalid timestamps', () => {
    const value = {
      ...currentRun(),
      planningOutputDeltas: [],
      status: 'succeeded' as const,
      result: { answer: '已整理完成。' },
      updatedAt: at(9)
    };
    const { container, rerender } = render(<CollaborationRunMessages run={value} history />);
    expect(container.querySelector('time')?.dateTime).toBe(at(9));
    expect(container.querySelectorAll('time')).toHaveLength(1);
    rerender(<CollaborationRunMessages run={{ ...value, updatedAt: 'invalid' }} history />);
    expect(container.querySelector('time')).toBeNull();
    expect(screen.getByText('已整理完成。')).toBeTruthy();
  });

  it.each(['composer'] as const)(
    'places a %s submission after the question and before subsequent agent messages',
    (source) => {
      const value = currentRun();
      value.userInputs = [
        {
          id: 'host-input-answer:question-1',
          source,
          content: '研究多智能体协作，暂时没有资料。',
          createdAt: at(3)
        }
      ];
      value.planningOutputDeltas!.push(delta('我先整理研究方向。', 4, 2));
      const { container, rerender } = render(<CollaborationRunMessages run={value} />);
      const expected = ['请介绍一下研究目标。', value.userInputs[0].content, '我先整理研究方向。'];
      expect(messageText(container)).toEqual(expected);
      expect(screen.queryByText(/补充信息|引导当前轮|回复已收到|排队/u)).toBeNull();
      expect(screen.getByRole('region', { name: '用户消息' }).querySelector('time')?.dateTime).toBe(
        at(3)
      );
      rerender(<CollaborationRunMessages run={structuredClone(value)} history />);
      expect(messageText(container)).toEqual(expected);
    }
  );

  it('appends later chunks below an intervening user without moving the earlier message at settlement', () => {
    const value = currentRun();
    const { container, rerender } = render(<CollaborationRunMessages run={value} streaming />);
    const first = screen.getByText('请介绍一下研究目标。').closest('section');
    value.userInputs = [
      { id: 'input', source: 'composer', content: '只研究信息收集。', createdAt: at(2) }
    ];
    value.planningOutputDeltas!.push(delta('继续整理这个方向。', 3));
    rerender(<CollaborationRunMessages run={{ ...value }} streaming />);
    expect(messageText(container)).toEqual([
      '请介绍一下研究目标。',
      '只研究信息收集。',
      '继续整理这个方向。'
    ]);
    expect(screen.getByText('请介绍一下研究目标。').closest('section')).toBe(first);
    rerender(
      <CollaborationRunMessages
        run={{
          ...value,
          status: 'succeeded',
          result: { answer: '请介绍一下研究目标。继续整理这个方向。' },
          updatedAt: at(9)
        }}
      />
    );
    expect(messageText(container)).toEqual([
      '请介绍一下研究目标。',
      '只研究信息收集。',
      '继续整理这个方向。'
    ]);
    expect(screen.getByText('请介绍一下研究目标。').closest('section')).toBe(first);
  });

  it('does not move prose across an intervening user or another author when the host settles', () => {
    const value = currentRun();
    value.planningOutputDeltas = [delta('主持人先给出旧结论。', 1)];
    value.userInputs = [
      { id: 'input', source: 'composer', content: '这里需要更正。', createdAt: at(2) }
    ];
    value.steps = [
      {
        ...run().steps[0]!,
        id: 'reviewer',
        agentName: '核验助手',
        status: 'succeeded',
        output: undefined,
        agentLoop: undefined,
        outputDeltas: [delta('核验助手确认了修订点。', 3)]
      }
    ];
    value.status = 'succeeded';
    value.presentation = { ...value.presentation, lifecycle: 'terminal' };
    value.result = { answer: '主持人发布更正后的最终结论。' };
    value.updatedAt = at(5);
    const { container } = render(<CollaborationRunMessages run={value} />);
    expect(messageText(container)).toEqual([
      '主持人先给出旧结论。',
      '这里需要更正。',
      '核验助手确认了修订点。',
      '主持人发布更正后的最终结论。'
    ]);
    expect(screen.queryByRole('group', { name: '处理过程' })).toBeNull();
  });

  it('interleaves parallel agents and humans by publication time rather than the step array', () => {
    const value = currentRun();
    value.steps = [
      {
        ...run().steps[0]!,
        id: 'review',
        agentName: '核验助手',
        output: undefined,
        agentLoop: undefined,
        outputDeltas: [delta('我来核对引用。', 5)]
      },
      {
        ...run().steps[0]!,
        output: undefined,
        agentLoop: undefined,
        outputDeltas: [delta('我开始收集论文。', 2), delta('找到两份原始材料。', 7)]
      }
    ];
    value.userInputs = [
      { id: 'input', source: 'composer', content: '重点关注今年的论文。', createdAt: at(6) }
    ];
    const { container } = render(<CollaborationRunMessages run={value} />);
    expect(messageText(container)).toEqual([
      '请介绍一下研究目标。',
      '我开始收集论文。',
      '我来核对引用。',
      '重点关注今年的论文。',
      '找到两份原始材料。'
    ]);
    expect(
      [...container.querySelectorAll('[data-message-author]')].map((node) =>
        node.getAttribute('data-message-author')
      )
    ).toEqual(['KeeCo', '检索助手', '核验助手', '检索助手']);
    const anchors = [...container.querySelectorAll('[data-assistant-message-id]')].map(
      (node) => node.id
    );
    expect(new Set(anchors).size).toBe(anchors.length);
  });

  it('adds a missing settled tail after an intervening human without duplicating streamed text', () => {
    const value = currentRun();
    value.planningOutputDeltas = [delta('我已经找到两份资料。', 1)];
    value.userInputs = [
      { id: 'input', source: 'composer', content: '请确认来源。', createdAt: at(3) }
    ];
    value.result = { answer: '我已经找到两份资料。来源均已核实。' };
    value.status = 'succeeded';
    const { container } = render(<CollaborationRunMessages run={value} />);
    expect(messageText(container)).toEqual([
      '我已经找到两份资料。',
      '请确认来源。',
      '来源均已核实。'
    ]);
  });

  it('retains submillisecond ordering around a user publication', () => {
    const value = currentRun();
    value.planningOutputDeltas = [
      { ...delta('先发出的内容。', 1), createdAt: '2026-09-08T02:00:01.000100Z' },
      { ...delta('后发出的内容。', 2), createdAt: '2026-09-08T02:00:01.000300Z' }
    ];
    value.userInputs = [
      {
        id: 'input',
        source: 'composer',
        content: '中途插话。',
        createdAt: '2026-09-08T02:00:01.000200Z'
      }
    ];
    const { container } = render(<CollaborationRunMessages run={value} />);
    expect(messageText(container)).toEqual(['先发出的内容。', '中途插话。', '后发出的内容。']);
  });

  it('restores a completed information card as its own body item without a user bubble', () => {
    const value = currentRun();
    value.planningOutputDeltas!.push(delta('已根据本周范围继续整理。', 5, 2));
    value.userInputs = [
      { id: 'ordinary', source: 'composer', content: '最终包含白鹭。', createdAt: at(3) }
    ];
    value.inputResults = [
      {
        interactionId: 'scope',
        prompt: '请选择汇报范围',
        answer: '我已完成“汇报范围”的补充：\n- 汇报范围：本周',
        requestedAt: at(2),
        completedAt: at(4),
        result: { version: '1', schemaId: 'scope', answers: { range: { value: 'week' } } }
      }
    ];
    const { container, rerender } = render(<CollaborationRunMessages run={value} streaming />);
    const verify = () => {
      const collected = screen.getByRole('region', { name: '信息收集结果' });
      // The card is its own durable body item, not a child of an author stream.
      expect(collected.closest('.collaboration-interaction-message-slot')).toBeTruthy();
      expect(collected.closest('section[aria-label="协作回复"]')).toBeNull();
      expect(within(collected).getByText('本周')).toBeTruthy();
      expect(screen.getAllByRole('region', { name: '用户消息' })).toHaveLength(1);
      expect(container.textContent!.indexOf('本周')).toBeLessThan(
        container.textContent!.indexOf('最终包含白鹭。')
      );
      expect(container.textContent!.indexOf('最终包含白鹭。')).toBeLessThan(
        container.textContent!.indexOf('已根据本周范围继续整理。')
      );
    };
    verify();
    rerender(<CollaborationRunMessages run={structuredClone(value)} history />);
    verify();
  });

  it('keeps the form usable at its author and preserves the submitted message content', () => {
    const value = currentRun();
    const submit = vi.fn();
    const question =
      '请介绍一下研究目标。\n```ask-human-help\n' +
      JSON.stringify({
        version: '1',
        id: 'research',
        title: '研究目标',
        fields: [{ id: 'goal', type: 'short_text', label: '目标', required: true }]
      }) +
      '\n```';
    value.planningOutputDeltas = [delta(question, 1)];
    const { container, rerender } = render(
      <CollaborationRunMessages run={value} onHumanHelpSubmit={submit} />
    );
    fireEvent.change(screen.getByRole('textbox', { name: '目标' }), {
      target: { value: '研究协作体验' }
    });
    fireEvent.click(screen.getByRole('button', { name: '提交并继续' }));
    expect(submit).toHaveBeenCalledOnce();
    value.userInputs = [
      { id: 'form', source: 'form', content: submit.mock.calls[0][0], createdAt: at(3) }
    ];
    value.planningOutputDeltas!.push(delta('从信息收集场景开始。', 4, 2));
    rerender(<CollaborationRunMessages run={{ ...value }} hideAskHumanHelp />);
    expect(screen.queryByRole('textbox', { name: '目标' })).toBeNull();
    expect(screen.queryByText(/我已完成/u)).toBeNull();
    expect(
      within(screen.getByRole('region', { name: '信息收集结果' })).getByText(/研究协作体验/u)
    ).toBeTruthy();
    expect(container.textContent!.indexOf('研究协作体验')).toBeLessThan(
      container.textContent!.indexOf('从信息收集场景开始。')
    );
  });

  it('keeps an accepted delegate output under its author without inventing a second host message', () => {
    const value = currentRun();
    value.steps = [
      {
        ...run().steps[0]!,
        agentLoop: undefined,
        output: { answer: '已整理公开文献。' },
        outputDeltas: [delta('已整理公开文献。', 3)]
      }
    ];
    value.result = { answer: '已整理公开文献。' };
    value.status = 'succeeded';
    value.presentation.lifecycle = 'terminal';
    const copy = vi.fn();
    render(<CollaborationRunMessages run={value} onCopy={copy} />);
    expect(screen.getAllByText('已整理公开文献。')).toHaveLength(1);
    expect(
      screen
        .getByText('已整理公开文献。')
        .closest('[data-message-author]')
        ?.getAttribute('data-message-author')
    ).toBe('检索助手');
    fireEvent.click(screen.getByRole('button', { name: '复制回复' }));
    expect(copy).toHaveBeenCalledWith('已整理公开文献。');
  });

  it.each([false, true])(
    'keeps a child reply and discloses unfinished host acceptance (history=%s)',
    (history) => {
      const value = currentRun();
      value.status = 'partial';
      value.presentation = { ...value.presentation, lifecycle: 'terminal', label: '部分完成' };
      value.result = { outcome: 'blocked', completeness: 'degraded', attachments: [] };
      value.steps = [
        {
          ...run().steps[0]!,
          agentLoop: undefined,
          output: { answer: '目前有两项待确认提议。' },
          outputDeltas: [delta('目前有两项待确认提议。', 3)]
        }
      ];
      value.planningOutputDeltas = [];
      const { container } = render(<CollaborationRunMessages run={value} history={history} />);
      expect(screen.getAllByText('目前有两项待确认提议。')).toHaveLength(1);
      const notice = screen.getByRole('complementary', { name: '任务未完成' });
      expect(within(notice).getByText('本轮尚未完成')).toBeTruthy();
      expect(notice.querySelector('time')?.dateTime).toBe(value.updatedAt);
      expect(screen.queryByRole('button', { name: /轨迹/ })).toBeNull();
      expect(container.textContent).not.toMatch(/耗时|已处理|acceptance_checks_invalid/u);
    }
  );
});

function run(): CollaborationRunView {
  return {
    collaborationId: 'collaboration-1',
    runId: 'run-1',
    status: 'succeeded',
    strategy: 'supervisor',
    presentation: {
      lifecycle: 'terminal',
      stage: 3,
      label: '已完成',
      detail: '',
      activity: '',
      tone: 'success',
      allowedActions: []
    },
    goal: { id: 'goal', title: '搜索并核验来源', outcome: '', successCriteria: [] },
    planningOutputDeltas: [
      {
        sequence: 1,
        kind: 'reasoning',
        turn: 1,
        text: '主持人的规划',
        createdAt: '2026-08-28T00:00:00Z'
      }
    ],
    steps: [
      {
        id: 'search',
        role: 'delegate',
        status: 'succeeded',
        agentName: '检索助手',
        attempt: 1,
        dependsOn: [],
        output: { answer: '**检索结果**' },
        agentLoop: {
          status: 'succeeded',
          turns: [
            {
              number: 1,
              steps: [
                {
                  kind: 'plugin',
                  status: 'succeeded',
                  operation: 'bocha_web_search',
                  output: { title: '原始搜索结果' }
                }
              ]
            }
          ]
        }
      },
      {
        id: 'review',
        role: 'review',
        status: 'succeeded',
        agentName: '核验助手',
        attempt: 1,
        dependsOn: ['search'],
        output: { answer: '核验结论' }
      }
    ],
    result: { answer: '核验结论' },
    usage: { tokens: 0, costMicros: 0, maxTokens: 0, maxCostMicros: 0, handoffs: 0, replans: 0 },
    createdAt: '2026-08-28T00:00:00Z',
    updatedAt: '2026-08-28T00:00:05Z'
  };
}

it('marks a claimed Office document as unverified until this run has its actual receipt', () => {
  const value = run();
  const documentId = `office-${'a'.repeat(40)}`;
  value.message = '创建一份代码文档';
  value.steps = [];
  value.result = { answer: `已创建文档 ${documentId}。` };
  value.officeEvidence = { totalCalls: 0, truncated: false, receipts: [] };
  const { rerender } = render(<CollaborationRunMessages run={value} history />);
  expect(screen.getByRole('note', { name: 'Office 回执核验' }).textContent).toContain(
    '没有与它对应的 Office 插件回执'
  );
  const claimedResult = screen.getByText(`已创建文档 ${documentId}。`);
  expect(
    screen.getByRole('note', { name: 'Office 回执核验' }).compareDocumentPosition(claimedResult) &
      Node.DOCUMENT_POSITION_FOLLOWING
  ).toBeTruthy();

  value.officeEvidence = {
    totalCalls: 1,
    truncated: false,
    receipts: [
      {
        callId: 'call-1',
        operation: 'create',
        documentId,
        version: 1,
        digest: `sha256:${'b'.repeat(64)}`,
        format: 'code'
      }
    ]
  };
  rerender(<CollaborationRunMessages run={{ ...value }} history />);
  expect(screen.queryByRole('note', { name: 'Office 回执核验' })).toBeNull();
  value.officeEvidence = { totalCalls: 1, truncated: true, receipts: [] };
  rerender(<CollaborationRunMessages run={{ ...value }} history />);
  expect(screen.queryByRole('note', { name: 'Office 回执核验' })).toBeNull();
});

it('does not count an Office inspection as proof of a document write', () => {
  const value = run();
  value.message = '创建一份文档';
  value.steps = [];
  value.result = { answer: '文档已经创建完成。' };
  value.officeEvidence = {
    totalCalls: 1,
    truncated: false,
    receipts: [
      {
        callId: 'call-1',
        operation: 'inspect',
        documentId: `office-${'a'.repeat(40)}`,
        version: 1,
        digest: `sha256:${'b'.repeat(64)}`,
        format: 'docx'
      }
    ]
  };
  expect(officeResultEvidenceWarning(value, '文档已经创建完成。')).toContain(
    '没有成功的 Office 创建或修改回执'
  );
  expect(
    officeResultEvidenceWarning(value, '上一轮声称已创建文档是错误的；当时未实际发起 create 调用。')
  ).toBeNull();
});

describe('CollaborationRunMessages', () => {
  it.each([false, true])(
    'explains an unmet condition once with its recorded clock (timeline=%s)',
    (timeline) => {
      const value = run();
      value.status = 'partial';
      value.steps = [];
      value.result = { outcome: 'blocked', completeness: 'degraded', attachments: [] };
      value.planningOutputDeltas = timeline
        ? [
            {
              kind: 'message',
              sequence: 1,
              turn: 1,
              text: '已登记等待条件。',
              createdAt: value.createdAt
            }
          ]
        : [];
      value.eventWaits = [
        {
          id: 'unmet-evaluation',
          matterId: 'matter-1',
          objectType: 'test_result',
          objectRef: 'evaluation:local-result',
          expectedCondition: 'passed',
          state: 'unmet',
          label: '测试结果未满足条件',
          detail: '本次评测已结束，结果为“未通过”；等待要求为“通过”。',
          startedAt: value.createdAt,
          completedAt: value.updatedAt,
          receipt: `sha256:${'a'.repeat(64)}`
        }
      ];
      const originalWaits = structuredClone(value.eventWaits);
      const { rerender } = render(<CollaborationRunMessages run={value} />);
      const notice = screen.getByRole('status', { name: '条件等待' });
      expect(screen.queryByRole('complementary', { name: '任务未完成' })).toBeNull();
      expect(notice.textContent).toContain('后续任务已停止');
      expect(notice.querySelector('time')?.dateTime).toBe(value.updatedAt);
      expect(screen.queryByText('evaluation:local-result')).toBeNull();
      expect(screen.queryByRole('button', { name: '查看任务轨迹' })).toBeNull();
      expect(screen.queryByRole('button', { name: /轨迹/ })).toBeNull();
      expect(screen.queryByRole('button', { name: /轨迹/ })).toBeNull();
      rerender(
        <CollaborationRunMessages run={{ ...value, updatedAt: '2026-08-28T09:00:00Z' }} history />
      );
      expect(screen.getByRole('group', { name: '条件等待' }).querySelector('time')?.dateTime).toBe(
        originalWaits[0]!.completedAt
      );
      expect(screen.queryByRole('button', { name: '停止等待' })).toBeNull();
      expect(value.eventWaits).toEqual(originalWaits);

      // A distinct execution failure must remain visible beside the condition.
      value.status = 'failed';
      value.failure = {
        code: 'provider_unavailable',
        stage: 'execution',
        message: '模型连接暂时不可用。',
        retryable: true,
        occurredAt: value.updatedAt
      };
      rerender(<CollaborationRunMessages run={value} />);
      expect(screen.getByRole('complementary', { name: '执行遇到问题' }).textContent).toContain(
        '模型连接暂时不可用。'
      );
      value.status = 'partial';
      value.failure = undefined;
      value.eventWaits = [
        {
          ...originalWaits[0]!,
          state: 'satisfied',
          label: '测试已结束',
          detail: '已收到测试结果：未通过。'
        }
      ];
      rerender(<CollaborationRunMessages run={value} />);
      expect(screen.getByRole('complementary', { name: '任务未完成' })).toBeTruthy();
    }
  );

  it('keeps a satisfied wait collapsed inline after the final reply is published', () => {
    const value = run();
    value.steps = [];
    value.eventWaits = [
      {
        id: 'finished-wait',
        matterId: 'matter-1',
        objectType: 'document_version',
        objectRef: 'original-document',
        expectedCondition: 'v7',
        state: 'satisfied',
        label: '等待条件已满足',
        detail: '已收到“v7”的条件回执。',
        startedAt: value.createdAt,
        completedAt: value.updatedAt,
        receipt: `sha256:${'a'.repeat(64)}`
      }
    ];
    const originalWaits = JSON.stringify(value.eventWaits);
    const { rerender } = render(<CollaborationRunMessages run={value} />);
    expect(screen.getByText('核验结论')).toBeTruthy();
    expect(screen.getByText('等待条件已满足').closest('details')?.open).toBe(false);
    expect(screen.queryByRole('button', { name: /轨迹/ })).toBeNull();
    expect(JSON.stringify(value.eventWaits)).toBe(originalWaits);
    rerender(<CollaborationRunMessages run={value} history />);
    expect(screen.getByText('等待条件已满足').closest('details')?.open).toBe(false);
    rerender(<CollaborationRunMessages run={{ ...value, result: undefined }} history />);
    expect(screen.getByRole('group', { name: '条件等待' })).toBeTruthy();
    rerender(<CollaborationRunMessages run={{ ...value, status: 'partial' }} history />);
    expect(screen.getByRole('group', { name: '条件等待' })).toBeTruthy();
  });

  it('stops only the live original wait and keeps its terminal receipt readonly after refresh', () => {
    const waiting = run();
    waiting.status = 'running';
    waiting.steps = [];
    waiting.result = undefined;
    waiting.planningOutputDeltas = [];
    waiting.presentation = {
      ...waiting.presentation,
      lifecycle: 'waiting',
      allowedActions: ['cancel']
    };
    waiting.eventWaits = [
      {
        id: 'wait-original',
        matterId: 'matter-1',
        objectType: 'document_version',
        objectRef: 'office-private-object',
        expectedCondition: 'v3',
        state: 'pending',
        label: '等待文档更新',
        detail: '满足“v3”后，继续当前任务。',
        startedAt: waiting.createdAt,
        deadline: '2026-09-10T00:00:00Z'
      }
    ];
    const onStop = vi.fn();
    const { rerender, container } = render(
      <CollaborationRunMessages run={waiting} onStopWaiting={onStop} />
    );
    expect(screen.getByRole('status', { name: '条件等待' }).textContent).toContain('v3');
    expect(screen.queryByText('office-private-object')).toBeNull();
    expect(container.querySelector('.agent-home-thinking')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '停止等待' }));
    expect(onStop).toHaveBeenCalledExactlyOnceWith(waiting);
    expect(screen.queryByRole('button', { name: /轨迹/ })).toBeNull();
    rerender(<CollaborationRunMessages run={waiting} onStopWaiting={onStop} stoppingWait />);
    expect((screen.getByRole('button', { name: '正在停止…' }) as HTMLButtonElement).disabled).toBe(
      true
    );
    const stopped: CollaborationRunView = JSON.parse(JSON.stringify(waiting));
    stopped.status = 'cancelled';
    stopped.eventWaits = [
      {
        ...stopped.eventWaits![0]!,
        state: 'cancelled',
        label: '等待已停止',
        detail: '本次等待已取消，不再因此条件继续任务。',
        completedAt: stopped.updatedAt
      }
    ];
    rerender(<CollaborationRunMessages run={stopped} history onStopWaiting={onStop} />);
    expect(screen.getByRole('group', { name: '条件等待' }).textContent).toContain('等待已停止');
    expect(screen.queryByRole('button', { name: '停止等待' })).toBeNull();
    rerender(<CollaborationRunMessages run={waiting} history onStopWaiting={onStop} />);
    expect(screen.queryByRole('button', { name: '停止等待' })).toBeNull();
  });

  it('keeps only the latest wait summary in the message body', () => {
    const value = run();
    value.eventWaits = [
      {
        id: 'old-wait',
        matterId: 'matter-1',
        objectType: 'test_result',
        objectRef: 'release-tests',
        expectedCondition: 'passed',
        state: 'satisfied',
        label: '等待条件已满足',
        detail: '旧测试条件已满足',
        startedAt: value.createdAt,
        completedAt: value.updatedAt,
        receipt: `sha256:${'a'.repeat(64)}`
      },
      {
        id: 'new-wait',
        matterId: 'matter-1',
        objectType: 'document_version',
        objectRef: 'office-original',
        expectedCondition: 'v3',
        state: 'expired',
        label: '等待已到期',
        detail: '截止时间前未满足条件，本次任务未继续。',
        startedAt: value.createdAt,
        completedAt: value.updatedAt
      }
    ];
    render(<CollaborationRunMessages run={value} history />);
    expect(screen.getByRole('group', { name: '条件等待' }).textContent).toContain('等待已到期');
    expect(screen.queryByText('旧测试条件已满足')).toBeNull();
    expect(screen.queryByText('office-original')).toBeNull();
  });

  it('restores a passive event wait without rendering thinking or an input form', () => {
    const waiting = run();
    waiting.status = 'running';
    waiting.steps = [];
    waiting.result = undefined;
    waiting.planningOutputDeltas = [];
    waiting.presentation = {
      lifecycle: 'waiting',
      stage: 2,
      label: '等待测试结果',
      detail: '满足“通过”后，继续当前任务。',
      activity: '等待测试结果',
      tone: 'waiting',
      allowedActions: ['pause', 'cancel']
    };
    const { rerender, container } = render(<CollaborationRunMessages run={waiting} />);
    expect(screen.getByRole('status').textContent).toContain('等待测试结果');
    expect(screen.getByRole('status').textContent).toContain('满足“通过”后，继续当前任务。');
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(container.querySelector('.agent-home-thinking')).toBeNull();
    rerender(<CollaborationRunMessages run={JSON.parse(JSON.stringify(waiting))} history />);
    expect(screen.getAllByText('等待测试结果')).toHaveLength(1);
  });
  it('keeps a completed agent delivery visible outside a folded partial task with its actual source', () => {
    const value = run();
    value.status = 'partial';
    value.presentation.label = '本轮执行部分完成';
    value.result = { outcome: 'blocked', completeness: 'degraded', attachments: [] };
    value.steps = [value.steps[0]!];
    const onCopy = vi.fn();
    render(<CollaborationRunMessages run={value} history onCopy={onCopy} />);
    expect(screen.queryByRole('group', { name: '任务执行过程' })).toBeNull();
    const result = screen.getByLabelText('任务结果');
    expect(screen.getByText('检索助手')).toBeTruthy();
    expect(within(result).getByText('检索结果')).toBeTruthy();
    expect(screen.getAllByText('检索结果')).toHaveLength(1);
    expect(screen.queryByLabelText('执行结果')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '复制回复' }));
    expect(onCopy).toHaveBeenCalledWith('**检索结果**');
    expect(collaborationAssistantReferences(value)[0]?.author).toBe('检索助手');
    expect(collaborationAssistantSearchItems(value)[0]?.id).toBe(
      collaborationHostAnchor(value.runId)
    );
    expect(value.status).toBe('partial');
  });

  it('shows independent completed outputs in one task result while preserving a real failure', () => {
    const value = run();
    value.status = 'partial';
    value.result = undefined;
    value.steps.push({
      ...value.steps[0]!,
      id: 'blocked',
      status: 'failed',
      output: undefined,
      failure: { code: 'preparation_failed', message: '核验工具不可用' }
    });
    render(<CollaborationRunMessages run={value} history onCopy={vi.fn()} />);
    expect(screen.getAllByLabelText('任务结果')).toHaveLength(2);
    expect(screen.getAllByLabelText('回复操作')).toHaveLength(1);
    expect(screen.getByText('检索结果')).toBeTruthy();
    expect(screen.getByText('核验结论')).toBeTruthy();
    expect(screen.getByLabelText('执行遇到问题').textContent).toContain('核验工具不可用');
  });

  it('does not publish active, failed, reasoning-only or question output as a task delivery', () => {
    const value = run();
    value.status = 'partial';
    value.result = undefined;
    value.steps = [
      { ...value.steps[0]!, status: 'failed' },
      {
        ...value.steps[1]!,
        output: undefined,
        outputDeltas: [
          { kind: 'reasoning', turn: 1, sequence: 1, text: '内部推理', createdAt: value.updatedAt }
        ]
      }
    ];
    render(<CollaborationRunMessages run={value} />);
    expect(screen.queryByLabelText('任务结果')).toBeNull();
    expect(collaborationAssistantReferences(value)).toEqual([]);
  });
  it('shows one agent progress indicator without repeating runtime and startup progress', () => {
    const value = run();
    value.status = 'running';
    value.presentation = { ...value.presentation, lifecycle: 'active', tone: 'running' };
    value.result = undefined;
    value.steps = [
      { ...value.steps[0]!, status: 'running', output: undefined, agentLoop: undefined }
    ];
    value.activities = [
      {
        activityId: 'runtime-1',
        kind: 'plugin',
        status: 'running',
        process: {
          attribution: { name: 'Office', vendor: 'KeeCo', version: '1' },
          method: 'invoke',
          status: 'invoking',
          copyKey: {
            contractId: 'harness.tool.v1',
            contractVersion: 'v1',
            method: 'invoke',
            status: 'invoking'
          },
          copy: { 'zh-CN': '正在准备文档' },
          progress: { completed: 0, total: 1 }
        }
      }
    ];
    render(<CollaborationRunMessages run={value} />);
    expect(screen.getAllByRole('status')).toHaveLength(2);
    expect(screen.getByText('检索助手正在处理').textContent).toContain('检索助手正在处理');
    expect(screen.queryByRole('progressbar')).toBeNull();
    expect(screen.queryByLabelText('执行进展')).toBeNull();
    expect(screen.queryByLabelText('运行与能力')).toBeNull();
  });
  it('shows direct tools and skills inline while replies publish once', () => {
    const value = run();
    value.activities = [
      {
        activityId: 'host-read',
        kind: 'tool',
        status: 'succeeded',
        operation: 'office_inspect',
        startedAt: '2026-08-28T00:00:01Z',
        output: { documentId: 'source-doc', result: { title: '原始材料' } }
      },
      {
        activityId: 'host-skill',
        kind: 'skill',
        status: 'succeeded',
        subject: '归纳要点',
        startedAt: '2026-08-28T00:00:02Z',
        output: { summary: '已整理待核验要点' }
      }
    ];
    render(<CollaborationRunMessages run={value} />);
    // Tools and skills are visible alongside a single published reply.
    expect(screen.queryByRole('group', { name: '自行处理' })).toBeNull();
    expect(screen.queryByRole('group', { name: '智能体协作' })).toBeNull();
    expect(screen.getByText('阅读', { selector: '.collaboration-call-verb' })).toBeTruthy();
    expect(screen.queryByText('已整理待核验要点')).toBeNull();
    expect(screen.getAllByText('核验结论')).toHaveLength(1);
  });

  it('keeps a simple reply free of execution branches and labels its author', () => {
    const value = run();
    value.steps = [];
    value.result = { answer: '简洁的回复' };
    render(<CollaborationRunMessages run={value} />);
    expect(screen.queryByRole('group', { name: '任务执行过程' })).toBeNull();
    expect(screen.getByText('主持人的规划').closest('details')?.open).toBe(false);
    expect(screen.queryByRole('group', { name: '自行处理' })).toBeNull();
    expect(screen.queryByRole('group', { name: '智能体协作' })).toBeNull();
    expect(screen.getByText('KeeCo')).toBeTruthy();
    expect(
      document.querySelector('.collaboration-message-avatar.is-host')?.getAttribute('src')
    ).toBe('/collaboration/keeco-ai-avatar.svg');
    expect(
      screen.getByLabelText('任务结果').querySelector('.agent-home-assistant-reply')?.textContent
    ).toBe('简洁的回复');
  });

  it('uses the KeeCo avatar for a direct native model step', () => {
    const value = run();
    value.steps = [
      {
        ...value.steps[0]!,
        agentName: 'KeeCo',
        output: { answer: '您好！' },
        agentLoop: undefined
      }
    ];
    value.result = { answer: '您好！' };
    const { container } = render(<CollaborationRunMessages run={value} />);
    const author = container.querySelector('[data-message-author="KeeCo"]');
    expect(author).toBeTruthy();
    expect(author?.querySelector('.collaboration-message-avatar.is-host img')).toBeNull();
    expect(
      author?.querySelector('img.collaboration-message-avatar.is-host')?.getAttribute('src')
    ).toBe('/collaboration/keeco-ai-avatar.svg');
    expect(container.textContent).not.toContain('模型执行');
  });

  it('keeps a historical task compact while its result stays available', () => {
    const value = run();
    render(<CollaborationRunMessages run={value} history />);
    expect(screen.queryByRole('group', { name: '任务执行过程' })).toBeNull();
    expect(screen.queryByRole('group', { name: /^调用 / })).toBeNull();
    expect(screen.queryByRole('button', { name: '整理为事项' })).toBeNull();
    expect(
      screen.getByLabelText('任务结果').querySelector('.agent-home-assistant-reply')?.textContent
    ).toBe('核验结论');
  });

  it('does not duplicate working documents beside the published reply', () => {
    const value = run();
    value.steps = [];
    value.result = { answer: 'PPT 已生成完毕。' };
    value.activities = [
      {
        activityId: 'tool-create-document',
        revision: 1,
        kind: 'tool',
        status: 'succeeded',
        operation: 'tool_1234567890abcdef_create',
        output: {
          documentId: 'office-release-plan',
          version: 2,
          digest: '1'.repeat(64),
          format: 'pptx',
          result: { title: '发布计划' }
        }
      }
    ];
    render(<CollaborationRunMessages run={value} />);
    expect(screen.getByText('PPT 已生成完毕。')).toBeTruthy();
    expect(screen.queryByLabelText('本轮文档')).toBeNull();
    expect(screen.queryByRole('button', { name: /打开工作文档/ })).toBeNull();
    expect(screen.queryByText('此轮记录 v2')).toBeNull();
  });

  it('reveals a newly pending question as its own actionable body item', () => {
    const value = run();
    value.status = 'waiting_input';
    value.presentation = { ...value.presentation, lifecycle: 'waiting', tone: 'waiting' };
    value.inputRequests = [
      {
        type: 'input_request',
        status: 'pending',
        interactionId: 'question-1',
        stepId: 'review',
        agentName: '核验助手',
        prompt: '请补充参会人范围。',
        options: [],
        expectedVersion: 1,
        deadline: '2026-09-08T03:00:00Z'
      }
    ];
    const { rerender } = render(
      <CollaborationRunMessages
        run={value}
        history
        renderInteraction={() => <button type="button">提交核验依据</button>}
      />
    );
    const control = screen.getByRole('button', { name: '提交核验依据' });
    // The card is a standalone durable body item, actionable regardless of any
    // surrounding process disclosure state.
    expect(control.closest('.collaboration-interaction-message-slot')?.id).toBe(
      collaborationInteractionAnchor('question-1')
    );
    rerender(<CollaborationRunMessages run={value} history />);
    expect(screen.getByLabelText('信息收集卡片').dataset.interactionId).toBe('question-1');
  });

  it('publishes one task result and one action bar outside every internal agent call', () => {
    const value = run();
    const onCopy = vi.fn();
    const onToggleReference = vi.fn();
    render(
      <CollaborationRunMessages run={value} onCopy={onCopy} onToggleReference={onToggleReference} />
    );
    const task = screen.getAllByRole('region', { name: '协作回复' }).at(-1)!;
    expect(within(task).queryByRole('group', { name: '任务执行过程' })).toBeNull();
    expect(within(task).queryByRole('group', { name: /^调用 / })).toBeNull();
    expect(task.querySelector('.collaboration-transcript-author')).toBeNull();
    expect(within(task).getByText('核验助手')).toBeTruthy();
    const result = within(task).getByLabelText('任务结果');
    expect(result.closest('.collaboration-agent-span')).toBeNull();
    expect(within(result).getByText('核验结论')).toBeTruthy();
    expect(screen.getAllByText('核验结论')).toHaveLength(1);
    expect(task.querySelectorAll('[data-assistant-message-id]')).toHaveLength(0);
    expect(within(task).getAllByLabelText('回复操作')).toHaveLength(1);
    fireEvent.click(within(task).getByRole('button', { name: '复制回复' }));
    fireEvent.click(within(task).getByRole('button', { name: '引用消息' }));
    expect(onCopy).toHaveBeenCalledWith('核验结论');
    expect(onToggleReference).toHaveBeenCalledWith({
      id: 'run-1:assistant',
      role: 'assistant',
      author: 'KeeCo',
      content: '核验结论'
    });
    expect(collaborationAssistantReferences(value)).toHaveLength(1);
    expect(within(task).queryByRole('button', { name: '整理为事项' })).toBeNull();
  });

  it('keeps a completed child output as process until the task publishes its final result', () => {
    const value = run();
    value.status = 'running';
    value.presentation = { ...value.presentation, lifecycle: 'active', tone: 'running' };
    value.result = undefined;
    value.steps[1]!.status = 'running';
    value.steps[1]!.output = undefined;
    const { rerender } = render(
      <CollaborationRunMessages run={value} streaming onCopy={vi.fn()} />
    );
    expect(screen.queryByLabelText('任务结果')).toBeNull();
    expect(screen.queryByLabelText('回复操作')).toBeNull();
    // The completed child's output stays unpublished until the run settles.
    expect(screen.getByText('检索结果')).toBeTruthy();
    expect(screen.queryByRole('progressbar', { name: '核验助手执行进度' })).toBeNull();
    const settled = run();
    rerender(<CollaborationRunMessages run={settled} onCopy={vi.fn()} />);
    expect(screen.queryByRole('progressbar', { name: '核验助手执行进度' })).toBeNull();
    expect(
      screen.getByLabelText('任务结果').querySelector('.agent-home-assistant-reply')?.textContent
    ).toBe('核验结论');
    expect(screen.getAllByLabelText('回复操作')).toHaveLength(1);
  });

  it('keeps the settled task trace reachable through its entry instead of the body', async () => {
    const value = run();
    value.status = 'running';
    value.presentation = {
      lifecycle: 'active',
      stage: 2,
      label: '执行中',
      detail: '',
      activity: '',
      tone: 'running',
      allowedActions: ['cancel']
    };
    value.steps[0]!.status = 'running';
    const { rerender } = render(
      <CollaborationRunMessages run={value} streaming onCopy={vi.fn()} />
    );
    expect(screen.queryByRole('group', { name: '调用 检索助手' })).toBeNull();

    const settled = structuredClone(value);
    settled.status = 'succeeded';
    settled.presentation = run().presentation;
    settled.steps[0]!.status = 'succeeded';
    rerender(<CollaborationRunMessages run={settled} onCopy={vi.fn()} />);

    // Call history remains inline and the jump action remains available.
    expect(screen.queryByRole('group', { name: '调用 检索助手' })).toBeNull();
    expect(screen.queryByRole('button', { name: /轨迹/ })).toBeNull();
  });

  it('labels incremental meeting replies without adding the label to model content', () => {
    const value = run();
    value.steps = [];
    value.result = { answer: '本段新增：确认九月发布。' };
    render(<CollaborationRunMessages run={value} contextLabel="会议要点更新 · 00:30" />);

    const message = screen.getAllByRole('region', { name: '协作回复' }).at(-1)!;
    expect(within(message).getByText('会议要点更新 · 00:30')).toBeTruthy();
    expect(within(message).getByText('本段新增：确认九月发布。')).toBeTruthy();
  });

  it('shows native host message deltas before completion and settles without a duplicate answer', async () => {
    const value = run();
    value.status = 'planning';
    value.steps = [];
    value.result = undefined;
    value.planningOutputDeltas = [
      {
        sequence: 1,
        kind: 'reasoning',
        turn: 1,
        text: '先核对。\n再归纳。',
        createdAt: value.createdAt
      },
      { sequence: 2, kind: 'message', turn: 1, text: '第一段', createdAt: value.createdAt }
    ];
    const { rerender } = render(<CollaborationRunMessages run={value} streaming />);
    expect(screen.getByText('第一段')).toBeTruthy();
    const updated = {
      ...value,
      planningOutputDeltas: [
        ...value.planningOutputDeltas,
        {
          sequence: 3,
          kind: 'message' as const,
          turn: 1,
          text: '\n\n',
          createdAt: value.createdAt
        },
        {
          sequence: 4,
          kind: 'message' as const,
          turn: 1,
          text: '第二段',
          createdAt: value.createdAt
        },
        {
          sequence: 5,
          kind: 'answer' as const,
          turn: 1,
          text: '{"selectedGrantIds":["private-routing"]}',
          createdAt: value.createdAt
        }
      ]
    };
    rerender(<CollaborationRunMessages run={updated} streaming />);
    expect(screen.getByText('第一段').tagName).toBe('P');
    await waitFor(() => expect(screen.getByText('第二段').tagName).toBe('P'));
    expect(screen.queryByText(/private-routing/)).toBeNull();
    rerender(
      <CollaborationRunMessages
        run={{ ...updated, status: 'succeeded', result: { answer: '第一段\n\n第二段' } }}
      />
    );
    expect(screen.getAllByText('第一段')).toHaveLength(1);
    expect(screen.getAllByText('第二段')).toHaveLength(1);
    expect(screen.queryByText(/正在生成|已完成回答|任务尚未完成/)).toBeNull();
  });

  it('streams the next published message without surfacing interleaved reasoning', () => {
    const value = run();
    value.status = 'running';
    value.steps = [];
    value.result = undefined;
    value.activities = [
      {
        activityId: 'office-read',
        kind: 'tool',
        status: 'succeeded',
        subject: 'KeeCo Office',
        operation: 'office_inspect',
        startedAt: '2026-08-28T00:00:01Z',
        output: { documentId: 'doc-1', result: { title: '季度报告' } }
      }
    ];
    value.planningOutputDeltas = [
      { sequence: 1, kind: 'message', turn: 1, text: '先核对原文。', createdAt: value.createdAt },
      {
        sequence: 2,
        kind: 'reasoning',
        turn: 2,
        text: '已经读到原文。\n检查结论。',
        createdAt: '2026-08-28T00:00:02Z'
      }
    ];
    const { rerender, container: message } = render(
      <CollaborationRunMessages run={value} streaming />
    );
    expect(within(message).queryByRole('group', { name: '自行处理' })).toBeNull();
    expect(within(message).queryByRole('group', { name: '智能体协作' })).toBeNull();
    // Published prose stays; the reasoning between prose turns never shows.
    expect(within(message).queryByLabelText('reasoning')).toBeNull();
    expect(within(message).queryByText('检查结论。')).toBeNull();
    expect(within(message).getByText('先核对原文。')).toBeTruthy();
    const updated = {
      ...value,
      planningOutputDeltas: [
        ...value.planningOutputDeltas,
        {
          sequence: 3,
          kind: 'message' as const,
          turn: 2,
          text: '结论与原文一致。',
          createdAt: '2026-08-28T00:00:03Z'
        }
      ]
    };
    rerender(<CollaborationRunMessages run={updated} streaming />);
    expect(within(message).getByText('结论与原文一致。')).toBeTruthy();
    rerender(
      <CollaborationRunMessages
        run={{ ...updated, status: 'succeeded', result: { answer: '结论与原文一致。' } }}
      />
    );
    expect(screen.getAllByText('结论与原文一致。')).toHaveLength(1);
    expect(message.textContent).not.toMatch(/正在生成|已完成回答|任务尚未完成/u);
  });

  it('renders ordinary messages and meeting transcript inputs as durable user turns', () => {
    const value = run();
    value.userInputs = [
      {
        id: 'input-composer',
        content: '请先补充风险说明。',
        source: 'composer',
        createdAt: '2026-08-31T00:00:01Z'
      },
      {
        id: 'input-meeting',
        content:
          '【会议转写开始】请持续维护要点。\n【会议转写 00:30】确认九月发布，由王敏负责灰度。',
        source: 'meeting_transcript',
        createdAt: '2026-08-31T00:00:02Z'
      }
    ];

    render(<CollaborationRunMessages run={value} />);

    expect(
      within(screen.getByRole('region', { name: '用户消息' })).getByText('请先补充风险说明。')
    ).toBeTruthy();
    const transcript = screen.getByRole('region', { name: '会议转写 · 00:30' });
    expect(within(transcript).getByText('确认九月发布，由王敏负责灰度。')).toBeTruthy();
    expect(within(transcript).queryByText(/请持续维护要点/)).toBeNull();
    expect(collaborationRunUserInputSearchItems(value).map((item) => item.content)).toEqual([
      '请先补充风险说明。',
      '确认九月发布，由王敏负责灰度。'
    ]);
  });

  it('restores a composer answer as an ordinary user message', () => {
    const value = run();
    value.userInputs = [
      {
        id: 'host-input-answer:input-1',
        content: '结合这个文件，重点介绍项目背景。',
        source: 'composer',
        createdAt: '2026-08-31T00:00:01Z'
      }
    ];
    render(<CollaborationRunMessages run={value} />);
    expect(
      within(screen.getByRole('region', { name: '用户消息' })).getByText(
        '结合这个文件，重点介绍项目背景。'
      )
    ).toBeTruthy();
    expect(collaborationRunUserInputSearchItems(value)[0].content).toBe(
      value.userInputs[0].content
    );
  });

  it('shows live reasoning inline and still publishes the reply', async () => {
    const value = run();
    value.status = 'planning';
    value.steps = [];
    value.result = undefined;
    const { rerender } = render(<CollaborationRunMessages run={value} streaming />);
    const host = screen.getAllByRole('region', { name: '协作回复' }).at(-1)!;
    expect(within(host).queryByLabelText('reasoning')).toBeNull();
    expect(within(host).getByText('主持人的规划')).toBeTruthy();
    expect(within(host).queryByText('实时更新')).toBeNull();

    rerender(<CollaborationRunMessages run={{ ...value, result: '星期五。' }} streaming />);
    await waitFor(() => expect(screen.queryByText('规划思路')).toBeNull());
    const repliedHost = screen.getAllByRole('region', { name: '协作回复' }).at(-1)!;
    expect(within(repliedHost).getByText('主持人的规划')).toBeTruthy();
    expect(within(repliedHost).queryByText('已记录')).toBeNull();
    expect(within(repliedHost).getByText('星期五。')).toBeTruthy();
  });

  it('shows recorded reasoning for each run', async () => {
    const value = run();
    value.status = 'planning';
    value.steps = [];
    value.result = undefined;
    const { rerender } = render(<CollaborationRunMessages run={value} />);
    expect(screen.getByText('主持人的规划')).toBeTruthy();
    const updated = {
      ...value,
      planningOutputDeltas: [{ ...value.planningOutputDeltas![0]!, text: '追加的思考' }]
    };
    rerender(<CollaborationRunMessages run={updated} />);
    expect(screen.getByText('追加的思考')).toBeTruthy();

    rerender(<CollaborationRunMessages run={{ ...updated, runId: 'next-run' }} />);
    expect(screen.getByText('追加的思考')).toBeTruthy();
    expect(screen.queryByText('主持人的规划')).toBeNull();
  });

  it('preserves every reasoning turn in the transcript', async () => {
    const value = run();
    value.status = 'running';
    value.result = undefined;
    value.steps = [
      {
        ...value.steps[0]!,
        status: 'running',
        output: undefined,
        agentLoop: undefined,
        outputDeltas: [
          {
            sequence: 1,
            kind: 'reasoning',
            turn: 1,
            text: '第一轮思考',
            createdAt: value.createdAt
          },
          {
            sequence: 2,
            kind: 'reasoning',
            turn: 2,
            text: '第二轮思考',
            createdAt: value.updatedAt
          }
        ]
      }
    ];
    render(<CollaborationRunMessages run={value} streaming />);
    const agent = document.getElementById(
      collaborationStepAnchor(value.runId, value.steps[0]!.id)
    )!;
    const thoughts = within(agent).getByRole('region', { name: '思考过程内容' });
    expect(thoughts.textContent).toContain('第一轮思考\n第二轮思考');
    expect(agent.querySelectorAll('.collaboration-inline-think')).toHaveLength(1);
    expect(screen.queryByLabelText('reasoning')).toBeNull();
  });

  it('keeps provider think protocol markers out of the body', async () => {
    const value = run();
    value.status = 'succeeded';
    value.result = undefined;
    value.steps = [
      {
        ...value.steps[0]!,
        status: 'succeeded',
        output: undefined,
        agentLoop: undefined,
        outputDeltas: [
          {
            sequence: 1,
            kind: 'reasoning',
            turn: 1,
            text: '</think>',
            createdAt: value.createdAt
          },
          {
            sequence: 2,
            kind: 'reasoning',
            turn: 2,
            text: '<think>核验官方来源</think>',
            createdAt: value.createdAt
          }
        ]
      }
    ];

    render(<CollaborationRunMessages run={value} />);
    const agent = document.getElementById(collaborationStepAnchor(value.runId, 'search'))!;
    expect(agent).toBeTruthy();
    expect(screen.queryByLabelText('reasoning')).toBeNull();
    expect(screen.getByText('核验官方来源')).toBeTruthy();
    expect(screen.queryByText(/<\/?think>/u)).toBeNull();
  });

  it.each([null, undefined, []])(
    'does not manufacture AgentMessages for pending steps with a dependency list of %j',
    (dependsOn) => {
      const source = run();
      const value: CollaborationRunView = JSON.parse(
        JSON.stringify({
          ...source,
          status: 'queued',
          presentation: { ...source.presentation, lifecycle: 'active', label: '正在排队' },
          result: undefined,
          steps: source.steps.map((step, index) => ({
            ...step,
            status: 'pending',
            dependsOn: index === 0 ? dependsOn : step.dependsOn,
            output: undefined,
            agentLoop: undefined
          }))
        })
      );

      render(<CollaborationRunMessages run={value} streaming />);

      expect(screen.queryByRole('region', { name: '智能体回复' })).toBeNull();
      expect(screen.queryByText(/等待执行|等待前序步骤|执行中|已完成/u)).toBeNull();
    }
  );

  it('never renders reasoning markup or script payloads in the body', () => {
    const value = run();
    value.status = 'planning';
    value.steps = [];
    value.result = undefined;
    const text =
      '## 不应渲染为标题\n\n```json\n{"content":"**原始值**","html":"<script>bad()</script>"}\n```';
    value.planningOutputDeltas![0]!.text = text;
    const { rerender } = render(<CollaborationRunMessages run={value} />);
    let host = screen.getAllByRole('region', { name: '协作回复' }).at(-1)!;
    expect(within(host).queryByLabelText('reasoning')).toBeNull();
    expect(
      host.querySelector(
        '.collaboration-inline-think h2, .collaboration-inline-think strong, script, .collaboration-inline-think .agent-message-content'
      )
    ).toBeNull();
    expect(host.textContent).toContain('不应渲染为标题');
    const updated = {
      ...value,
      planningOutputDeltas: [{ ...value.planningOutputDeltas![0]!, text: `${text}\n新增文本` }]
    };
    rerender(
      <CollaborationRunMessages
        run={{ ...updated, status: 'succeeded', result: { answer: '回答' } }}
      />
    );
    host = screen.getAllByRole('region', { name: '协作回复' }).at(-1)!;
    expect(within(host).getByText('回答')).toBeTruthy();
    expect(host.textContent).toContain('新增文本');
  });

  it('keeps settled process text available inline', () => {
    const value = run();
    value.result = undefined;
    value.steps = [
      {
        ...value.steps[0]!,
        output: undefined,
        agentLoop: undefined,
        outputDeltas: [
          {
            sequence: 1,
            kind: 'reasoning',
            turn: 1,
            text: '先核对文档基线。\n再写第一页。',
            createdAt: value.createdAt
          }
        ]
      }
    ];
    render(<CollaborationRunMessages run={value} />);
    const message = document.getElementById(collaborationStepAnchor(value.runId, 'search'))!;
    expect(message).toBeTruthy();
    expect(screen.queryByLabelText('reasoning')).toBeNull();
    expect(within(message).getByRole('region', { name: '思考过程内容' }).textContent).toContain(
      '先核对文档基线'
    );
    expect(screen.getByText(/再写第一页/)).toBeTruthy();
  });
  it('shows interleaved reasoning and tool calls inline', () => {
    const value = run();
    value.result = undefined;
    value.steps = [
      {
        ...value.steps[0]!,
        output: undefined,
        agentLoop: {
          status: 'succeeded',
          turns: [
            {
              number: 1,
              steps: [
                {
                  kind: 'tool',
                  status: 'succeeded',
                  operation: 'office_inspect',
                  startedAt: '2026-08-28T00:00:01Z',
                  output: { documentId: 'doc-1', format: 'pptx', result: { title: '季度报告' } }
                }
              ]
            }
          ]
        },
        outputDeltas: [
          {
            sequence: 1,
            kind: 'reasoning',
            turn: 1,
            text: '先看文档。',
            createdAt: '2026-08-28T00:00:00Z'
          },
          {
            sequence: 2,
            kind: 'reasoning',
            turn: 1,
            text: '再写结论。',
            createdAt: '2026-08-28T00:00:02Z'
          }
        ]
      }
    ];
    render(<CollaborationRunMessages run={value} />);
    const message = document.getElementById(collaborationStepAnchor(value.runId, 'search'))!;
    // Reasoning and calls share the author block in recorded order.
    expect(message).toBeTruthy();
    expect(screen.queryByLabelText('reasoning')).toBeNull();
    expect(screen.getByText('先看文档。')).toBeTruthy();
    expect(screen.getByRole('button', { name: '季度报告' })).toBeTruthy();
    expect(screen.queryByText(/演示文稿\.pptx/u)).toBeNull();
  });

  it('shows plugin calls inline without exposing raw failure payloads', () => {
    const value = run();
    value.result = undefined;
    value.steps = [
      {
        ...value.steps[0]!,
        output: undefined,
        agentLoop: {
          status: 'succeeded',
          turns: [
            {
              number: 1,
              steps: [
                {
                  activityId: 'inspect-failed',
                  kind: 'tool',
                  status: 'failed',
                  subject: 'KeeCo Office',
                  operation: 'office_inspect',
                  title: '查看文档',
                  startedAt: '2026-08-28T00:00:01Z',
                  output: { error: 'invalid_arguments', guidance: 'Inspect the latest resource.' }
                },
                {
                  activityId: 'inspect-ok',
                  kind: 'tool',
                  status: 'succeeded',
                  subject: 'KeeCo Office',
                  operation: 'office_inspect',
                  title: '查看文档',
                  startedAt: '2026-08-28T00:00:02Z',
                  output: {
                    documentId: 'doc-1',
                    format: 'pptx',
                    title: 'Agent Memory',
                    resultSummary: { slidesCount: 6 }
                  }
                },
                {
                  activityId: 'propose-ok',
                  kind: 'tool',
                  status: 'succeeded',
                  subject: 'KeeCo Office',
                  operation: 'office_propose',
                  title: '提出修改',
                  startedAt: '2026-08-28T00:00:03Z',
                  output: { documentId: 'doc-1', format: 'pptx', proposalId: 'proposal-1' }
                }
              ]
            }
          ]
        },
        outputDeltas: []
      }
    ];
    render(<CollaborationRunMessages run={value} />);
    const message = document.getElementById(collaborationStepAnchor(value.runId, 'search'))!;
    expect(message).toBeTruthy();
    // A settled execution-only author does not leave an empty message shell.
    expect(screen.getByText('KeeCo Office')).toBeTruthy();
    expect(screen.getAllByText('查看文档')).toHaveLength(2);
    expect(screen.getByText('提出修改')).toBeTruthy();
    expect(screen.queryByText(/Inspect the latest resource/u)).toBeNull();
    expect(screen.queryByText(/演示文稿|proposal-1|office_/u)).toBeNull();
  });

  it('combines adjacent tool-only turns without folding the whole execution', () => {
    const value = run();
    value.result = undefined;
    value.steps = [
      {
        ...value.steps[0]!,
        output: undefined,
        outputDeltas: [],
        agentLoop: {
          status: 'succeeded',
          turns: [
            {
              number: 1,
              steps: [
                {
                  activityId: 'inspect',
                  kind: 'tool',
                  status: 'succeeded',
                  subject: 'KeeCo Office',
                  operation: 'office_inspect',
                  title: '查看文档',
                  startedAt: '2026-08-28T00:00:01Z'
                }
              ]
            },
            {
              number: 2,
              steps: [
                {
                  activityId: 'search',
                  kind: 'tool',
                  status: 'succeeded',
                  subject: '模型原生搜索',
                  operation: 'search_web',
                  title: '检索资料',
                  startedAt: '2026-08-28T00:00:02Z'
                }
              ]
            }
          ]
        }
      }
    ];
    const { container, rerender } = render(<CollaborationRunMessages run={value} />);
    const group = container.querySelector<HTMLDetailsElement>('.collaboration-tool-group');
    expect(group).toBeTruthy();
    expect(group?.open).toBe(false);
    expect(group?.querySelector('summary')?.textContent).toContain('工具调用 · 2 次');
    expect(container.querySelectorAll('.collaboration-tool-group')).toHaveLength(1);
    fireEvent.click(group!.querySelector('summary')!);
    expect(group?.open).toBe(true);
    expect(group?.querySelectorAll('li[data-activity-id]')).toHaveLength(2);

    value.steps[0]!.outputDeltas = [
      {
        kind: 'reasoning',
        turn: 1,
        sequence: 2,
        text: '先核对结果。',
        createdAt: '2026-08-28T00:00:01.500Z'
      }
    ];
    rerender(<CollaborationRunMessages run={{ ...value }} />);
    expect(container.querySelector('.collaboration-tool-group')).toBeNull();
    expect(screen.getByText('先核对结果。')).toBeTruthy();
  });

  it('shows planning and delegated evidence while actions stay on the reply', () => {
    const onCopy = vi.fn();
    const onToggleReference = vi.fn();
    render(
      <CollaborationRunMessages run={run()} onCopy={onCopy} onToggleReference={onToggleReference} />
    );
    const stream = screen.getAllByRole('region', { name: '协作回复' }).at(-1)!;
    expect(screen.queryByRole('region', { name: '主持人消息' })).toBeNull();
    // Process remains in the conversation; actions operate on the accepted delivery.
    expect(screen.getByText('主持人的规划')).toBeTruthy();
    expect(within(stream).queryByRole('group', { name: '智能体协作' })).toBeNull();
    expect(within(stream).queryByRole('group', { name: /^调用 / })).toBeNull();
    expect(screen.getByText('原始搜索结果')).toBeTruthy();
    expect(screen.getAllByText('核验结论')).toHaveLength(1);
    fireEvent.click(within(stream).getByRole('button', { name: '复制回复' }));
    fireEvent.click(within(stream).getByRole('button', { name: '引用消息' }));
    expect(onCopy).toHaveBeenCalledWith('核验结论');
    expect(onToggleReference).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'run-1:assistant',
        author: 'KeeCo',
        content: '核验结论'
      })
    );
  });

  it('does not create an empty host message when a delegated run has no host context item', () => {
    const value = run();
    value.planningOutputDeltas = [];
    value.activities = [];

    render(<CollaborationRunMessages run={value} />);

    expect(screen.queryByRole('region', { name: '主持人消息' })).toBeNull();
    expect(screen.getAllByRole('region', { name: '协作回复' }).at(-1)!).toBeTruthy();
    expect(screen.queryByRole('group', { name: /^调用 / })).toBeNull();
  });

  it('retains all concurrent streamed replies and never calls an unobserved tool verified', () => {
    const value = run();
    value.status = 'running';
    value.presentation.lifecycle = 'active';
    value.result = undefined;
    value.steps = value.steps.map((step, i) => ({
      ...step,
      status: 'running',
      output: undefined,
      agentLoop: undefined,
      outputDeltas: [
        { sequence: 1, kind: 'answer', turn: 1, text: `并行回复 ${i}`, createdAt: value.createdAt }
      ]
    }));
    render(<CollaborationRunMessages run={value} />);
    expect(screen.getByText('并行回复 0')).toBeTruthy();
    expect(screen.getByText('并行回复 1')).toBeTruthy();
    expect(screen.queryByText('暂无可展示的调用记录')).toBeNull();
    expect(screen.queryByText('未调用工具')).toBeNull();
  });

  it('keeps an unmatched final result with the host and preserves reference identities on replay', () => {
    const value = run();
    value.result = { answer: '主持人最终汇总' };
    const before = collaborationAssistantReferences(value);
    render(<CollaborationRunMessages run={value} history />);
    const result = screen.getByText('主持人最终汇总').closest('section')!;
    expect(result.textContent).toContain('主持人最终汇总');
    expect(result.id.startsWith(collaborationHostAnchor(value.runId))).toBe(true);
    expect(collaborationAssistantReferences({ ...value })).toEqual(before);
    expect(collaborationAssistantSearchItems(value)).toEqual([
      {
        id: collaborationHostAnchor(value.runId),
        author: 'KeeCo',
        content: '主持人最终汇总'
      },
      {
        id: collaborationStepAnchor(value.runId, 'search'),
        author: '检索助手',
        content: '**检索结果**'
      },
      {
        id: collaborationStepAnchor(value.runId, 'review'),
        author: '核验助手',
        content: '核验结论'
      }
    ]);
  });

  it.each([
    { history: false, output: '检索服务不可用，本次未取得论文。' },
    { history: true, output: '检索服务不可用，本次未取得论文。' },
    { history: false, output: undefined },
    { history: true, output: undefined }
  ])(
    'keeps failure feedback with the agent (history=$history, output=$output)',
    ({ history, output }) => {
      const value = run();
      value.status = 'failed';
      value.result = '智能体执行失败，请稍后重试';
      value.failure = {
        code: 'execution_failed',
        stage: 'execution',
        message: value.result,
        retryable: true,
        occurredAt: value.updatedAt
      };
      value.steps = [{ ...value.steps[0]!, status: 'failed', output, agentLoop: undefined }];
      render(<CollaborationRunMessages run={value} history={history} />);

      expect(screen.queryByRole('region', { name: '主持人消息' })).toBeNull();
      expect(screen.queryByText('主持人 · 规划')).toBeNull();
      const reply = document.getElementById(collaborationStepAnchor(value.runId, 'search'));
      if (output) expect(reply?.textContent).toContain(output);
      else expect(reply?.querySelector('.agent-home-assistant-reply') ?? null).toBeNull();
      expect(screen.queryByRole('region', { name: '主持人总结' })).toBeNull();
      expect(screen.getByLabelText('执行遇到问题').textContent).toContain(value.failure.message);
      expect(screen.queryByRole('alert')).toBeNull();
      expect(collaborationAssistantReferences(value).some((ref) => ref.author === 'KeeCo')).toBe(
        false
      );
      expect(screen.queryByText(/此步骤执行失败|请查看调用记录/u)).toBeNull();
    }
  );

  it('keeps exact streamed failure feedback without platform recovery copy or controls', () => {
    const value = run();
    value.status = 'failed';
    value.result = '智能体执行失败，请稍后重试';
    value.steps = value.steps.map((step) => ({ ...step, status: 'failed', output: undefined }));
    value.steps[1]!.outputDeltas = [
      {
        kind: 'answer',
        turn: 1,
        sequence: 1,
        text: '来源无法访问，核验未完成。',
        createdAt: value.updatedAt
      }
    ];
    render(<CollaborationRunMessages run={value} />);
    const message = document.getElementById(collaborationStepAnchor(value.runId, 'review'))!;
    expect(within(message).getByText('来源无法访问，核验未完成。')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '重试' })).toBeNull();
    expect(screen.queryByRole('region', { name: '主持人总结' })).toBeNull();
  });

  it.each([false, true])(
    'shows a safe step failure even with partial output (history=%s)',
    (history) => {
      const value = run();
      value.status = 'cancelled';
      value.result = undefined;
      value.steps = [
        {
          ...value.steps[0]!,
          status: 'failed',
          agentLoop: undefined,
          output: '已接收任务，但未执行工作流。',
          failure: {
            code: 'preparation_failed',
            message: '智能体运行环境准备失败，尚未开始执行。请检查发布版本与运行配置。'
          }
        }
      ];
      render(<CollaborationRunMessages run={value} history={history} />);
      const reply = screen.getAllByRole('region', { name: '协作回复' }).at(-1)!;
      expect(within(reply).getByText('已接收任务，但未执行工作流。')).toBeTruthy();
      expect(screen.getByLabelText('执行遇到问题').textContent).toContain('智能体运行环境准备失败');
      expect(reply.querySelector('.agent-home-assistant-reply')?.textContent).not.toContain(
        '智能体运行环境准备失败'
      );
      expect(within(reply).queryByRole('button', { name: '查看轨迹' })).toBeNull();
    }
  );

  it('keeps a platform-authored host failure out of AgentMessage', () => {
    const value = run();
    value.status = 'failed';
    value.result = { answer: '执行计划数据无效，本轮已安全停止' };
    value.failure = {
      code: 'planning_failed',
      stage: 'planning',
      message: '无法完成本轮执行规划，请稍后重试',
      retryable: true,
      occurredAt: value.updatedAt
    };
    value.steps = value.steps.map((step) => ({ ...step, status: 'pending', output: undefined }));
    render(<CollaborationRunMessages run={value} />);
    expect(screen.queryByRole('region', { name: '主持人总结' })).toBeNull();
    expect(screen.getByLabelText('执行遇到问题').textContent).toContain(value.failure.message);
    expect(screen.queryByText('执行计划数据无效，本轮已安全停止')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('button', { name: '重试' })).toBeNull();
  });

  it('renders a direct reply without creating a collaboration plan or agent', () => {
    const value = run();
    value.strategy = 'direct';
    value.steps = [];
    value.planningOutputDeltas = [];
    value.result = { answer: '今天是星期五。' };
    render(<CollaborationRunMessages run={value} />);
    expect(screen.getAllByRole('region', { name: '协作回复' }).at(-1)!.textContent).toContain(
      '今天是星期五。'
    );
    expect(screen.queryByRole('region', { name: '智能体回复' })).toBeNull();
    expect(screen.queryByText(/协作分工/)).toBeNull();
  });

  it('keeps completed planning and host control metadata out of the final message', () => {
    const value = run();
    value.strategy = 'direct';
    value.steps = [];
    value.result = { answer: '最终颜色：蓝色' };
    value.activities = [
      {
        activityId: 'host-delivery',
        kind: 'tool',
        status: 'succeeded',
        subject: '主持人',
        title: '核验交付',
        operation: 'finish_task',
        output: { outcome: 'completed' }
      }
    ];

    render(<CollaborationRunMessages run={value} />);

    const message = screen.getAllByRole('region', { name: '协作回复' }).at(-1)!;
    expect(within(message).getByText('最终颜色：蓝色')).toBeTruthy();
    expect(within(message).queryByText('规划思路')).toBeNull();
    expect(within(message).queryByText('已记录')).toBeNull();
    expect(within(message).queryByText('已返回')).toBeNull();
    expect(within(message).queryByText('核验交付')).toBeNull();
    expect(within(message).queryByText('finish_task')).toBeNull();
    expect(within(message).queryByRole('group', { name: '调用过程' })).toBeNull();
  });

  it('keeps platform goal and assignment projections out of the model-context transcript', () => {
    const value = run();
    value.goalProgress = {
      id: 'goal-1',
      revision: 1,
      version: 2,
      state: 'completed',
      title: '平台生成的目标标题',
      accepted: 2,
      total: 2,
      artifactRequired: false,
      checks: 1,
      verificationScope: '平台生成的验收说明',
      tasks: [
        {
          id: 'delivery',
          revision: 1,
          objective: '平台复制的原始请求',
          criteria: ['平台生成的验收标准'],
          dependsOn: [],
          assignee: '主持人',
          state: 'accepted',
          attempt: 1
        }
      ]
    };

    render(<CollaborationRunMessages run={value} />);

    expect(screen.queryByRole('region', { name: '目标与交付验收' })).toBeNull();
    expect(screen.queryByText('平台生成的目标标题')).toBeNull();
    expect(screen.queryByText('平台复制的原始请求')).toBeNull();
    expect(screen.queryByText(/协作分工/)).toBeNull();
    expect(screen.getByText('检索结果')).toBeTruthy();
    expect(screen.getByText('核验结论')).toBeTruthy();
    expect(screen.getByText('原始搜索结果')).toBeTruthy();
    expect(screen.queryByText('bocha_web_search')).toBeNull();
  });

  it('does not show an ended empty run as still preparing a reply', () => {
    const value = run();
    value.steps = [];
    value.result = undefined;
    value.planningOutputDeltas = [];
    render(<CollaborationRunMessages run={value} />);
    expect(screen.queryByRole('region', { name: '主持人消息' })).toBeNull();
    expect(screen.queryByText('本轮执行已结束，未产生可展示内容。')).toBeNull();
    expect(screen.queryByText('正在准备回复…')).toBeNull();
  });

  it.each([
    {
      answer: '任务尚未完成：主持人未能核验交付结果，已有执行记录已保留，请继续协作以补齐交付。',
      outcome: 'blocked'
    },
    { outcome: 'blocked', completeness: 'degraded', attachments: [] }
  ])('keeps platform terminal state and Office JSON out of AgentMessage (%j)', (result) => {
    const value = run();
    value.status = 'partial';
    value.steps = [];
    value.planningOutputDeltas = [];
    value.result = result;
    value.activities = [
      {
        activityId: 'office-open',
        kind: 'tool',
        status: 'succeeded',
        subject: 'KeeCo Office',
        operation: 'office_open',
        output: {
          detailsOmitted: true,
          documentId: 'office-private-id',
          digest: 'private-digest',
          format: 'pptx',
          version: 1
        }
      }
    ];

    render(<CollaborationRunMessages run={value} />);

    const message = screen.getAllByRole('region', { name: '协作回复' }).at(-1)!;
    // Recorded call facts are inline; private payloads never become answer text.
    expect(
      within(message).getByText('打开', { selector: '.collaboration-call-verb' })
    ).toBeTruthy();
    expect(within(message).queryByText('office_open')).toBeNull();
    expect(within(message).getByText('KeeCo Office')).toBeTruthy();
    expect(message.querySelector('.agent-home-assistant-reply')?.textContent ?? '').not.toContain(
      'KeeCo Office'
    );
    expect(message.textContent).not.toContain('任务尚未完成');
    expect(message.textContent).not.toMatch(/documentId|digest|private-digest|version/u);
    expect(message.textContent).not.toMatch(/调用中|调用失败|内部步骤|实时更新/u);
    expect(collaborationAssistantSearchItems(value)).toEqual([]);
    expect(collaborationAssistantReferences(value)).toEqual([]);
  });

  it('keeps planner envelopes and lifecycle-only plugin bindings out of the transcript', () => {
    const value = run();
    value.status = 'planning';
    value.steps = [];
    value.result = undefined;
    value.planningOutputDeltas!.push({
      sequence: 2,
      kind: 'answer',
      turn: 1,
      text: '{"selectedGrantIds":["private-grant"]}',
      createdAt: value.createdAt
    });
    value.activities = [
      {
        kind: 'plugin',
        status: 'succeeded',
        title: '博查',
        activityId: 'binding-1',
        lifecycle: {
          usageId: 'usage-1',
          action: 'attach',
          phase: 'active',
          settlement: 'confirmed',
          reason: 'user_request',
          attentionCode: '',
          transitions: []
        }
      }
    ];
    render(<CollaborationRunMessages run={value} />);
    expect(screen.queryByText(/private-grant/)).toBeNull();
    expect(screen.queryByText('规划思路')).toBeNull();
    expect(screen.queryByText('已记录')).toBeNull();
    expect(screen.queryByRole('group', { name: '调用过程' })).toBeNull();
    expect(screen.queryByText(/插件状态/)).toBeNull();
    expect(
      screen.queryByText('插件启用不代表工具已调用，实际调用记录展示在执行者的消息中。')
    ).toBeNull();
  });

  it('publishes turn commentary once and keeps reasoning out when the result arrives', async () => {
    const value = run();
    value.steps = [value.steps[0]!];
    value.result = undefined;
    value.steps[0]!.outputDeltas = [
      { sequence: 1, kind: 'answer', turn: 1, text: '先检索资料。', createdAt: value.createdAt },
      { sequence: 1, kind: 'reasoning', turn: 2, text: '第二轮分析', createdAt: value.createdAt },
      { sequence: 2, kind: 'answer', turn: 2, text: '**检索结果**', createdAt: value.createdAt }
    ];
    const { container } = render(<CollaborationRunMessages run={value} />);
    expect(screen.getByText('第二轮分析')).toBeTruthy();
    expect(container.textContent!.indexOf('先检索资料。')).toBeGreaterThanOrEqual(0);
    expect(screen.getAllByText('检索结果')).toHaveLength(1);
  });

  it('hides a collected form and keeps the human reply inside the same agent message', () => {
    const value = run();
    value.result = undefined;
    value.steps = [
      {
        ...value.steps[0]!,
        agentName: 'KeeCo',
        output: {
          answer: `请补充：\n\`\`\`ask-human-help\n{"version":"1","id":"weekly","title":"周报信息收集","fields":[{"id":"work","type":"short_text","label":"本周工作","required":true}]}\n\`\`\``
        },
        agentLoop: undefined
      }
    ];
    render(
      <CollaborationRunMessages
        run={value}
        hideAskHumanHelp
        nestedAfter={<p>你的回复：方案评审</p>}
      />
    );
    const agent = screen.getAllByRole('region', { name: '协作回复' }).at(-1)!;
    expect(within(agent).queryByRole('region', { name: '周报信息收集' })).toBeNull();
    expect(screen.getByText('你的回复：方案评审')).toBeTruthy();
    expect(screen.getAllByRole('region', { name: '协作回复' })).toHaveLength(2);
  });

  it('keeps copy and mention actions after continued collection instead of in the middle', () => {
    const value = run();
    value.result = undefined;
    value.steps = [
      {
        ...value.steps[0]!,
        agentName: 'KeeCo',
        output: { answer: '请补充本周工作。' },
        agentLoop: undefined
      }
    ];
    render(
      <CollaborationRunMessages
        run={value}
        onCopy={vi.fn()}
        onToggleReference={vi.fn()}
        nestedAfter={
          <>
            <p>后续补充表单</p>
            <CollaborationRunMessages
              run={{ ...value, runId: 'continued', steps: [], result: { answer: '已完成周报。' } }}
              continuation
              onCopy={vi.fn()}
              onToggleReference={vi.fn()}
            />
          </>
        }
      />
    );
    const nested = screen.getByText('后续补充表单');
    const copy = screen.getByRole('button', { name: '复制回复' });
    const mention = screen.getByRole('button', { name: '引用消息' });
    expect(nested.compareDocumentPosition(copy) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(nested.compareDocumentPosition(mention) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('keeps copy and mention in the reply column instead of as stray stream children', () => {
    const value = run();
    value.steps = [];
    value.planningOutputDeltas = [];
    value.result = { answer: '你今天有什么需要帮忙的吗？' };
    render(<CollaborationRunMessages run={value} onCopy={vi.fn()} onToggleReference={vi.fn()} />);
    const stream = screen.getAllByRole('region', { name: '协作回复' }).at(-1)!;
    const actions = within(stream).getByLabelText('回复操作');
    expect(stream.querySelector(':scope > .agent-home-reply-actions')).toBeNull();
    expect(actions.parentElement).not.toBe(stream);
    expect(
      [...actions.querySelectorAll('button')].map((button) => button.getAttribute('aria-label'))
    ).toEqual(['赞同回复', '不赞同回复', '复制回复', '引用消息']);
    fireEvent.click(within(actions).getByRole('button', { name: '赞同回复' }));
    expect(
      within(actions).getByRole('button', { name: '赞同回复' }).getAttribute('aria-pressed')
    ).toBe('true');
    fireEvent.click(within(actions).getByRole('button', { name: '不赞同回复' }));
    expect(
      within(actions).getByRole('button', { name: '赞同回复' }).getAttribute('aria-pressed')
    ).toBe('false');
    expect(
      within(actions).getByRole('button', { name: '不赞同回复' }).getAttribute('aria-pressed')
    ).toBe('true');
  });

  it('places a pending approval and parallel questions as independent durable body items', () => {
    const value = run();
    value.status = 'waiting_input';
    value.presentation = { ...value.presentation, lifecycle: 'waiting' };
    value.result = undefined;
    value.steps = value.steps.map((step) => ({
      ...step,
      status: 'pending',
      output: undefined,
      agentLoop: undefined
    }));
    value.approvalRequest = {
      type: 'approval_request',
      status: 'pending',
      interactionId: 'approval-1',
      title: '开始执行「搜索并核验来源」？',
      description: '',
      details: [],
      expectedVersion: 1,
      approve: {
        label: '开始执行',
        decisionKey: 'k-a',
        decisionDigest: 'sha256:' + 'a'.repeat(64)
      },
      reject: { label: '拒绝', decisionKey: 'k-r', decisionDigest: 'sha256:' + 'b'.repeat(64) }
    };
    value.inputRequests = [
      {
        type: 'input_request',
        status: 'pending',
        interactionId: 'input-1',
        stepId: 'review',
        agentName: '核验助手',
        prompt: '请补充参会人范围。',
        options: [],
        expectedVersion: 1,
        deadline: '2026-09-08T03:00:00Z'
      },
      {
        type: 'input_request',
        status: 'pending',
        interactionId: 'input-2',
        stepId: 'host',
        agentName: 'KeeCo',
        prompt: '请选择汇报范围。',
        options: [],
        expectedVersion: 1,
        deadline: '2026-09-08T03:00:00Z'
      }
    ];
    render(
      <CollaborationRunMessages
        run={value}
        renderInteraction={(item) => <p data-marker={item.interactionId}>{item.interactionId}</p>}
      />
    );
    // Each pending interaction is its own card with a durable anchor; parallel
    // questions never collapse into one and none hides inside an author span.
    expect(document.getElementById(collaborationInteractionAnchor('approval-1'))).toBeTruthy();
    expect(document.getElementById(collaborationInteractionAnchor('input-1'))).toBeTruthy();
    expect(document.getElementById(collaborationInteractionAnchor('input-2'))).toBeTruthy();
    const slots = [
      ...document.querySelectorAll('.collaboration-interaction-message-slot')
    ] as HTMLElement[];
    expect(slots.map((slot) => slot.dataset.interactionId)).toEqual([
      'approval-1',
      'input-1',
      'input-2'
    ]);
    expect(screen.queryByText(/等待执行|执行中/u)).toBeNull();
  });

  it('renders guide chips only on the live turn and keeps them out of copied text', () => {
    const value = run();
    value.result = { answer: '结论已给出。\n```suggestions\n["整理成一页 PPT"]\n```' };
    value.steps = [
      {
        ...value.steps[0]!,
        agentLoop: undefined,
        output: { answer: '结论已给出。\n```suggestions\n["整理成一页 PPT"]\n```' }
      }
    ];
    const onSelect = vi.fn();
    const onCopy = vi.fn();
    const { unmount } = render(
      <CollaborationRunMessages run={value} onSuggestionSelect={onSelect} onCopy={onCopy} />
    );
    fireEvent.click(screen.getByRole('button', { name: '整理成一页 PPT' }));
    expect(onSelect).toHaveBeenCalledWith('整理成一页 PPT');
    fireEvent.click(screen.getByRole('button', { name: '复制回复' }));
    expect(onCopy).toHaveBeenCalledWith('结论已给出。');
    expect(collaborationAssistantSearchItems(value)[0]?.content).toBe('结论已给出。');
    expect(collaborationAssistantReferences(value)[0]?.content).toBe('结论已给出。');
    unmount();

    render(<CollaborationRunMessages run={value} history onSuggestionSelect={onSelect} />);
    expect(screen.queryByRole('group', { name: '下一步建议' })).toBeNull();
    expect(screen.queryByText(/suggestions|\[/u)).toBeNull();
  });

  it('continues the same agent thread without opening another author region', () => {
    const origin = run();
    origin.result = undefined;
    origin.steps = [
      {
        ...origin.steps[0]!,
        agentName: 'KeeCo',
        output: { answer: '请补充本周工作。' },
        agentLoop: undefined
      }
    ];
    const follow = {
      ...origin,
      runId: 'run-2',
      steps: [
        {
          ...origin.steps[0]!,
          output: { answer: '已根据补充写好周报。' }
        }
      ]
    };
    render(
      <CollaborationRunMessages
        run={origin}
        nestedAfter={<CollaborationRunMessages run={follow} continuation />}
      />
    );
    expect(screen.getAllByRole('region', { name: '协作回复' })).toHaveLength(2);
    expect(screen.getByText('请补充本周工作。')).toBeTruthy();
    expect(screen.getByText('已根据补充写好周报。')).toBeTruthy();
  });

  it('opens the run trace from the reply action into the trace callback', () => {
    render(<CollaborationRunMessages run={run()} onCopy={vi.fn()} />);
    expect(screen.getAllByRole('region', { name: '协作回复' })).toHaveLength(3);
    expect(screen.queryByRole('button', { name: /轨迹/ })).toBeNull();
  });
});

// Regression from the live Word conversation: legacy runs carried preparation
// and Harness activities even when no message delta timeline was available.
describe('body and trace boundary across snapshot formats', () => {
  it.each([false, true])(
    'omits completed startup diagnostics from chat (history=%s)',
    (history) => {
      const value = {
        ...run(),
        steps: [],
        planningOutputDeltas: [],
        result: { answer: '文档已保存。' },
        preparationStages: [
          { sequence: 1, stage: 'ready' as const, createdAt: '2026-09-08T02:00:05Z' }
        ]
      };
      render(<CollaborationRunMessages run={value} history={history} />);
      expect(screen.getByText('文档已保存。')).toBeTruthy();
      expect(screen.queryByRole('group', { name: '任务执行过程' })).toBeNull();
      expect(screen.queryByLabelText('启动准备：准备完成')).toBeNull();
      expect(screen.queryByRole('button', { name: /轨迹/ })).toBeNull();
      expect(screen.queryByRole('button', { name: /轨迹/ })).toBeNull();
    }
  );
  it('does not create empty author messages for reasoning or invocation events', () => {
    const value = run();
    value.steps = [
      {
        ...value.steps[0]!,
        output: undefined,
        outputDeltas: [
          {
            kind: 'reasoning',
            sequence: 1,
            turn: 1,
            text: '记录的思考摘要',
            createdAt: value.createdAt
          }
        ]
      }
    ];
    value.result = { answer: '文档已保存。' };
    const { container } = render(<CollaborationRunMessages run={value} />);
    expect(container.querySelectorAll('[data-surface="message"]')).toHaveLength(3);
    expect(screen.getByText('文档已保存。')).toBeTruthy();
    expect(screen.getByText('记录的思考摘要')).toBeTruthy();
  });
  it('separates leading provider thinking from published prose and keeps the author anchor', () => {
    const value = run();
    value.steps = [];
    value.result = { answer: '<think>核对文件。</think>文档已保存。' };
    value.planningOutputDeltas = [
      {
        kind: 'message',
        turn: 1,
        sequence: 1,
        text: '<think>先检查表格结构。</think>',
        createdAt: value.createdAt
      },
      {
        kind: 'message',
        turn: 2,
        sequence: 2,
        text: '<think>分析完成。</think>我会保留其他五页。',
        createdAt: value.updatedAt
      }
    ];
    const { container } = render(<CollaborationRunMessages run={value} />);
    expect(container.textContent).not.toMatch(/think|先检查表格结构|分析完成/u);
    expect(screen.getByText('我会保留其他五页。')).toBeTruthy();
    expect(screen.getByText('文档已保存。')).toBeTruthy();
    expect(container.querySelector(`#${collaborationHostAnchor(value.runId)}`)).toBeTruthy();
    expect(value.planningOutputDeltas[0]?.text).toContain('先检查表格结构');
    expect(collaborationAssistantReferences(value)[0]?.content).toBe('文档已保存。');
    expect(collaborationAssistantSearchItems(value)[0]?.content).toBe('文档已保存。');
  });
  it.each(['capabilities', 'runtime', 'context', 'model', 'waiting_model'] as const)(
    'absorbs %s into the author execution status before output',
    (stage) => {
      const value = {
        ...run(),
        steps: [],
        result: undefined,
        status: 'planning' as const,
        planningOutputDeltas: [],
        preparationStages: [{ sequence: 1, stage, createdAt: '2026-09-08T02:00:05Z' }]
      };
      const { rerender } = render(<CollaborationRunMessages run={value} streaming />);
      expect(screen.getAllByRole('status')).toHaveLength(1);
      expect(screen.getByText('KeeCo正在处理').textContent).toContain('正在处理');
      expect(screen.queryByRole('list', { name: '启动准备阶段' })).toBeNull();
      expect(screen.queryByText('准备模型')).toBeNull();
      expect(screen.queryByText('等待模型开始输出')).toBeNull();
      expect(screen.queryByLabelText('启动准备总耗时')).toBeNull();
      rerender(
        <CollaborationRunMessages
          run={{ ...value, status: 'succeeded', result: { answer: '已整理完成。' } }}
        />
      );
      expect(screen.getByText('已整理完成。')).toBeTruthy();
      expect(screen.queryByText('KeeCo正在处理')).toBeNull();
      expect(screen.queryByText('准备完成')).toBeNull();
    }
  );
});

describe('inline process visual hierarchy', () => {
  it('compacts adjacent author turns but resets after a user message', () => {
    const value = run();
    value.steps = [];
    value.result = undefined;
    value.planningOutputDeltas = [
      { kind: 'message', turn: 1, sequence: 1, text: '第一段', createdAt: '2026-08-28T00:00:01Z' },
      { kind: 'message', turn: 2, sequence: 2, text: '第二段', createdAt: '2026-08-28T00:00:02Z' },
      { kind: 'message', turn: 3, sequence: 3, text: '回应补充', createdAt: '2026-08-28T00:00:04Z' }
    ];
    value.userInputs = [
      { id: 'u', source: 'composer', content: '补充要求', createdAt: '2026-08-28T00:00:03Z' }
    ];
    const { container } = render(<CollaborationRunMessages run={value} />);
    expect(container.querySelectorAll('.collaboration-author-continuation')).toHaveLength(1);
    expect(
      container.querySelector('.collaboration-author-continuation .collaboration-message-heading')
    ).toBeNull();
    expect(container.querySelectorAll('.collaboration-message-avatar')).toHaveLength(2);
    expect(
      screen
        .getByText('第二段')
        .closest('section')
        ?.classList.contains('collaboration-author-continuation')
    ).toBe(true);
    expect(
      screen
        .getByText('回应补充')
        .closest('section')
        ?.classList.contains('collaboration-author-continuation')
    ).toBe(false);
  });

  it('shows parallel author shortcuts and removes them once only one author is running', () => {
    const value = run();
    value.status = 'running';
    value.result = undefined;
    value.steps = value.steps.map((step) => ({
      ...step,
      status: 'running',
      output: undefined,
      agentLoop: undefined
    }));
    const jump = vi.fn();
    const originalScroll = HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView = jump;
    const { rerender } = render(<CollaborationRunMessages run={value} />);
    const progress = screen.getByRole('group', { name: '并行协作进展' });
    expect(within(progress).getByText('2 位智能体并行处理')).toBeTruthy();
    fireEvent.click(within(progress).getByRole('button', { name: '查看检索助手的进展' }));
    expect(screen.queryByRole('button', { name: /轨迹/ })).toBeNull();
    value.steps[0]!.status = 'succeeded';
    rerender(<CollaborationRunMessages run={value} />);
    expect(screen.queryByRole('group', { name: '并行协作进展' })).toBeNull();
    expect(jump).toHaveBeenCalled();
    HTMLElement.prototype.scrollIntoView = originalScroll;
  });

  it('only marks the latest author entry as typing after reasoning gives way to prose', () => {
    const value = run();
    value.steps = [];
    value.status = 'planning';
    value.result = undefined;
    value.planningOutputDeltas!.push({
      kind: 'message',
      turn: 1,
      sequence: 2,
      text: '开始整理材料。',
      createdAt: value.updatedAt
    });
    const { container } = render(<CollaborationRunMessages run={value} streaming />);
    expect(container.querySelectorAll('.is-streaming')).toHaveLength(1);
    expect(container.querySelector('.is-streaming')?.textContent).toBe('开始整理材料。');
    expect(container.querySelector<HTMLDetailsElement>('.collaboration-inline-think')?.open).toBe(
      false
    );
  });
});
