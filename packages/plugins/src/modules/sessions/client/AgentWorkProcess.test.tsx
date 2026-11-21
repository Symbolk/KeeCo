import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup } from '@testing-library/react';
import { AgentWorkProcess } from './AgentWorkProcess';

afterEach(cleanup);

describe('AgentWorkProcess', () => {
  it('keeps the conversation primary and reveals only user-readable work details', () => {
    render(
      <AgentWorkProcess
        steps={[
          {
            id: 'reasoning',
            kind: 'reasoning',
            title: '梳理回答思路',
            status: 'done'
          },
          {
            id: 'memory',
            kind: 'memory',
            title: '回忆相关内容',
            detail: '已参考与当前问题相关的历史内容',
            status: 'done',
            durationMs: 420
          },
          {
            id: 'skill',
            kind: 'skill_call',
            title: '整理月度进展',
            detail: '已使用周报整理技能',
            status: 'done'
          },
          {
            id: 'tool',
            kind: 'tool_call',
            title: '查询项目任务',
            status: 'done',
            durationMs: 860
          }
        ]}
      />
    );

    expect(screen.getByText('本次工作')).toBeTruthy();
    expect(screen.getByText('已完成：梳理回答思路、回忆相关内容、整理月度进展等')).toBeTruthy();
    expect(screen.queryByText('PRIVATE_CHAIN_OF_THOUGHT')).toBeNull();
    expect(screen.queryByText(/tenant-secret|recall_context|session_id/)).toBeNull();

    fireEvent.click(screen.getByText('本次工作'));

    expect(screen.getByText('梳理回答思路')).toBeTruthy();
    expect(screen.getByText('回忆相关内容')).toBeTruthy();
    expect(screen.getByText('整理月度进展')).toBeTruthy();
    expect(screen.getByText('查询项目任务')).toBeTruthy();
    expect(screen.getByText('已参考与当前问题相关的历史内容')).toBeTruthy();
    expect(screen.queryByText('PRIVATE_CHAIN_OF_THOUGHT')).toBeNull();
    expect(screen.queryByText(/tenant-secret|recall_context|session_id/)).toBeNull();
  });

  it('uses one natural sentence while work is still in progress', () => {
    const { container } = render(
      <AgentWorkProcess
        active
        steps={[
          {
            id: 'memory',
            kind: 'memory',
            title: '回忆相关内容',
            status: 'running'
          }
        ]}
      />
    );

    expect(screen.getByText('正在回忆相关内容')).toBeTruthy();
    expect(container.querySelector('details')?.hasAttribute('open')).toBe(true);
    expect(screen.getByText('已参考与当前问题相关的内容')).toBeTruthy();
    expect(screen.queryByText(/运行中|排队中|原子操作|调用链/)).toBeNull();
  });
});
