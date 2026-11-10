/** Restart only after tsc has completed the whole project graph successfully.
 * Individual file emissions (and edits to source files) are not build commits.
 */
export class DevelopmentBuildGate {
  private hostStarting = false;
  private restartDeferred = false;
  private ready = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private disposed = false;
  private lastRestartAt = Number.NEGATIVE_INFINITY;

  constructor(
    private readonly restart: () => void,
    private readonly delayMs = 5000,
    private readonly minimumIntervalMs = 30000
  ) {}

  get canStart(): boolean {
    return this.ready && !this.disposed;
  }

  compilerLine(line: string): void {
    if (this.disposed) return;
    if (
      /Starting (?:incremental )?compilation in watch mode|Starting incremental compilation/.test(
        line
      )
    ) {
      this.ready = false;
      clearTimeout(this.timer);
    }
    const completed = /Found (\d+) errors?\. Watching for file changes\./.exec(line);
    if (!completed) return;
    this.ready = completed[1] === '0';
    clearTimeout(this.timer);
    if (this.ready) this.requestRestart();
  }

  holdHostStartup(): void {
    this.hostStarting = true;
  }

  finishHostStartup(replayDeferred = true): void {
    this.hostStarting = false;
    if (this.restartDeferred) {
      this.restartDeferred = false;
      if (replayDeferred) this.requestRestart();
    }
  }

  requestRestart(): void {
    clearTimeout(this.timer);
    if (!this.canStart) return;
    if (this.hostStarting) {
      this.restartDeferred = true;
      return;
    }
    this.timer = setTimeout(
      () => {
        this.timer = undefined;
        if (this.hostStarting) {
          this.restartDeferred = true;
        } else if (this.canStart) {
          this.lastRestartAt = Date.now();
          this.restart();
        }
      },
      Math.max(this.delayMs, this.lastRestartAt + this.minimumIntervalMs - Date.now())
    );
  }

  dispose(): void {
    this.disposed = true;
    clearTimeout(this.timer);
  }
}
