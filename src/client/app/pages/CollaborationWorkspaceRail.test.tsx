import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { CollaborationWorkspaceRail } from './CollaborationWorkspaceRail';

afterEach(cleanup);

it('keeps focus inside a changed trace, then returns to its latest conversation entry on close', () => {
  const first = document.createElement('button');
  const second = document.createElement('button');
  document.body.append(first, second);
  first.focus();
  const props = { wide: false, onBack: vi.fn(), onClose: vi.fn(), onToggleWide: vi.fn() };
  const view = (key?: string) => (
    <CollaborationWorkspaceRail
      {...props}
      title={key ? '运行轨迹' : '协作概览'}
      view={key ?? 'overview'}
      focusKey={key}
    >
      <button type="button">查看调用详情</button>
    </CollaborationWorkspaceRail>
  );
  const { rerender, getByRole, unmount } = render(view('trace:first'));
  const close = getByRole('button', { name: '收起协作详情' });
  expect(document.activeElement).toBe(close);
  second.focus();
  rerender(view('trace:second'));
  expect(document.activeElement).toBe(close);
  getByRole('button', { name: '查看调用详情' }).focus();
  rerender(view('invocation:second'));
  expect(document.activeElement).toBe(close);
  const back = getByRole('button', { name: '返回协作概览' });
  back.focus();
  fireEvent.click(back);
  rerender(view());
  expect(document.activeElement).not.toBe(second);
  close.focus();
  fireEvent.keyDown(close, { key: 'Escape' });
  expect(props.onClose).toHaveBeenCalledOnce();
  unmount();
  expect(document.activeElement).toBe(second);
  first.remove();
  second.remove();
});

it('does not take focus back when the user has already returned to the conversation', () => {
  const trigger = document.createElement('button');
  const composer = document.createElement('textarea');
  document.body.append(trigger, composer);
  trigger.focus();
  const { unmount } = render(
    <CollaborationWorkspaceRail
      title="运行轨迹"
      view="trace:first"
      focusKey="trace:first"
      wide={false}
      onBack={vi.fn()}
      onClose={vi.fn()}
      onToggleWide={vi.fn()}
    >
      <p>轨迹记录</p>
    </CollaborationWorkspaceRail>
  );
  composer.focus();
  unmount();
  expect(document.activeElement).toBe(composer);
  trigger.remove();
  composer.remove();
});

it('resizes in both directions and clamps the pane so the conversation remains usable', () => {
  const onResize = vi.fn();
  const props = { wide: false, onBack: vi.fn(), onClose: vi.fn(), onToggleWide: vi.fn(), onResize };
  const { container, getByRole } = render(
    <div>
      <CollaborationWorkspaceRail {...props} title="概览" view="overview">
        <p>协作概览</p>
      </CollaborationWorkspaceRail>
    </div>
  );
  const rail = getByRole('complementary', { name: '协作详情区' });
  vi.spyOn(rail, 'getBoundingClientRect').mockReturnValue({ width: 350 } as DOMRect);
  vi.spyOn(container.firstElementChild!, 'getBoundingClientRect').mockReturnValue({
    width: 1200
  } as DOMRect);
  const separator = getByRole('separator', { name: '调整协作详情宽度' });
  fireEvent.keyDown(separator, { key: 'ArrowLeft' });
  expect(onResize).toHaveBeenLastCalledWith(374);
  fireEvent.keyDown(separator, { key: 'ArrowRight' });
  expect(onResize).toHaveBeenLastCalledWith(326);
  fireEvent.keyDown(separator, { key: 'End' });
  expect(onResize).toHaveBeenLastCalledWith(720);
  fireEvent.keyDown(separator, { key: 'Home' });
  expect(onResize).toHaveBeenLastCalledWith(280);
  Object.assign(separator, {
    setPointerCapture: vi.fn(),
    hasPointerCapture: () => true,
    releasePointerCapture: vi.fn()
  });
  vi.stubGlobal('PointerEvent', MouseEvent);
  fireEvent.pointerDown(separator, { button: 0, clientX: 850 });
  fireEvent.pointerMove(separator, { clientX: 650 });
  expect(onResize).toHaveBeenLastCalledWith(550);
  fireEvent.pointerMove(separator, { clientX: 0 });
  expect(onResize).toHaveBeenLastCalledWith(720);
  fireEvent.pointerUp(separator);
  onResize.mockClear();
  fireEvent.pointerMove(separator, { clientX: 500 });
  expect(onResize).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});

it('restores each view scroll position even when a shorter view clamps the previous DOM offset', () => {
  const props = { wide: false, onBack: vi.fn(), onClose: vi.fn(), onToggleWide: vi.fn() };
  const { container, rerender } = render(
    <CollaborationWorkspaceRail {...props} title="资料" view="sources">
      <p>资料列表</p>
    </CollaborationWorkspaceRail>
  );
  const body = container.querySelector<HTMLElement>('.collaboration-workspace-rail-body')!;
  body.scrollTop = 460;
  fireEvent.scroll(body);
  // Browser layout can clamp this before the previous layout effect's cleanup executes.
  body.scrollTop = 0;
  rerender(
    <CollaborationWorkspaceRail {...props} title="概览" view="overview">
      <p>紧凑概览</p>
    </CollaborationWorkspaceRail>
  );
  expect(body.scrollTop).toBe(0);
  body.scrollTop = 30;
  fireEvent.scroll(body);
  rerender(
    <CollaborationWorkspaceRail {...props} title="资料" view="sources">
      <p>资料列表</p>
    </CollaborationWorkspaceRail>
  );
  expect(body.scrollTop).toBe(460);
  rerender(
    <CollaborationWorkspaceRail {...props} title="概览" view="overview">
      <p>紧凑概览</p>
    </CollaborationWorkspaceRail>
  );
  expect(body.scrollTop).toBe(30);
});
