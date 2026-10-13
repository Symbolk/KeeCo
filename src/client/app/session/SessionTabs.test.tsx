import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { SessionTabs, SessionTabStart } from './SessionTabs';
import { useSessionTabs } from './useSessionTabs';
afterEach(cleanup);

it('deduplicates resources, retains other versions, and preserves the destination when a source panel dismisses', () => {
  const { result } = renderHook(() => useSessionTabs('session-one'));
  act(() => result.current.openTool('changes'));
  const file = {
    key: 'file:v1',
    kind: 'artifact' as const,
    title: '方案',
    resourceId: 'file',
    versionRef: 'v1'
  };
  act(() => {
    result.current.open(file);
    result.current.hideIfActive('changes');
  });
  expect(result.current.active).toBe('file:v1');
  act(() => result.current.open(file));
  act(() => result.current.open({ ...file, key: 'file:v2', versionRef: 'v2' }));
  expect(result.current.tabs).toHaveLength(3);
  act(() => result.current.close('file:v2'));
  expect(result.current.active).toBe('file:v1');
  act(() => result.current.hide());
  expect(result.current.tabs).toHaveLength(2);
  expect(result.current.active).toBeNull();
});

it('clears tabs between conversations and leaves full view when the last tab closes', () => {
  const { result, rerender } = renderHook(({ scope }) => useSessionTabs(scope), {
    initialProps: { scope: 'one' }
  });
  act(() => result.current.newTab(true));
  expect(result.current.full).toBe(true);
  act(() => result.current.close(result.current.active!));
  expect(result.current.full).toBe(false);
  act(() => result.current.openTool('goals'));
  rerender({ scope: 'two' });
  expect(result.current.tabs).toEqual([]);
  rerender({ scope: 'one' });
  expect(result.current.tabs).toEqual([]);
});

it('keeps panel drafts mounted while switching and hiding; supports keyboard tab navigation', () => {
  function Workspace() {
    const tabs = useSessionTabs('one');
    return (
      <>
        <button onClick={() => tabs.openTool('goals')}>打开目标</button>
        <button onClick={() => tabs.openTool('changes')}>打开变更</button>
        <SessionTabs
          {...tabs}
          onSelect={tabs.select}
          onClose={tabs.close}
          onHide={tabs.hide}
          onNew={tabs.newTab}
          onToggleFull={tabs.toggleFull}
          documentPane={null}
          renderTab={(tab) => <input aria-label={tab.title + '草稿'} defaultValue="" />}
        />
      </>
    );
  }
  render(<Workspace />);
  fireEvent.click(screen.getByText('打开目标'));
  fireEvent.change(screen.getByLabelText('目标与续行草稿'), { target: { value: '保留内容' } });
  fireEvent.click(screen.getByText('打开变更'));
  fireEvent.keyDown(screen.getByRole('tab', { name: '产物与变更' }), { key: 'ArrowLeft' });
  expect(screen.getByRole('tab', { name: '目标与续行' }).getAttribute('aria-selected')).toBe(
    'true'
  );
  expect(screen.getByLabelText('目标与续行草稿')).toHaveProperty('value', '保留内容');
  fireEvent.click(screen.getByRole('button', { name: '展开为完整视图' }));
  expect(screen.getByLabelText('目标与续行草稿')).toHaveProperty('value', '保留内容');
  fireEvent.click(screen.getByRole('button', { name: '恢复左右分栏' }));
  expect(screen.getByLabelText('目标与续行草稿')).toHaveProperty('value', '保留内容');
  fireEvent.click(screen.getByRole('button', { name: '收起标签页' }));
  expect(screen.queryByRole('tablist')).toBeNull();
  fireEvent.click(screen.getByText('打开目标'));
  expect(screen.getByLabelText('目标与续行草稿')).toHaveProperty('value', '保留内容');
});

