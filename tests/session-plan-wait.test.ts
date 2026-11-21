import { expect, it } from 'vitest';
import { ExecutionCapacity } from '@keeco/agent-runtime';
import { RunExecutionSlot } from '../packages/execution-plane/src/harness/run-execution-slot.js';

it('wakes queued work as soon as a parent parks, before the child settles', async () => {
  const capacity = new ExecutionCapacity(1);
  const child = Promise.withResolvers<string>();
  let releaseChat: (() => void) | null = null;
  const parent = new RunExecutionSlot(capacity, capacity.tryAcquire()!, () => {
    releaseChat = capacity.tryAcquire();
  });
  const pending = parent.wait(() => child.promise, new AbortController().signal);
  expect(releaseChat).toBeTypeOf('function');
  expect(capacity.inFlight).toBe(1);
  child.resolve('ready');
  releaseChat!();
  expect(await pending).toBe('ready');
  parent.dispose();
  expect(capacity.inFlight).toBe(0);
});

it('retains permit accounting if the host scheduler hint throws', async () => {
  const capacity = new ExecutionCapacity(1);
  const parent = new RunExecutionSlot(capacity, capacity.tryAcquire()!, () => {
    throw new Error('scheduler unavailable');
  });
  expect(await parent.wait(async () => 'ready', new AbortController().signal)).toBe('ready');
  expect(capacity.inFlight).toBe(1);
  parent.dispose();
  expect(capacity.inFlight).toBe(0);
});

it('parks a parent, serves another conversation, and queues the wake behind active work', async () => {
  const capacity = new ExecutionCapacity(1);
  const parent = new RunExecutionSlot(capacity, capacity.tryAcquire()!);
  const signal = new AbortController().signal;
  const child = Promise.withResolvers<string>();
  let returned = false;
  const result = parent
    .wait(() => child.promise, signal)
    .then((value) => {
      returned = true;
      return value;
    });
  expect(capacity.inFlight).toBe(0);
  const chat = capacity.tryAcquire()!;
  child.resolve('original-call-result');
  await Promise.resolve();
  expect(returned).toBe(false);
  expect(capacity.tryAcquire()).toBeNull();
  chat();
  expect(await result).toBe('original-call-result');
  expect(capacity.inFlight).toBe(1);
  parent.dispose();
  parent.dispose();
  expect(capacity.inFlight).toBe(0);
});

it.each(['error', 'cancel', 'dispose'] as const)(
  'does not leak a permit on %s during a child wait',
  async (mode) => {
    const capacity = new ExecutionCapacity(1);
    const parent = new RunExecutionSlot(capacity, capacity.tryAcquire()!);
    const abort = new AbortController();
    const child = Promise.withResolvers<never>();
    const result = parent.wait(() => child.promise, abort.signal);
    const rejected = expect(result).rejects.toThrow();
    const chat = capacity.tryAcquire()!;
    if (mode === 'cancel') abort.abort(new Error('canceled'));
    if (mode === 'dispose') parent.dispose();
    child.reject(new Error('child failed'));
    chat();
    await rejected;
    expect(capacity.inFlight).toBe(mode === 'error' ? 1 : 0);
    parent.dispose();
    expect(capacity.inFlight).toBe(0);
  }
);

it('removes an aborted resume from the FIFO without starving the next waiter', async () => {
  const capacity = new ExecutionCapacity(1);
  const active = capacity.tryAcquire()!;
  const abort = new AbortController();
  const canceled = capacity.acquire(abort.signal);
  const rejected = expect(canceled).rejects.toThrow('lost writer');
  const next = capacity.acquire(new AbortController().signal);
  abort.abort(new Error('lost writer'));
  await rejected;
  active();
  const release = await next;
  expect(capacity.inFlight).toBe(1);
  release();
  expect(capacity.inFlight).toBe(0);
});

it('re-enters capacity before surfacing a tool timeout to a still-live parent', async () => {
  const capacity = new ExecutionCapacity(1);
  const slot = new RunExecutionSlot(capacity, capacity.tryAcquire()!);
  const tool = Promise.withResolvers<never>();
  let finished = false;
  const waiting = slot
    .wait(() => tool.promise, new AbortController().signal)
    .finally(() => {
      finished = true;
    });
  const rejected = expect(waiting).rejects.toThrow('tool deadline');
  const chat = capacity.tryAcquire()!;
  tool.reject(new DOMException('tool deadline', 'TimeoutError'));
  await Promise.resolve();
  expect(finished).toBe(false);
  chat();
  await rejected;
  expect(capacity.inFlight).toBe(1);
  slot.dispose();
});
