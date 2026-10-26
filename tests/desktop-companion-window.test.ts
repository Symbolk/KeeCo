import { EventEmitter } from 'node:events';
import { afterEach, expect, it, vi } from 'vitest';
import { screen } from 'electron';
import { desktopCompanionCommandSchema } from '@keeco/contracts';
import { companionAnchor, companionBounds } from '../apps/desktop/src/companion-window-geometry.js';
import { CompanionWindow } from '../apps/desktop/src/companion-window.js';

vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events');
  const screen = Object.assign(new EventEmitter(), {
    getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1200, height: 800 } }),
    getDisplayNearestPoint: () => screen.getPrimaryDisplay(),
    getDisplayMatching: () => screen.getPrimaryDisplay()
  });
  class BrowserWindow extends EventEmitter {
    webContents = Object.assign(new EventEmitter(), { send: vi.fn(), isCrashed: () => false });
    bounds = { x: 0, y: 0, width: 88, height: 104 };
    destroyed = false;
    visible = false;
    showInactive = vi.fn(() => {
      this.visible = true;
    });
    show = vi.fn(() => {
      this.visible = true;
    });
    focus = vi.fn();
    hide = vi.fn(() => {
      this.visible = false;
    });
    loadURL = vi.fn(async () => {});
    getBounds() {
      return this.bounds;
    }
    setBounds(bounds: typeof this.bounds) {
      this.bounds = bounds;
      // Native notifications arrive after setBounds returns, including on macOS.
      setTimeout(() => this.emit('move'), 0);
    }
    isDestroyed() {
      return this.destroyed;
    }
    destroy() {
      this.destroyed = true;
    }
  }
  return { BrowserWindow, screen };
});
const controllers: CompanionWindow[] = [];
afterEach(() => {
  controllers.splice(0).forEach((controller) => controller.dispose());
  vi.clearAllTimers();
  vi.useRealTimers();
});
function world() {
  const save = vi.fn(async () => {});
  const open = vi.fn();
  const controller = new CompanionWindow(
    { enabled: true, quiet: false },
    {
      origin: 'http://127.0.0.1:4310',
      preload: '/preload.cjs',
      save,
      open,
      changed: vi.fn(),
      failed: vi.fn()
    }
  );
  controllers.push(controller);
  return { controller, save, open };
}
it('clamps disconnected displays and narrow work areas without hiding controls', () => {
  for (const area of [
    { x: -1920, y: 0, width: 1920, height: 1040 },
    { x: 0, y: 40, width: 320, height: 480 }
  ]) {
    for (const expanded of [false, true]) {
      const bounds = companionBounds({ x: 8000, y: -8000 }, area, expanded);
      expect(bounds.x).toBeGreaterThanOrEqual(area.x);
      expect(bounds.y).toBeGreaterThanOrEqual(area.y);
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(area.x + area.width);
      expect(bounds.y + bounds.height).toBeLessThanOrEqual(area.y + area.height);
    }
  }
  expect(
    companionAnchor(
      { x: 900, y: 400, width: 88, height: 104 },
      { x: 0, y: 0, width: 1200, height: 800 }
    )
  ).toEqual({ x: 1112, y: 400 });
});
it('opens without focus theft, reuses the renderer, and hides without destroying it', async () => {
  const { controller } = world();
  await controller.start();
  const window = controller.window!;
  expect(window.showInactive).toHaveBeenCalledOnce();
  expect(window.focus).not.toHaveBeenCalled();
  await controller.command({ action: 'expand' });
  expect(window.focus).toHaveBeenCalledOnce();
  expect(window.getBounds().width).toBe(440);
  await controller.command({ action: 'hide' });
  expect(controller.snapshot()).toEqual({ enabled: false, expanded: false, quiet: false });
  expect(window.isDestroyed()).toBe(false);
  await controller.command({ action: 'show' });
  expect(controller.window).toBe(window);
  expect(window.loadURL).toHaveBeenCalledOnce();
});
it('does not claim a preference was saved when persistence fails', async () => {
  const { controller, save } = world();
  await controller.start();
  save.mockRejectedValueOnce(new Error('disk_full'));
  await expect(controller.command({ action: 'quiet', value: true })).rejects.toThrow('disk_full');
  expect(controller.snapshot().quiet).toBe(false);
  await controller.command({ action: 'quiet', value: true });
  expect(controller.snapshot().quiet).toBe(true);
});
it('refuses generic URLs, traversal, extra properties and invalid commands', async () => {
  const { controller, open } = world();
  for (const route of [
    'https://example.org',
    '//example.org',
    '/settings/../admin',
    '/session/not-an-id',
    'file:///etc/passwd'
  ]) {
    await expect(controller.command({ action: 'open', route })).rejects.toThrow();
  }
  expect(
    desktopCompanionCommandSchema.safeParse({ action: 'show', shell: 'anything' }).success
  ).toBe(false);
  expect(open).not.toHaveBeenCalled();
  await controller.command({ action: 'open', route: '/session/companion' });
  for (const route of [
    '/session/agenda?event=019a1440-0000-7000-8000-000000000001',
    '/?homeTab=todos'
  ]) {
    await controller.command({ action: 'open', route });
    expect(open).toHaveBeenLastCalledWith(route);
  }
  expect(open).toHaveBeenCalledWith('/session/companion');
});
it('hides on native close and disposes display listeners on application quit', async () => {
  const { controller } = world();
  await controller.start();
  const event = { preventDefault: vi.fn() };
  (controller.window as unknown as EventEmitter).emit('close', event);
  await vi.waitFor(() => expect(controller.snapshot().enabled).toBe(false));
  expect(event.preventDefault).toHaveBeenCalledOnce();
  controller.dispose();
  await expect(controller.command({ action: 'show' })).rejects.toThrow('companion_window_closed');
});