it('bounds separator keyboard resizing and supports reset', () => {
  const onResize = vi.fn(),
    onReset = vi.fn();
  render(
    <SessionTabs
      tabs={[{ key: 'start', kind: 'start', title: '新标签页' }]}
      active="start"
      full={false}
      resize={{ width: 600, min: 360, max: 800, onResize, onReset }}
      onSelect={() => {}}
      onClose={() => {}}
      onHide={() => {}}
      onNew={() => {}}
      onToggleFull={() => {}}
      documentPane={null}
      renderTab={() => null}
    />
  );
  const separator = screen.getByRole('separator');
  fireEvent.keyDown(separator, { key: 'ArrowLeft', shiftKey: true });
  expect(onResize).toHaveBeenLastCalledWith(680);
  fireEvent.keyDown(separator, { key: 'Home' });
  expect(onResize).toHaveBeenLastCalledWith(360);
  fireEvent.keyDown(separator, { key: 'End' });
  expect(onResize).toHaveBeenLastCalledWith(800);
  fireEvent.doubleClick(separator);
  expect(onReset).toHaveBeenCalledOnce();
});

it('does not offer session-only tools in a draft or participant settings in the personal companion', () => {
  const view = render(<SessionTabStart hasSession={false} onOpen={() => {}} />);
  expect(screen.queryByRole('button', { name: '目标与续行' })).toBeNull();
  view.rerender(<SessionTabStart hasSession personalCompanion onOpen={() => {}} />);
  expect(screen.queryByRole('button', { name: '参与与权限' })).toBeNull();
  expect(screen.getByRole('button', { name: '目标与续行' })).toBeTruthy();
});

it('releases drag interaction on cancellation, lost capture and full view without further resizing', () => {
  const onResize = vi.fn();
  const props = {
    tabs: [{ key: 'start', kind: 'start' as const, title: '新标签页' }],
    active: 'start',
    full: false,
    resize: { width: 600, min: 360, max: 800, onResize, onReset: vi.fn() },
    onSelect: vi.fn(),
    onClose: vi.fn(),
    onHide: vi.fn(),
    documentPane: null,
    renderTab: () => null
  };
  const view = render(<SessionTabs {...props} />);
  const separator = screen.getByRole('separator');
  Object.assign(separator, { setPointerCapture: vi.fn() });
  const pointer = (type: string, x: number) =>
    fireEvent(separator, new MouseEvent(type, { bubbles: true, button: 0, clientX: x }));
  const workspace = screen.getByRole('complementary', { name: '会话协作标签页' });
  for (const ending of ['pointercancel', 'lostpointercapture']) {
    pointer('pointerdown', 600);
    expect(workspace.getAttribute('data-resizing')).toBe('true');
    pointer('pointermove', 100);
    expect(onResize).toHaveBeenLastCalledWith(800);
    pointer(ending, 100);
    expect(workspace.getAttribute('data-resizing')).toBe('false');
    onResize.mockClear();
    pointer('pointermove', 400);
    expect(onResize).not.toHaveBeenCalled();
  }
  pointer('pointerdown', 600);
  view.rerender(<SessionTabs {...props} full />);
  expect(screen.queryByRole('separator')).toBeNull();
  expect(workspace.getAttribute('data-resizing')).toBe('false');
  view.rerender(<SessionTabs {...props} />);
  fireEvent(
    screen.getByRole('separator'),
    new MouseEvent('pointermove', { bubbles: true, clientX: 400 })
  );
  expect(onResize).not.toHaveBeenCalled();
});

