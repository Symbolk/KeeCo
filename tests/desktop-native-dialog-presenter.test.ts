import { describe, expect, it, vi } from 'vitest';
import {
  NativeDialogPresenter,
  type DialogOwnerWindow
} from '../apps/desktop/src/native-dialog-presenter.js';

function fakeOwner() {
  const calls: string[] = [];
  let destroyed = false;
  const owner: DialogOwnerWindow = {
    show: () => calls.push('show'),
    focus: () => calls.push('focus'),
    hide: () => calls.push('hide'),
    isDestroyed: () => destroyed
  };
  return {
    owner,
    calls,
    destroy: () => {
      destroyed = true;
    }
  };
}

function presenter(mainWindow: DialogOwnerWindow | null = null) {
  const owner = fakeOwner();
  const createOwner = vi.fn(() => owner.owner);
  const instance = new NativeDialogPresenter({ mainWindow: () => mainWindow, createOwner });
  return { instance, owner, createOwner };
}

describe('NativeDialogPresenter', () => {
  it('uses the real desktop window as the owner without creating a hidden one', async () => {
    const main = fakeOwner();
    const { instance, createOwner } = presenter(main.owner);
    const showDialog = vi.fn(async (owner: DialogOwnerWindow | undefined) => owner);

    await instance.show(showDialog);

    expect(showDialog).toHaveBeenCalledWith(main.owner);
    expect(createOwner).not.toHaveBeenCalled();
    expect(main.calls).toEqual([]);
  });

  it('shows then focuses the hidden owner before opening, and hides it after', async () => {
    const { instance, owner, createOwner } = presenter();
    const order: string[] = [];
    await instance.show(async () => {
      order.push('dialog');
      return 'ok';
    });
    expect(createOwner).toHaveBeenCalledOnce();
    expect(owner.calls).toEqual(['show', 'focus', 'hide']);
    expect(order).toEqual(['dialog']);
  });

  it('still hides the owner when the dialog throws', async () => {
    const { instance, owner } = presenter();
    await expect(
      instance.show(async () => {
        throw new Error('dialog failed');
      })
    ).rejects.toThrow('dialog failed');
    expect(owner.calls).toEqual(['show', 'focus', 'hide']);
  });

  it('reuses one owner across calls and never destroys it', async () => {
    const { instance, owner, createOwner } = presenter();
    const destroy = vi.spyOn(owner.owner, 'isDestroyed');
    await instance.show(async () => undefined);
    await instance.show(async () => undefined);
    expect(createOwner).toHaveBeenCalledOnce();
    expect(owner.calls).toEqual(['show', 'focus', 'hide', 'show', 'focus', 'hide']);
    // isDestroyed is consulted, never a destroy() call (the interface has none).
    expect(destroy).toHaveBeenCalled();
  });

  it('keeps the owner visible while another dialog is still open', async () => {
    const { instance, owner } = presenter();
    let releaseFirst!: () => void;
    const firstDone = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const first = instance.show(async () => {
      await firstDone;
    });
    // Let the first dialog reach its await.
    await Promise.resolve();
    await instance.show(async () => undefined);
    // Each dialog re-shows the shared owner, but the first is still open, so it
    // must not have been hidden when the second one closed.
    expect(owner.calls).toEqual(['show', 'focus', 'show', 'focus']);
    expect(owner.calls).not.toContain('hide');
    releaseFirst();
    await first;
    // Only now, with both dialogs closed, does the owner hide — exactly once.
    expect(owner.calls).toEqual(['show', 'focus', 'show', 'focus', 'hide']);
  });

  it('creates a fresh owner after the previous one was destroyed', async () => {
    const first = fakeOwner();
    const second = fakeOwner();
    const createOwner = vi
      .fn<() => DialogOwnerWindow>()
      .mockReturnValueOnce(first.owner)
      .mockReturnValueOnce(second.owner);
    const instance = new NativeDialogPresenter({ mainWindow: () => null, createOwner });

    await instance.show(async () => undefined);
    first.destroy();
    await instance.show(async () => undefined);

    expect(createOwner).toHaveBeenCalledTimes(2);
    expect(second.calls).toEqual(['show', 'focus', 'hide']);
  });
});