it('does not feed asynchronous programmatic move events back into saving and positioning', async () => {
  vi.useFakeTimers();
  const { controller, save } = world();
  await controller.start();
  const window = controller.window!;
  const initial = { ...window.getBounds() };
  const setBounds = vi.spyOn(window, 'setBounds');
  await vi.advanceTimersByTimeAsync(2400);
  expect(save).not.toHaveBeenCalled();
  expect(setBounds).not.toHaveBeenCalled();
  await controller.command({ action: 'expand' });
  await vi.advanceTimersByTimeAsync(1200);
  await controller.command({ action: 'collapse' });
  await vi.advanceTimersByTimeAsync(1200);
  expect(window.getBounds()).toEqual(initial);
  expect(setBounds).toHaveBeenCalledTimes(2);
  expect(save).not.toHaveBeenCalled();
});

it('saves and snaps a native drag once, then remains still even after display notifications', async () => {
  vi.useFakeTimers();
  const { controller, save } = world();
  await controller.start();
  const window = controller.window!;
  const dragged = { x: 800, y: 60, width: 88, height: 104 };
  window.emit('will-move', { preventDefault: vi.fn() }, dragged);
  window.setBounds(dragged);
  await vi.advanceTimersByTimeAsync(2400);
  expect(save).toHaveBeenCalledExactlyOnceWith({
    enabled: true,
    quiet: false,
    anchor: { x: 1112, y: 60 }
  });
  expect(window.getBounds()).toEqual({ ...dragged, x: 1112 });
  const setBounds = vi.spyOn(window, 'setBounds');
  screen.emit('display-metrics-changed');
  screen.emit('display-metrics-changed');
  await vi.advanceTimersByTimeAsync(1200);
  expect(setBounds).not.toHaveBeenCalled();
  // Expansion clamps at the top of the work area; its move must not replace the anchor.
  await controller.command({ action: 'expand' });
  await vi.advanceTimersByTimeAsync(1200);
  await controller.command({ action: 'collapse' });
  await vi.advanceTimersByTimeAsync(1200);
  expect(window.getBounds()).toEqual({ ...dragged, x: 1112 });
  expect(save).toHaveBeenCalledTimes(1);
});

it('does not fight a position correction from the window manager', async () => {
  vi.useFakeTimers();
  const { controller, save } = world();
  await controller.start();
  const window = controller.window!;
  const adjusted = { ...window.getBounds(), x: 900 };
  window.setBounds(adjusted);
  await vi.advanceTimersByTimeAsync(2400);
  expect(window.getBounds()).toEqual(adjusted);
  expect(save).not.toHaveBeenCalled();
});

it('cancels a pending drag when expanding and does not snap again after a slow save', async () => {
  vi.useFakeTimers();
  const { controller, save } = world();
  await controller.start();
  const window = controller.window!;
  window.emit('will-move');
  await controller.command({ action: 'expand' });
  await vi.advanceTimersByTimeAsync(1200);
  expect(save).not.toHaveBeenCalled();
  let finish!: () => void;
  save.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      })
  );
  window.emit('will-move');
  window.setBounds({ x: 300, y: 40, width: 440, height: 560 });
  await vi.advanceTimersByTimeAsync(300);
  await controller.command({ action: 'collapse' });
  const collapsed = { ...window.getBounds() };
  finish();
  await vi.advanceTimersByTimeAsync(1200);
  expect(window.getBounds()).toEqual(collapsed);
  expect(save).toHaveBeenCalledTimes(1);
});