it('keeps a guarded background tab and deduplicates close requests until the decision resolves', async () => {
  let decide!: (allow: boolean) => void;
  const guard = vi.fn(
    () =>
      new Promise<boolean>((resolve) => {
        decide = resolve;
      })
  );
  function Workspace() {
    const tabs = useSessionTabs('guarded');
    return (
      <>
        <button onClick={() => tabs.openTool('goals')}>目标</button>
        <button onClick={() => tabs.openTool('changes')}>变更</button>
        <SessionTabs
          {...tabs}
          onSelect={tabs.select}
          onClose={async (key) => {
            if (await guard()) tabs.close(key);
          }}
          onHide={tabs.hide}
          documentPane={null}
          renderTab={(tab) => <input aria-label={`${tab.title}草稿`} />}
        />
      </>
    );
  }
  render(<Workspace />);
  fireEvent.click(screen.getByText('目标'));
  fireEvent.change(screen.getByLabelText('目标与续行草稿'), { target: { value: '未保存草稿' } });
  fireEvent.click(screen.getByText('变更'));
  const close = screen.getByRole('button', { name: '关闭标签页：目标与续行' });
  fireEvent.click(close);
  fireEvent.click(close);
  expect(guard).toHaveBeenCalledTimes(1);
  await act(async () => decide(false));
  expect(screen.getByRole('tab', { name: '产物与变更' }).getAttribute('aria-selected')).toBe(
    'true'
  );
  fireEvent.click(screen.getByRole('tab', { name: '目标与续行' }));
  expect(screen.getByLabelText('目标与续行草稿')).toHaveProperty('value', '未保存草稿');
  close.focus();
  fireEvent.click(close);
  await act(async () => decide(true));
  expect(screen.queryByRole('tab', { name: '目标与续行' })).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole('tab', { name: '产物与变更' }));
});

it('closes a group in one state update and chooses an existing adjacent tab', () => {
  const { result } = renderHook(() => useSessionTabs('batch'));
  act(() => {
    for (const key of ['a', 'b', 'c', 'd']) result.current.open({ key, kind: 'start', title: key });
    result.current.select('b');
  });
  act(() => result.current.closeMany(['a', 'c']));
  expect(result.current.active).toBe('b');
  expect(result.current.tabs.map((tab) => tab.key)).toEqual(['b', 'd']);
  act(() => result.current.closeMany(['b']));
  expect(result.current.active).toBe('d');
  act(() => {
    result.current.toggleFull();
    result.current.closeMany(['d']);
  });
  expect(result.current.active).toBeNull();
  expect(result.current.full).toBe(false);
});

it('runs a background tab context command against that tab without selecting it', async () => {
  const onSelect = vi.fn(),
    onCloseMany = vi.fn();
  render(
    <SessionTabs
      tabs={['a', 'b', 'c'].map((key) => ({ key, kind: 'start', title: key }))}
      active="a"
      full={false}
      onSelect={onSelect}
      onClose={vi.fn()}
      onCloseMany={onCloseMany}
      onHide={vi.fn()}
      documentPane={null}
      renderTab={() => null}
    />
  );
  fireEvent.contextMenu(screen.getByRole('tab', { name: 'b' }));
  fireEvent.click(await screen.findByRole('menuitem', { name: '关闭右侧标签页' }));
  expect(onCloseMany).toHaveBeenCalledWith(['c']);
  expect(onSelect).not.toHaveBeenCalled();
});

it('reorders by keyboard without remounting editors or changing the selected resource', () => {
  function Workspace() {
    const tabs = useSessionTabs('sort');
    return (
      <>
        <button
          onClick={() => {
            tabs.openTool('goals');
            tabs.openTool('changes');
          }}
        >
          准备
        </button>
        <SessionTabs
          {...tabs}
          onSelect={tabs.select}
          onClose={tabs.close}
          onHide={tabs.hide}
          onReorder={tabs.reorder}
          documentPane={null}
          renderTab={(tab) => <input aria-label={tab.title + '内容'} />}
        />
      </>
    );
  }
  render(<Workspace />);
  fireEvent.click(screen.getByText('准备'));
  fireEvent.change(screen.getByLabelText('产物与变更内容'), { target: { value: 'local draft' } });
  const input = screen.getByLabelText('产物与变更内容');
  fireEvent.keyDown(screen.getByRole('tab', { name: '产物与变更' }), {
    key: 'ArrowLeft',
    altKey: true,
    shiftKey: true
  });
  expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual([
    '产物与变更',
    '目标与续行'
  ]);
  expect(screen.getByLabelText('产物与变更内容')).toBe(input);
  expect(input).toHaveProperty('value', 'local draft');
  expect(screen.getByRole('tab', { name: '产物与变更' }).getAttribute('aria-selected')).toBe(
    'true'
  );
});
