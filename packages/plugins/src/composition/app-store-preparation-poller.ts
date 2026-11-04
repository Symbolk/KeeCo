/** Background discovery only. Execution authorization and explicit tick calls
 * remain synchronous with their original caller, never cached by this timer. */
export class AppStorePreparationPoller {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private closed = false;
  private started = false;
  private delay = 100;
  constructor(private readonly work: () => Promise<void>) {}
  start() {
    if (this.started || this.closed) return;
    this.started = true;
    void this.run();
  }
  private async run() {
    try {
      await this.work();
    } catch {
      /* original host records preparation failure */
    }
    if (this.closed) return;
    this.timer = setTimeout(() => {
      void this.run();
    }, this.delay);
    this.timer.unref();
    this.delay = Math.min(1000, this.delay * 2);
  }
  dispose() {
    this.closed = true;
    if (this.timer) clearTimeout(this.timer);
  }
}
