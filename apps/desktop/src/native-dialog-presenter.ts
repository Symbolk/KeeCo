/**
 * A dev-browser host owns no visible window, so a parentless native dialog is
 * not raised on Windows: the request arrives from an async chain (HTTP → API →
 * socket → main) that no longer carries a foreground activation gesture, and
 * the OS leaves an ownerless dialog behind the browser. Presenting the dialog
 * through a small hidden owner window puts it into that owner's z-order.
 *
 * This module is Electron-free on purpose: the owner lifecycle (create once,
 * reuse, hide only when the last dialog closes, never destroy) is the part
 * worth testing without an Electron runtime. `main.ts` supplies the real
 * BrowserWindow factory and the real dialog call.
 */
export interface DialogOwnerWindow {
  show(): void;
  focus(): void;
  hide(): void;
  isDestroyed(): boolean;
}

/** The owner type is a type parameter so the caller keeps its concrete window
 * type (Electron's BrowserWindow here); the presenter only needs the lifecycle
 * methods above. */
export interface NativeDialogPresenterOptions<Owner extends DialogOwnerWindow> {
  /** The real desktop window, or null when the host runs windowless. */
  mainWindow: () => Owner | null;
  /** Creates the hidden owner used when there is no main window. */
  createOwner: () => Owner;
}

export class NativeDialogPresenter<Owner extends DialogOwnerWindow = DialogOwnerWindow> {
  private owner: Owner | null = null;
  private open = 0;

  constructor(private readonly options: NativeDialogPresenterOptions<Owner>) {}

  /**
   * Shows a native dialog with the best available owner. With a real desktop
   * window it is the owner; otherwise a shared hidden owner is shown and
   * focused first. The owner is hidden only when the last overlapping dialog
   * closes, so one dialog ending never drops another's z-order. The owner is
   * never destroyed: in dev-browser mode it is the only window, and destroying
   * it would emit `window-all-closed` and quit the host.
   */
  async show<T>(open: (owner: Owner | undefined) => Promise<T>): Promise<T> {
    const main = this.options.mainWindow();
    if (main) return open(main);
    const owner = this.acquireOwner();
    this.open += 1;
    try {
      owner.show();
      owner.focus();
      return await open(owner);
    } finally {
      this.open -= 1;
      if (this.open === 0 && !owner.isDestroyed()) owner.hide();
    }
  }

  private acquireOwner(): Owner {
    if (this.owner && !this.owner.isDestroyed()) return this.owner;
    this.owner = this.options.createOwner();
    return this.owner;
  }
}
