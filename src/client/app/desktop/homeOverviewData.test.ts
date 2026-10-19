import { describe, expect, it } from 'vitest';
import {
  homeExcerpt,
  homeResultLink,
  recentHomeResults,
  summarizeHomeThread
} from './homeOverviewData';
import type { SessionItemView, SessionSummary } from '../session/types';
const session: SessionSummary = {
  id: 'session-one',
  title: '产品介绍',
  lifecycle: 'open',
  revision: 1,
  mainRunId: null,
  createdAt: '2026-10-16T00:00:00Z',
  updatedAt: '2026-10-16T06:20:00Z'
};
const item = (kind: SessionItemView['kind'], payload: unknown, seq: number): SessionItemView => ({
  kind,
  payload,
  itemId: `item-${seq}`,
  sessionId: session.id,
  parentItemId: null,
  revision: 1,
  throughCursor: String(seq),
  audience: 'members'
});
describe('home progress from authoritative session items', () => {
  it('shows the latest committed reply rather than an older title or reasoning', () => {
    const result = summarizeHomeThread(
      session,
      [
        item('agent_message', { text: '旧回复' }, 2),
        item(
          'agent_message',
          { text: '## 介绍稿准备好了\n已整理成一页介绍。', reasoning: '不该出现在首页' },
          10
        )
      ],
      0
    );
    expect(result.heading).toBe('产品介绍');
    expect(result.kind).toBe('conversation');
    expect(result.excerpt).toBe('介绍稿准备好了 已整理成一页介绍。');
  });
  it('counts only open questions and excludes stopped runs and resolved questions', () => {
    const result = summarizeHomeThread(
      session,
      [
        item(
          'question',
          { question: '先给谁看？', status: 'open', blocking: 'run', stopEpoch: 2 },
          8
        ),
        item('question', { question: '旧问题', blocking: 'run', stopEpoch: 1 }, 7),
        item('question', { status: 'answered' }, 6),
        item('question', { status: 'resolved' }, 5),
        item('question', { answered: true }, 4)
      ],
      2
    );
    expect(result.pending).toBe(1);
    expect(result.heading).toBe('先给谁看？');
    expect(
      summarizeHomeThread(
        { ...session, lifecycle: 'archived' },
        [item('question', { question: '已归档' }, 1)],
        0
      ).pending
    ).toBe(0);
  });
  it('deduplicates file revisions numerically even when older mirrors arrive late', () => {
    const result = summarizeHomeThread(
      session,
      [
        item('artifact_version', { resourceId: 'doc-1', versionRef: 'v10' }, 2),
        item('artifact_version', { resourceId: 'doc-1', versionRef: 'v9' }, 3)
      ],
      0
    );
    const second = summarizeHomeThread(
      { ...session, id: 'session-two', updatedAt: '2026-10-15T00:00:00Z' },
      [item('artifact_version', { resourceId: 'doc-1', versionRef: 'v8' }, 5)],
      0
    );
    const results = recentHomeResults([second, result]);
    expect(results).toHaveLength(1);
    expect(results[0].versionRef).toBe('v10');
    expect(homeResultLink(results[0])).toBe(
      '/session/session-one?highlightResource=doc-1&highlightVersion=v10'
    );
  });
  it('uses file facts instead of turning long assistant boilerplate into headlines', () => {
    const result = summarizeHomeThread(
      session,
      [
        item(
          'agent_message',
          {
            text: '已经写好了，文件为 随手写的一页.docx（A4 版面，1 页内容，6 个段落，约 200 字）。\n标题是十月的一个下午，正文是几段随手写的小短文。'
          },
          2
        ),
        item('artifact_version', { resourceId: 'doc', versionRef: 'v1' }, 3)
      ],
      0
    );
    expect(result.kind).toBe('result');
    expect(result.heading).toBe('');
    expect(result.excerpt).toBe('');
    expect(result.results).toHaveLength(1);
  });
  it('uses the human intent for a conversation and bounds long reply excerpts', () => {
    const result = summarizeHomeThread(
      session,
      [
        item('user_message', { text: '帮我理清下一季度的研发重点' }, 1),
        item('agent_message', { text: '这里有一份很长的回复，'.repeat(50) }, 2)
      ],
      0
    );
    expect(result.heading).toBe('帮我理清下一季度的研发重点');
    expect(result.excerpt.length).toBeLessThanOrEqual(84);
    expect(result.excerpt.endsWith('…')).toBe(true);
  });
  it('handles incomplete payloads without inventing completed work', () => {
    const result = summarizeHomeThread(
      session,
      [item('agent_message', null, 1), item('artifact_version', {}, 2)],
      0
    );
    expect(result.heading).toBe('');
    expect(result.kind).toBe('empty');
    expect(result.results).toEqual([]);
    expect(homeExcerpt('**说明** [资料](https://example.com)\n```js\nsecret\n```')).toBe(
      '说明 资料'
    );
  });
});
