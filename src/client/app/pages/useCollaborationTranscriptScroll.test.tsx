import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CollaborationRunView } from '@tlaic/shared/api';
import {
  collaborationTranscriptRevision,
  useCollaborationTranscriptScroll
} from './useCollaborationTranscriptScroll';

const observers: Array<{ callback: ResizeObserverCallback; targets: Set<Element> }> = [];
const mutationObservers: Array<{
  callback: MutationCallback;
  targets: Set<Node>;
  options?: MutationObserverInit;
}> = [];

beforeEach(() => {
  observers.length = 0;
  mutationObservers.length = 0;
  vi.stubGlobal(
    'ResizeObserver',
    class {
      targets = new Set<Element>();
      constructor(callback: ResizeObserverCallback) {
        observers.push({ callback, targets: this.targets });
      }
      observe(target: Element) {
        this.targets.add(target);
      }
      disconnect() {
        this.targets.clear();
      }
    }
  );
  vi.stubGlobal(
    'MutationObserver',
    class {
      targets = new Set<Node>();
      record: (typeof mutationObservers)[number];
      constructor(callback: MutationCallback) {
        this.record = { callback, targets: this.targets };
        mutationObservers.push(this.record);
      }
      observe(target: Node, options?: MutationObserverInit) {
        this.targets.add(target);
        this.record.options = options;
      }
      disconnect() {
        this.targets.clear();
      }
      takeRecords() {
        return [];
      }
    }
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function Transcript({
  id = 'collaboration-1',
  revision = 'first',
  hidden = false,
  historyKey = 'recent',
  onRender
}: {
  id?: string;
  revision?: string;
  hidden?: boolean;
  historyKey?: string;
  onRender?: () => void;
}) {
  onRender?.();
  const scroll = useCollaborationTranscriptScroll({
    collaborationId: id,
    revision,
    hidden,
    historyKey
  });
  return (
    <>
      <div role="log" ref={scroll.viewportRef} onScroll={scroll.onScroll}>
        <div ref={scroll.contentRef}>
          <section data-surface="message">对话内容</section>
          <details>
            <summary>工具调用</summary>
            <p>真实调用回执</p>
          </details>
        </div>
      </div>
      {scroll.hasNewProgress && <span role="status">有新进展</span>}
      <button onClick={scroll.jumpToLatest}>回到最新</button>
      <button onClick={scroll.pauseFollowing}>定位历史</button>
    </>
  );
}

function geometry(node: HTMLElement, height = 1200, viewport = 400) {
  Object.defineProperties(node, {
    scrollHeight: { configurable: true, value: height },
    clientHeight: { configurable: true, value: viewport }
  });
}

function resize(node: Element) {
  act(() => {
    observers
      .filter(({ targets }) => targets.has(node))
      .forEach(({ callback }) => callback([], {} as ResizeObserver));
  });
}

function mutate(node: Node) {
  act(() => {
    mutationObservers
      .filter(({ targets }) => targets.has(node))
      .forEach(({ callback }) => callback([], {} as MutationObserver));
  });
}

describe('collaboration transcript reading position', () => {
  it('does not dispatch a state update for repeated layout observations at the latest output', () => {
    const onRender = vi.fn();
    render(<Transcript onRender={onRender} />);
    const log = screen.getByRole('log');
    geometry(log);
    const rendered = onRender.mock.calls.length;
    for (let index = 0; index < 10; index++) resize(log.firstElementChild!);
    expect(onRender).toHaveBeenCalledTimes(rendered);
  });

  it('anchors prepended history to the latest reading position while retaining genuine new progress', () => {
    const { rerender } = render(<Transcript />);
    const log = screen.getByRole('log');
    const message = screen.getByText('对话内容');
    geometry(log);
    vi.spyOn(log, 'getBoundingClientRect').mockReturnValue({ top: 0, bottom: 400 } as DOMRect);
    let messageTop = 20;
    vi.spyOn(message, 'getBoundingClientRect').mockImplementation(
      () =>
        ({
          top: messageTop,
          bottom: messageTop + 300
        }) as DOMRect
    );
    log.scrollTop = 100;
    fireEvent.click(screen.getByRole('button', { name: '定位历史' }));
    // The user scrolls again while the older page is in flight.
    log.scrollTop = 130;
    messageTop = -10;
    fireEvent.scroll(log);
    geometry(log, 1700);
    messageTop = 490;
    rerender(<Transcript historyKey="older" />);
    expect(log.scrollTop).toBe(630);
    expect(screen.queryByRole('status')).toBeNull();
    rerender(<Transcript historyKey="older" revision="new assistant reply" />);
    expect(log.scrollTop).toBe(630);
    expect(screen.getByRole('status').textContent).toBe('有新进展');
  });

  it('restores the history anchor after a compact workspace temporarily hides the chat', () => {
    const { rerender } = render(<Transcript />);
    const log = screen.getByRole('log');
    const message = screen.getByText('对话内容');
    geometry(log);
    vi.spyOn(log, 'getBoundingClientRect').mockReturnValue({ top: 0, bottom: 400 } as DOMRect);
    let messageTop = 20;
    vi.spyOn(message, 'getBoundingClientRect').mockImplementation(
      () =>
        ({
          top: messageTop,
          bottom: messageTop + 300
        }) as DOMRect
    );
    log.scrollTop = 100;
    fireEvent.scroll(log);
    fireEvent.click(screen.getByRole('button', { name: '定位历史' }));
    rerender(<Transcript hidden />);
    log.scrollTop = 0;
    geometry(log, 1700);
    messageTop = 520;
    rerender(<Transcript hidden historyKey="older" />);
    expect(log.scrollTop).toBe(0);
    rerender(<Transcript historyKey="older" />);
    expect(log.scrollTop).toBe(600);
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('keeps the disclosure in view when the reader expands a tool card at the latest output', () => {
    const { rerender } = render(<Transcript />);
    const log = screen.getByRole('log');
    geometry(log);
    log.scrollTop = 800;
    fireEvent.scroll(log);
    fireEvent.click(screen.getByText('工具调用'));
    geometry(log, 2200);
    resize(log.firstElementChild!);
    expect(log.scrollTop).toBe(800);
    expect(screen.queryByRole('status')).toBeNull();

    rerender(<Transcript revision="a later tool result" />);
    expect(log.scrollTop).toBe(800);
    expect(screen.getByRole('status').textContent).toBe('有新进展');
    fireEvent.click(screen.getByRole('button', { name: '回到最新' }));
    expect(log.scrollTop).toBe(2200);
  });

  it('does not cancel a smooth history jump when new output arrives in its first frames', () => {
    const { rerender } = render(<Transcript />);
    const log = screen.getByRole('log');
    geometry(log);
    log.scrollTop = 800;
    fireEvent.scroll(log);
    fireEvent.click(screen.getByRole('button', { name: '定位历史' }));
    log.scrollTop = 798;
    fireEvent.scroll(log);
    geometry(log, 1300);
    resize(log.firstElementChild!);
    rerender(<Transcript revision="more streamed text" />);
    expect(log.scrollTop).toBe(798);
    expect(screen.getByRole('status')).toBeTruthy();
    log.scrollTop = 200;
    fireEvent.scroll(log);
    rerender(<Transcript revision="final text" />);
    expect(log.scrollTop).toBe(200);
    fireEvent.click(screen.getByRole('button', { name: '回到最新' }));
    expect(log.scrollTop).toBe(1300);
  });
  it('follows incoming output and late layout growth while reading the latest', () => {
    const { rerender } = render(<Transcript />);
    const log = screen.getByRole('log');
    geometry(log);
    rerender(<Transcript revision="second" />);
    expect(log.scrollTop).toBe(1200);
    geometry(log, 1500);
    resize(log.firstElementChild!);
    expect(log.scrollTop).toBe(1500);
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('follows typewriter text mutations when resize delivery is unavailable', () => {
    render(<Transcript />);
    const log = screen.getByRole('log');
    const content = log.firstElementChild!;
    geometry(log);
    log.scrollTop = 1200;
    geometry(log, 1500);
    mutate(content);
    expect(log.scrollTop).toBe(1500);
    expect(mutationObservers[0]?.options).toMatchObject({
      childList: true,
      characterData: true,
      subtree: true
    });
  });

  it('does not move historical reading or invent progress for layout and unrelated renders', () => {
    const { rerender } = render(<Transcript />);
    const log = screen.getByRole('log');
    geometry(log);
    log.scrollTop = 200;
    fireEvent.scroll(log);
    rerender(<Transcript />);
    geometry(log, 1500);
    resize(log.firstElementChild!);
    expect(log.scrollTop).toBe(200);
    expect(screen.queryByRole('status')).toBeNull();
    rerender(<Transcript revision="new tool result" />);
    expect(log.scrollTop).toBe(200);
    expect(screen.getByRole('status').textContent).toBe('有新进展');
    fireEvent.click(screen.getByRole('button', { name: '回到最新' }));
    expect(log.scrollTop).toBe(1500);
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('restores reading after a compact detail view hides the transcript during new output', () => {
    const { rerender } = render(<Transcript />);
    const log = screen.getByRole('log');
    geometry(log);
    log.scrollTop = 240;
    fireEvent.scroll(log);
    rerender(<Transcript hidden />);
    geometry(log, 0, 0);
    log.scrollTop = 0;
    fireEvent.scroll(log);
    resize(log);
    rerender(<Transcript hidden revision="new result" />);
    expect(log.scrollTop).toBe(0);
    geometry(log, 1800);
    rerender(<Transcript revision="new result" />);
    expect(log.scrollTop).toBe(240);
    expect(screen.getByRole('status')).toBeTruthy();
  });

  it('starts another collaboration at its latest output and clears the previous unread state', () => {
    const { rerender } = render(<Transcript />);
    const log = screen.getByRole('log');
    geometry(log);
    log.scrollTop = 150;
    fireEvent.scroll(log);
    rerender(<Transcript revision="new result" />);
    expect(screen.getByRole('status')).toBeTruthy();
    rerender(<Transcript id="collaboration-2" revision="other result" />);
    expect(log.scrollTop).toBe(1200);
    expect(screen.queryByRole('status')).toBeNull();
  });
});

it('preserves the reading anchor when another parallel author grows above it', () => {
  render(<Transcript />);
  const log = screen.getByRole('log');
  const paragraph = screen.getByText('对话内容');
  geometry(log);
  vi.spyOn(log, 'getBoundingClientRect').mockReturnValue({ top: 0, bottom: 400 } as DOMRect);
  let top = 20;
  vi.spyOn(paragraph, 'getBoundingClientRect').mockImplementation(
    () => ({ top, bottom: top + 100 }) as DOMRect
  );
  log.scrollTop = 200;
  fireEvent.scroll(log);
  top = 100;
  resize(log.firstElementChild!);
  expect(log.scrollTop).toBe(280);
});

describe('transcript progress revision', () => {
  const run: CollaborationRunView = {
    collaborationId: 'collaboration-1',
    runId: 'run-1',
    status: 'running',
    strategy: 'direct',
    goal: { id: 'goal-1', title: '核对资料', outcome: '', successCriteria: [] },
    presentation: {
      lifecycle: 'active',
      stage: 2,
      label: '执行中',
      detail: '',
      activity: '',
      tone: 'running',
      allowedActions: []
    },
    activities: [{ activityId: 'read', kind: 'tool', status: 'running', operation: 'read_file' }],
    steps: [],
    usage: { tokens: 0, costMicros: 0, maxTokens: 0, maxCostMicros: 0, handoffs: 0, replans: 0 },
    createdAt: '2026-09-05T12:00:00Z',
    updatedAt: '2026-09-05T12:00:00Z'
  };

  it('ignores timestamps, billing and transport revisions in otherwise unchanged snapshots', () => {
    expect(
      collaborationTranscriptRevision({
        ...run,
        updatedAt: '2026-09-06T12:00:00Z',
        usage: { ...run.usage, tokens: 500 },
        activities: [
          {
            ...run.activities![0]!,
            revision: 2,
            usage: { promptTokens: 100, completionTokens: 50, costMicros: 20 }
          }
        ]
      })
    ).toBe(collaborationTranscriptRevision(run));
  });

  it('signals progress when an inline activity output changes', () => {
    expect(
      collaborationTranscriptRevision({
        ...run,
        activities: [{ ...run.activities![0]!, status: 'succeeded', output: '已读取三份资料' }]
      })
    ).not.toBe(collaborationTranscriptRevision(run));
  });

  it('signals new document cards and new calls that read the same document', () => {
    const created: CollaborationRunView = {
      ...run,
      activities: [
        {
          ...run.activities![0]!,
          status: 'succeeded',
          output: {
            documentId: 'office-draft',
            format: 'docx',
            version: 1,
            digest: '1'.repeat(64),
            result: { title: '发布计划' }
          }
        }
      ]
    };
    const before = collaborationTranscriptRevision(run);
    const after = collaborationTranscriptRevision(created);
    expect(after).not.toBe(before);
    expect(
      collaborationTranscriptRevision({
        ...created,
        activities: [
          ...created.activities!,
          { ...created.activities![0]!, activityId: 'read-same-document' }
        ]
      })
    ).not.toBe(after);
    const { rerender } = render(<Transcript revision={before} />);
    const viewport = screen.getByRole('log');
    geometry(viewport);
    viewport.scrollTop = 200;
    fireEvent.scroll(viewport);
    rerender(<Transcript revision={after} />);
    expect(viewport.scrollTop).toBe(200);
    expect(screen.getByRole('status').textContent).toBe('有新进展');
  });
});
