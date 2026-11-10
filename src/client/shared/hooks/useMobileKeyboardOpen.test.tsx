import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useMobileKeyboardOpen } from './useMobileKeyboardOpen';

/** Shared keyboard detection. Native hosts report insets-derived
 *  `ime.visibility` evidence (bridge v1.4) that is AUTHORITATIVE over every
 *  viewport sample — it survives rotation with the IME open and focus
 *  transfer, the two cases no height heuristic can decide. Without native
 *  evidence the honest browser fallback applies: a keyboard is declared by
 *  shrink+focus together and HOLDS until the viewport recovers, so focus
 *  transfer between editables never loses the open state; the resting
 *  baseline survives focusout while the IME is still shown and carries
 *  adjustResize WebViews where window.innerHeight shrinks too. */

class FakeVisualViewport extends EventTarget {
  height = 800;
  offsetTop = 0;
  scale = 1;
}

function KeyboardProbe({ mobile }: { mobile: boolean }) {
  const open = useMobileKeyboardOpen(mobile);
  return (
    <div>
      <input aria-label="消息输入框" />
      <input aria-label="搜索输入框" />
      <button type="button">完成</button>
      <output aria-label="键盘状态">{open ? '打开' : '关闭'}</output>
    </div>
  );
}

function focus(ariaLabel: string) {
  const input = screen.getByLabelText(ariaLabel) as HTMLInputElement;
  input.focus();
  fireEvent.focusIn(input);
}

function blurActive() {
  if (document.activeElement instanceof HTMLElement) {
    const element = document.activeElement;
    element.blur();
    fireEvent.focusOut(element);
  }
}

