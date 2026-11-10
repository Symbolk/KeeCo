import type { Context } from '@keeco/cordis';
import { deepFreeze, snapshotJsonValue } from './values.js';
import { sealModelDispatchInput } from '../model-input.js';

/** Strategy identifiers are protocol keys; they are not data entity IDs. */
export interface StrategyPin {
  readonly id: string;
  readonly version: string;
}
export interface RuntimeStrategy<Input, Output> extends StrategyPin {
  evaluate(input: Readonly<Input>, signal: AbortSignal): Output | Promise<Output>;
}
export interface StrategyReceipt extends StrategyPin {
  readonly inputDigest: string;
  readonly elapsedMs: number;
}

export function strategySnapshot<T>(value: T): T {
  const copy = snapshotJsonValue(value);
  if (copy === undefined) throw new Error('strategy_invalid_input');
  return deepFreeze(copy) as T;
}
const keyOf = (pin: StrategyPin) => {
  if (
    ![pin.id, pin.version].every(
      (value) => typeof value === 'string' && value.trim().length > 0 && value.length <= 256
    )
  )
    throw new Error('strategy_invalid_pin');
  return JSON.stringify([pin.id, pin.version]);
};

/** Shared lifecycle only. Each service retains its own typed domain and validation. */
export class StrategyRegistry<Input, Output> {
  private readonly entries = new Map<
    string,
    {
      evaluate: RuntimeStrategy<Input, Output>['evaluate'];
      lifetime: AbortController;
    }
  >();

  constructor(private readonly ctx: Context) {}

  register(strategy: RuntimeStrategy<Input, Output>, owner = this.ctx): () => void {
    const key = keyOf(strategy);
    if (this.entries.has(key)) throw new Error('strategy_already_registered');
    if (typeof strategy.evaluate !== 'function') throw new Error('strategy_invalid_provider');
    const entry = { evaluate: strategy.evaluate.bind(strategy), lifetime: new AbortController() };
    return owner.effect(() => {
      this.entries.set(key, entry);
      return () => {
        entry.lifetime.abort(new Error('strategy_unloaded'));
        this.entries.delete(key);
      };
    }, `strategy:${key}`);
  }

  async evaluate(
    pin: StrategyPin,
    input: Input,
    signal: AbortSignal,
    timeoutMs = 5000
  ): Promise<{ value: Output; receipt: StrategyReceipt }> {
    signal.throwIfAborted();
    const stablePin = strategySnapshot({ id: pin.id, version: pin.version });
    const entry = this.entries.get(keyOf(stablePin));
    if (!entry) throw new Error('strategy_unavailable');
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 120_000)
      throw new Error('strategy_invalid_timeout');
    const snapshot = strategySnapshot(input);
    const inputDigest = sealModelDispatchInput({ strategyInput: snapshot }).requestDigest;
    const startedAt = Date.now();
    const deadline = new AbortController();
    const active = AbortSignal.any([signal, entry.lifetime.signal, deadline.signal]);
    const timer = setTimeout(() => deadline.abort(new Error('strategy_timeout')), timeoutMs);
    let abort: (() => void) | undefined;
    try {
      active.throwIfAborted();
      const value = await Promise.race([
        Promise.resolve().then(() => {
          active.throwIfAborted();
          return entry.evaluate(snapshot, active);
        }),
        new Promise<never>((_, reject) => {
          abort = () => reject(active.reason);
          active.addEventListener('abort', abort, { once: true });
          if (active.aborted) abort();
        })
      ]);
      active.throwIfAborted();
      return {
        value: strategySnapshot(value),
        receipt: { ...stablePin, inputDigest, elapsedMs: Math.max(0, Date.now() - startedAt) }
      };
    } finally {
      clearTimeout(timer);
      if (abort) active.removeEventListener('abort', abort);
    }
  }
}
