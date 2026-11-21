import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { withSessionProcess } from '@keeco/session/process-projection';
import type { SessionItemView } from './types';
import { initialSessionViewState, type SessionViewState } from './sessionReducer';
import SessionTimeline from './SessionTimeline';
import { revealHighlightSource } from './highlightsShared';

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const record = (
  id: string,
  kind: SessionItemView['kind'],
  payload: Record<string, unknown>,
  sessionId = 'session'
) =>
  withSessionProcess({
    itemId: id,
    sessionId,
    kind,
    parentItemId: null,
    revision: 1,
    throughCursor: '1',
    audience: 'members',
    payload
  });
const snapshot = (items: SessionItemView[]): SessionViewState => ({
  ...initialSessionViewState,
  status: 'ready',
  connection: 'live',
  items: Object.fromEntries(items.map((item) => [item.itemId, item])),
  itemOrder: items.map((item) => item.itemId)
});
const props = { draft: false, onSurfaceApplied: vi.fn() };
const hidden = (text: string) => screen.getByText(text).closest('[hidden]') !== null;
const turnButton = () => document.querySelector<HTMLButtonElement>('[data-turn-process]')!;

function records(provider: 'DSH' | 'Codex', sessionId = 'session') {
  const origin =
    provider === 'DSH'
      ? { runId: 'run' }
      : {
          historical: true,
          observation: 'current',
          externalActivity: { provider: 'codex', threadId: 'thread', turnId: 'turn' }
        };
  return [
    record(
      'progress',
      'agent_message',
      { ...origin, phase: 'commentary', text: '先核对来源', status: 'succeeded' },
      sessionId
    ),
    record('tool', 'call', { ...origin, tool: 'files.read', status: 'succeeded' }, sessionId),
    record(
      'reply',
      'agent_message',
      {
        ...origin,
        ...(provider === 'Codex' ? { phase: 'final_answer' } : {}),
        text: '两份记录一致',
        status: 'succeeded'
      },
      sessionId
    ),
    record(
      'finish',
      'notice',
      {
        ...origin,
        ...(provider === 'DSH'
          ? { lastEventType: 'run.settled', resultItemId: 'reply' }
          : { externalTurn: true }),
        status: 'succeeded'
      },
      sessionId
    )
  ];
}