function resize(viewport: FakeVisualViewport) {
  viewport.dispatchEvent(new Event('resize'));
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('useMobileKeyboardOpen', () => {
  it('declares on shrink with focus and holds across focus transfer until recovery', async () => {
    const viewport = new FakeVisualViewport();
    vi.stubGlobal('visualViewport', viewport);
    window.innerHeight = 800;
    render(<KeyboardProbe mobile />);
    // Focus alone (external hardware keyboard) never qualifies.
    focus('消息输入框');
    expect(screen.getByLabelText('键盘状态').textContent).toBe('关闭');
    // The IME then shrinks the visual viewport against the resting baseline.
    await act(async () => {
      viewport.height = 360;
      resize(viewport);
    });
    expect(screen.getByLabelText('键盘状态').textContent).toBe('打开');
    // Focus moves to the body while the IME stays: the verdict must hold, and
    // the shrunk focusout sample must NOT become the new baseline.
    blurActive();
    expect(screen.getByLabelText('键盘状态').textContent).toBe('打开');
    // Focus transfers straight into another editable while the IME stays.
    focus('搜索输入框');
    expect(screen.getByLabelText('键盘状态').textContent).toBe('打开');
    // Only the actual viewport recovery (IME dismissed) closes the verdict and
    // re-arms the baseline for the next open.
    await act(async () => {
      viewport.height = 800;
      resize(viewport);
    });
    expect(screen.getByLabelText('键盘状态').textContent).toBe('关闭');
  });

  it('re-opens after a dismiss once focus re-enters and the viewport shrinks again', async () => {
    const viewport = new FakeVisualViewport();
    vi.stubGlobal('visualViewport', viewport);
    window.innerHeight = 800;
    render(<KeyboardProbe mobile />);
    focus('消息输入框');
    await act(async () => {
      viewport.height = 360;
      resize(viewport);
    });
    expect(screen.getByLabelText('键盘状态').textContent).toBe('打开');
    await act(async () => {
      viewport.height = 800;
      resize(viewport);
    });
    expect(screen.getByLabelText('键盘状态').textContent).toBe('关闭');
    focus('消息输入框');
    await act(async () => {
      viewport.height = 350;
      resize(viewport);
    });
    expect(screen.getByLabelText('键盘状态').textContent).toBe('打开');
  });

  it('keeps detecting adjustResize WebViews where the layout viewport shrinks too', async () => {
    const viewport = new FakeVisualViewport();
    vi.stubGlobal('visualViewport', viewport);
    window.innerHeight = 800;
    render(<KeyboardProbe mobile />);
    focus('消息输入框');
    await act(async () => {
      // window.innerHeight AND visualViewport.height shrink together, so the
      // two-height difference stays near zero — the pre-keyboard baseline
      // carries the detection.
      viewport.height = 360;
      window.innerHeight = 372;
      resize(viewport);
    });
    expect(screen.getByLabelText('键盘状态').textContent).toBe('打开');
    blurActive();
    expect(screen.getByLabelText('键盘状态').textContent).toBe('打开');
    await act(async () => {
      viewport.height = 800;
      window.innerHeight = 800;
      resize(viewport);
    });
    expect(screen.getByLabelText('键盘状态').textContent).toBe('关闭');
  });

  it('never reports a keyboard for unfocused shrinks, hardware keys, pinch or rotation', async () => {
    const viewport = new FakeVisualViewport();
    vi.stubGlobal('visualViewport', viewport);
    window.innerHeight = 800;
    render(<KeyboardProbe mobile />);
    // A viewport shrink without text focus (browser chrome/scroll) is sampled
    // as resting and never declares a keyboard.
    await act(async () => {
      viewport.height = 790;
      resize(viewport);
    });
    await act(async () => {
      viewport.height = 360;
      resize(viewport);
    });
    expect(screen.getByLabelText('键盘状态').textContent).toBe('关闭');
    // Focused editable but only a chrome-sized shrink (external keyboard).
    focus('消息输入框');
    await act(async () => {
      viewport.height = 796;
      resize(viewport);
    });
    expect(screen.getByLabelText('键盘状态').textContent).toBe('关闭');
    // Pinch zoom is a reading interaction, never text entry.
    await act(async () => {
      viewport.scale = 2;
      viewport.height = 300;
      resize(viewport);
    });
    expect(screen.getByLabelText('键盘状态').textContent).toBe('关闭');
    await act(async () => {
      viewport.scale = 1;
      viewport.height = 790;
      resize(viewport);
    });
    expect(screen.getByLabelText('键盘状态').textContent).toBe('关闭');
    // Rotation swaps the resting size: the first sample after the reset
    // becomes the new baseline instead of reading the swap as a keyboard.
    blurActive();
    await act(async () => {
      viewport.height = 420;
      window.innerHeight = 420;
      window.dispatchEvent(new Event('orientationchange'));
    });
    expect(screen.getByLabelText('键盘状态').textContent).toBe('关闭');
    await act(async () => {
      resize(viewport);
    });
    expect(screen.getByLabelText('键盘状态').textContent).toBe('关闭');
    focus('消息输入框');
    expect(screen.getByLabelText('键盘状态').textContent).toBe('关闭');
  });

  it('stays closed without visualViewport or outside the mobile breakpoint', async () => {
    render(<KeyboardProbe mobile />);
    focus('消息输入框');
    expect(screen.getByLabelText('键盘状态').textContent).toBe('关闭');
    cleanup();
    const viewport = new FakeVisualViewport();
    vi.stubGlobal('visualViewport', viewport);
    window.innerHeight = 800;
    render(<KeyboardProbe mobile={false} />);
    focus('消息输入框');
    await act(async () => {
      viewport.height = 300;
      resize(viewport);
    });
    expect(screen.getByLabelText('键盘状态').textContent).toBe('关闭');
  });

  it('re-baselines a NON-focused shrink so a later focus alone never declares', async () => {
    const viewport = new FakeVisualViewport();
    vi.stubGlobal('visualViewport', viewport);
    window.innerHeight = 800;
    render(<KeyboardProbe mobile />);
    // A viewport shrink with NO text focus (split view / chrome) is resting.
    await act(async () => {
      viewport.height = 360;
      resize(viewport);
    });
    expect(screen.getByLabelText('键盘状态').textContent).toBe('关闭');
    // Focusing an editable WITHOUT any further shrink must not read the
    // already-adopted smaller height as an IME (the nav bar must reappear).
    focus('消息输入框');
    expect(screen.getByLabelText('键盘状态').textContent).toBe('关闭');
    // Only an actual further shrink with focus declares again.
    await act(async () => {
      viewport.height = 240;
      resize(viewport);
    });
    expect(screen.getByLabelText('键盘状态').textContent).toBe('打开');
  });

  it('rotation with the IME open stays undecided instead of adopting the shrunk height', async () => {
    const viewport = new FakeVisualViewport();
    vi.stubGlobal('visualViewport', viewport);
    window.innerHeight = 800;
    render(<KeyboardProbe mobile />);
    focus('消息输入框');
    await act(async () => {
      viewport.height = 360;
      resize(viewport);
    });
    expect(screen.getByLabelText('键盘状态').textContent).toBe('打开');
    await act(async () => {
      window.innerHeight = 420;
      viewport.height = 380; // rotated + IME still open: unknown resting size
      window.dispatchEvent(new Event('orientationchange'));
      resize(viewport);
    });
    // Undecided is CLOSED for the nav bar, and the shrunk height is NOT
    // adopted as the resting baseline.
    expect(screen.getByLabelText('键盘状态').textContent).toBe('关闭');
    focus('搜索输入框');
    await act(async () => {
      viewport.height = 370; // further shrink while still undecided
      resize(viewport);
    });
    expect(screen.getByLabelText('键盘状态').textContent).toBe('关闭');
    // The IME is dismissed and focus drops: a resting sample re-arms the
    // baseline at the rotated resting height.
    blurActive();
    await act(async () => {
      viewport.height = 420;
      resize(viewport);
    });
    expect(screen.getByLabelText('键盘状态').textContent).toBe('关闭');
    // Reopening after the re-arm declares again.
    focus('消息输入框');
    await act(async () => {
      viewport.height = 300;
      resize(viewport);
    });
    expect(screen.getByLabelText('键盘状态').textContent).toBe('打开');
  });

  it('native ime.visibility evidence outranks the heuristic in BOTH directions', async () => {
    const listeners: Array<(event: unknown) => void> = [];
    vi.stubGlobal('__keecoNativeBridge', {
      request: async () => null,
      onEvent: (listener: (event: unknown) => void) => {
        listeners.push(listener);
        return () => {
          const at = listeners.indexOf(listener);
          if (at >= 0) listeners.splice(at, 1);
        };
      }
    });
    const viewport = new FakeVisualViewport();
    vi.stubGlobal('visualViewport', viewport);
    window.innerHeight = 800;
    const view = render(<KeyboardProbe mobile />);
    // Native open:true with NO viewport shrink at all — the rotated-IME case
    // no heuristic can see — declares the keyboard.
    await act(async () => {
      for (const listener of [...listeners]) listener({ kind: 'ime.visibility', open: true });
    });
    expect(screen.getByLabelText('键盘状态').textContent).toBe('打开');
    // The viewport then shrinks with focus — no double-fire, still open.
    focus('消息输入框');
    await act(async () => {
      viewport.height = 360;
      resize(viewport);
    });
    expect(screen.getByLabelText('键盘状态').textContent).toBe('打开');
    // Native open:false while the heuristic alone would still say open (the
    // IME closed but the viewport has not recovered yet): evidence wins.
    await act(async () => {
      for (const listener of [...listeners]) listener({ kind: 'ime.visibility', open: false });
    });
    expect(screen.getByLabelText('键盘状态').textContent).toBe('关闭');
    // Unmount stops the carrier subscription (one listener, removed).
    view.unmount();
    expect(listeners).toHaveLength(0);
  });
});
