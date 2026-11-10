import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DevelopmentBuildGate } from '../scripts/dev-build-gate.js';

describe('development API restart boundary', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('does not boot stale output before the initial successful compilation', () => {
    const restart = vi.fn();
    const gate = new DevelopmentBuildGate(restart);
    gate.requestRestart();
    gate.compilerLine('6:00:00 PM - Starting compilation in watch mode...');
    vi.runAllTimers();
    expect(restart).not.toHaveBeenCalled();
    expect(gate.canStart).toBe(false);
    gate.compilerLine('6:00:10 PM - Found 0 errors. Watching for file changes.');
    vi.runAllTimers();
    expect(restart).toHaveBeenCalledTimes(1);
    expect(gate.canStart).toBe(true);
    gate.dispose();
  });

  it('cancels a queued restart when another compile starts, then coalesces successful builds', () => {
    const restart = vi.fn();
    const gate = new DevelopmentBuildGate(restart);
    gate.compilerLine('Found 0 errors. Watching for file changes.');
    vi.advanceTimersByTime(1000);
    gate.compilerLine('File change detected. Starting incremental compilation...');
    vi.advanceTimersByTime(3000);
    expect(restart).not.toHaveBeenCalled();
    gate.compilerLine('Found 0 errors. Watching for file changes.');
    vi.advanceTimersByTime(1000);
    gate.compilerLine('File change detected. Starting incremental compilation...');
    gate.compilerLine('Found 0 errors. Watching for file changes.');
    vi.runAllTimers();
    expect(restart).toHaveBeenCalledTimes(1);
    gate.dispose();
  });

  it.each([1, 2])(
    'retains the running API after %i compilation errors, including asset changes',
    (errors) => {
      const restart = vi.fn();
      const gate = new DevelopmentBuildGate(restart);
      gate.compilerLine('Found 0 errors. Watching for file changes.');
      vi.runAllTimers();
      gate.compilerLine('File change detected. Starting incremental compilation...');
      gate.compilerLine(
        `Found ${errors} ${errors === 1 ? 'error' : 'errors'}. Watching for file changes.`
      );
      gate.requestRestart();
      vi.runAllTimers();
      expect(restart).toHaveBeenCalledTimes(1);
      expect(gate.canStart).toBe(false);
      gate.compilerLine('File change detected. Starting incremental compilation...');
      gate.compilerLine('Found 0 errors. Watching for file changes.');
      vi.runAllTimers();
      expect(restart).toHaveBeenCalledTimes(2);
      gate.dispose();
    }
  );

  it('coalesces skill edits and forbids replacement boot during a new build', () => {
    const restart = vi.fn();
    const gate = new DevelopmentBuildGate(restart);
    gate.compilerLine('Found 0 errors. Watching for file changes.');
    vi.runAllTimers();
    for (let i = 0; i < 20; i++) gate.requestRestart();
    vi.runAllTimers();
    expect(restart).toHaveBeenCalledTimes(2);
    // The old child exits after tsc starts another build: the supervisor must wait.
    gate.compilerLine('File change detected. Starting incremental compilation...');
    gate.requestRestart();
    vi.runAllTimers();
    expect(gate.canStart).toBe(false);
    expect(restart).toHaveBeenCalledTimes(2);
    gate.dispose();
  });

  it('keeps the same host during keychain authorization and catches up once', () => {
    const restart = vi.fn();
    const gate = new DevelopmentBuildGate(restart);
    gate.compilerLine('Found 0 errors. Watching for file changes.');
    vi.runAllTimers();
    gate.holdHostStartup();
    for (let edit = 0; edit < 3; edit++) {
      gate.compilerLine('Found 0 errors. Watching for file changes.');
      vi.advanceTimersByTime(60_000);
    }
    expect(restart).toHaveBeenCalledTimes(1);
    gate.finishHostStartup();
    vi.runAllTimers();
    expect(restart).toHaveBeenCalledTimes(2);
  });

  it('holds a restart timer already armed when a replacement host starts', () => {
    const restart = vi.fn();
    const gate = new DevelopmentBuildGate(restart);
    gate.compilerLine('Found 0 errors. Watching for file changes.');
    gate.holdHostStartup();
    vi.runAllTimers();
    expect(restart).not.toHaveBeenCalled();
    gate.finishHostStartup();
    vi.runAllTimers();
    expect(restart).toHaveBeenCalledTimes(1);
  });

  it('does not restart during supervisor shutdown', () => {
    const restart = vi.fn();
    const gate = new DevelopmentBuildGate(restart);
    gate.compilerLine('Found 0 errors. Watching for file changes.');
    gate.dispose();
    gate.compilerLine('Found 0 errors. Watching for file changes.');
    gate.requestRestart();
    vi.runAllTimers();
    expect(restart).not.toHaveBeenCalled();
    expect(gate.canStart).toBe(false);
  });

  it('lets the API finish booting when more successful builds arrive immediately', () => {
    const restart = vi.fn();
    const gate = new DevelopmentBuildGate(restart);
    gate.compilerLine('Found 0 errors. Watching for file changes.');
    vi.advanceTimersByTime(5000);
    expect(restart).toHaveBeenCalledTimes(1);
    gate.compilerLine('File change detected. Starting incremental compilation...');
    gate.compilerLine('Found 0 errors. Watching for file changes.');
    vi.advanceTimersByTime(29000);
    expect(restart).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1000);
    expect(restart).toHaveBeenCalledTimes(2);
    gate.dispose();
  });
});
