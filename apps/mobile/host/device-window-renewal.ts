/** Schedules checks of the original authority; does not create or extend a business lease. */
export class DeviceWindowRenewal {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private disposed = false;
  private started = false;
  constructor(
    private readonly operations: {
      validate(): Promise<number>;
      renew(fence: number): void;
      stop(): void;
    }
  ) {}
  start() {
    if (this.started || this.disposed) throw new Error('device_window_already_started');
    this.started = true;
    this.schedule();
  }
  private schedule() {
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.tick();
    }, 5000);
  }
  private async tick() {
    const started = Date.now();
    try {
      const fence = await this.operations.validate();
      if (this.disposed) return;
      if (Date.now() - started >= 5000) throw new Error('device_window_validation_expired');
      this.operations.renew(fence);
      if (!this.disposed) this.schedule();
    } catch {
      if (this.disposed) return;
      this.dispose();
      try {
        this.operations.stop();
      } catch {
        /* Native expiry remains mandatory; no stop confirmation is fabricated. */
      }
    }
  }
  dispose() {
    this.disposed = true;
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = undefined;
  }
}