it.each(['DSH', 'Codex'] as const)(
  '%s folds the complete work on settlement while leaving only the designated final reply visible',
  (provider) => {
    const items = records(provider);
    const view = render(
      <SessionTimeline
        {...props}
        state={snapshot([
          ...items.slice(0, -1),
          record('finish', 'notice', { ...(items[3]!.payload as object), status: 'running' })
        ])}
      />
    );
    const progressNode = screen.getByText('先核对来源');
    const answerNode = screen.getByText('两份记录一致');
    expect(hidden('先核对来源')).toBe(false);
    view.rerender(<SessionTimeline {...props} state={snapshot(items)} />);
    expect(hidden('先核对来源')).toBe(true);
    expect(hidden('两份记录一致')).toBe(false);
    const toggle = turnButton();
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(toggle);
    expect(hidden('先核对来源')).toBe(false);
    expect(hidden('两份记录一致')).toBe(false);
    expect(screen.getByText('先核对来源')).toBe(progressNode);
    expect(screen.getByText('两份记录一致')).toBe(answerNode);
    expect(document.activeElement).toBe(toggle);
    view.unmount();
    const reload = render(<SessionTimeline {...props} state={snapshot(items)} />);
    expect(turnButton().getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(turnButton());
    expect(hidden('先核对来源')).toBe(true);
    expect(hidden('两份记录一致')).toBe(false);
    // A separate session does not inherit this turn's explicit reading choice.
    reload.rerender(
      <SessionTimeline {...props} sessionKey="other" state={snapshot(records(provider, 'other'))} />
    );
    expect(turnButton().getAttribute('aria-expanded')).toBe('false');
    expect(hidden('两份记录一致')).toBe(false);
  }
);

it('folds text-only progress and answered questions, preserving their order when reopened', () => {
  const items = records('DSH').filter((item) => item.kind !== 'call');
  items.splice(
    1,
    0,
    record('question', 'question', {
      askedByRun: 'run',
      question: '选择哪个范围？',
      status: 'answered',
      answer: '全部记录'
    })
  );
  render(<SessionTimeline {...props} state={snapshot(items)} />);
  expect(hidden('先核对来源')).toBe(true);
  expect(screen.getByLabelText('问题与回答').closest('[hidden]')).not.toBeNull();
  fireEvent.click(turnButton());
  expect(screen.getByLabelText('问题与回答').closest('[hidden]')).toBeNull();
  expect(
    screen.getByText('先核对来源').compareDocumentPosition(screen.getByLabelText('问题与回答')) &
      Node.DOCUMENT_POSITION_FOLLOWING
  ).toBeTruthy();
  expect(hidden('两份记录一致')).toBe(false);
});

it.each(['failed', 'canceled', 'unknown'])(
  'keeps unsuccessful or uncertain work readable (%s)',
  (status) => {
    const items = records('DSH');
    items[3] = record('finish', 'notice', {
      runId: 'run',
      lastEventType: 'run.settled',
      resultItemId: 'reply',
      status
    });
    render(<SessionTimeline {...props} state={snapshot(items)} />);
    expect(hidden('先核对来源')).toBe(false);
    expect(hidden('两份记录一致')).toBe(false);
    expect(turnButton()?.getAttribute('aria-expanded')).not.toBe('false');
  }
);

it('does not automatically hide prose when no final reply was identified', () => {
  const items = records('DSH').filter((item) => item.itemId !== 'reply');
  items[2] = record('finish', 'notice', {
    runId: 'run',
    lastEventType: 'run.settled',
    status: 'succeeded'
  });
  render(<SessionTimeline {...props} state={snapshot(items)} />);
  expect(hidden('先核对来源')).toBe(false);
});

it('reveals a folded intermediate message before following its permanent source link', () => {
  vi.stubGlobal('CSS', { escape: (value: string) => value });
  render(<SessionTimeline {...props} state={snapshot(records('DSH'))} />);
  const message = screen.getByText('先核对来源').closest<HTMLElement>('[data-item-id]')!;
  const scroll = vi.fn();
  message.scrollIntoView = scroll;
  expect(hidden('先核对来源')).toBe(true);
  expect(revealHighlightSource('progress')).toBe(true);
  expect(hidden('先核对来源')).toBe(false);
  expect(hidden('两份记录一致')).toBe(false);
  expect(scroll).toHaveBeenCalledWith({ block: 'center', behavior: 'smooth' });
});

it('folds a final reply’s reasoning even when it is the only process content', () => {
  const items = [
    record('reply', 'agent_message', {
      runId: 'run',
      text: '核对完成',
      reasoningSummary: '已核对来源。',
      status: 'succeeded'
    }),
    record('finish', 'notice', {
      runId: 'run',
      lastEventType: 'run.settled',
      resultItemId: 'reply',
      status: 'succeeded'
    })
  ];
  const view = render(<SessionTimeline {...props} state={snapshot(items)} />);
  const answer = screen.getByText('核对完成');
  const reasoning = view.container.querySelector('.sess-reasoning')!;
  expect(turnButton().getAttribute('aria-expanded')).toBe('false');
  expect(reasoning.closest('[data-turn-process-answer]')).not.toBeNull();
  expect(hidden('核对完成')).toBe(false);
  fireEvent.click(turnButton());
  expect(reasoning.closest('[data-turn-process-answer]')).toBeNull();
  expect(screen.getByText('核对完成')).toBe(answer);
  fireEvent.click(screen.getByRole('button', { name: '思考过程' }));
  expect(screen.getByText('已核对来源。', { selector: 'p' })).toBeTruthy();
  fireEvent.click(turnButton());
  expect(reasoning.closest('[data-turn-process-answer]')).not.toBeNull();
  fireEvent.click(turnButton());
  expect(screen.getByRole('button', { name: '思考过程' }).getAttribute('aria-expanded')).toBe(
    'true'
  );
});
