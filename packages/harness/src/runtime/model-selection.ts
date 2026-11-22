import { Service, type Context, type Plugin } from '@keeco/cordis';
import {
  StrategyRegistry,
  strategySnapshot,
  type RuntimeStrategy,
  type StrategyPin,
  type StrategyReceipt
} from './strategy.js';

export type ModelTaskRole = 'main' | 'worker' | 'summary' | 'classification' | 'verification';
export interface ModelSelectionCandidate {
  readonly key: string;
  readonly capabilities: readonly string[];
  readonly contextWindowTokens: number | null;
  readonly maxOutputTokens: number | null;
  /** Micro-currency units per million tokens; null/omitted means unknown. Same currency within a request. */
  readonly price?: { readonly input: number; readonly output: number; readonly cacheRead?: number };
}
export interface ModelSelectionInput {
  readonly role: ModelTaskRole;
  readonly candidates: readonly ModelSelectionCandidate[];
  readonly requiredCapabilities: readonly string[];
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly defaultKey: string;
  /** Explicit selection is mandatory; a policy cannot replace it. */
  readonly explicitKey?: string;
  /** Host policy preference for this role, not a grant to add candidates. */
  readonly preferredKey?: string;
  readonly previous?: { readonly key: string; readonly cachedInputTokens: number };
  readonly minimumSavingsRatio?: number;
  /** User-defined precedence, evaluated only with the priority strategy. */
  readonly orderedKeys?: readonly string[];
  /** A catalog may omit limits. The original dispatch still checks known bounds. */
  readonly allowUnknownDefaultCapacity?: boolean;
}
export interface ModelSelectionResult {
  readonly key: string;
  readonly reason:
    | 'explicit'
    | 'priority'
    | 'role'
    | 'default'
    | 'cost'
    | 'cache-retained'
    | 'retained'
    | 'cost-unknown'
    | 'policy';
  readonly estimatedCostMicros: number | null;
  readonly receipt: StrategyReceipt;
}
export const DEFAULT_MODEL_SELECTION: StrategyPin = Object.freeze({
  id: 'model.role-cost',
  version: '1'
});

export const PRIORITY_MODEL_SELECTION: StrategyPin = Object.freeze({
  id: 'model.priority',
  version: '1'
});
const priorityModelStrategy: RuntimeStrategy<ModelSelectionInput, string> = {
  ...PRIORITY_MODEL_SELECTION,
  evaluate(input) {
    return (
      input.explicitKey ??
      input.orderedKeys?.find((key) => input.candidates.some((c) => c.key === key)) ??
      input.defaultKey
    );
  }
};

export function estimateModelSelectionCost(
  candidate: ModelSelectionCandidate,
  input: ModelSelectionInput
): number | null {
  if (!candidate.price) return null;
  const cached = input.previous?.key === candidate.key ? input.previous.cachedInputTokens : 0;
  if (cached > 0 && candidate.price.cacheRead === undefined) return null;
  return (
    ((input.inputTokens - cached) * candidate.price.input +
      cached * (candidate.price.cacheRead ?? 0) +
      input.outputTokens * candidate.price.output) /
    1_000_000
  );
}
export const roleCostModelStrategy: RuntimeStrategy<ModelSelectionInput, string> = {
  ...DEFAULT_MODEL_SELECTION,
  evaluate(input) {
    if (input.explicitKey) return input.explicitKey;
    if (input.preferredKey) return input.preferredKey;
    const baseline = input.candidates.find(
      (c) => c.key === (input.previous?.key ?? input.defaultKey)
    )!;
    const baselineCost = estimateModelSelectionCost(baseline, input);
    if (baselineCost === null || baselineCost === 0) return baseline.key;
    const cheapest = input.candidates
      .map((candidate) => ({ candidate, cost: estimateModelSelectionCost(candidate, input) }))
      .filter(
        (entry): entry is { candidate: ModelSelectionCandidate; cost: number } =>
          entry.cost !== null
      )
      .sort((a, b) => a.cost - b.cost)[0]!;
    return cheapest.cost < baselineCost * (1 - (input.minimumSavingsRatio ?? 0.1))
      ? cheapest.candidate.key
      : baseline.key;
  }
};

declare module '@keeco/cordis' {
  interface Context {
    modelSelection: ModelSelectionService;
  }
}

/** Pre-binding selection only. The caller reauthorizes and seals the returned candidate. */
export class ModelSelectionService extends Service {
  private readonly strategies: StrategyRegistry<ModelSelectionInput, string>;
  constructor(ctx: Context) {
    super(ctx, 'modelSelection');
    this.strategies = new StrategyRegistry(ctx);
  }
  register(strategy: RuntimeStrategy<ModelSelectionInput, string>) {
    return this.strategies.register(strategy, this.ctx);
  }
  async select(
    input: ModelSelectionInput,
    signal: AbortSignal,
    pin = DEFAULT_MODEL_SELECTION
  ): Promise<ModelSelectionResult> {
    const stable = strategySnapshot(input);
    const validCount = (n: number) => Number.isSafeInteger(n) && n >= 0;
    if (
      !['main', 'worker', 'summary', 'classification', 'verification'].includes(stable.role) ||
      !validCount(stable.inputTokens) ||
      !validCount(stable.outputTokens) ||
      !Number.isFinite(stable.minimumSavingsRatio ?? 0) ||
      (stable.minimumSavingsRatio ?? 0) < 0 ||
      (stable.minimumSavingsRatio ?? 0) > 1 ||
      (stable.previous &&
        (!validCount(stable.previous.cachedInputTokens) ||
          stable.previous.cachedInputTokens > stable.inputTokens))
    )
      throw new Error('model_selection_invalid_input');
    if (
      new Set(stable.candidates.map((c) => c.key)).size !== stable.candidates.length ||
      stable.candidates.some(
        (c) =>
          !c.key ||
          (c.contextWindowTokens !== null && !validCount(c.contextWindowTokens)) ||
          (c.maxOutputTokens !== null && !validCount(c.maxOutputTokens)) ||
          (c.price && Object.values(c.price).some((n) => !Number.isFinite(n) || n < 0))
      )
    )
      throw new Error('model_selection_invalid_candidates');
    const candidates = stable.candidates.filter((c) => {
      const allowUnknown =
        pin.id === PRIORITY_MODEL_SELECTION.id ||
        (stable.allowUnknownDefaultCapacity === true && c.key === stable.defaultKey);
      return (
        (c.contextWindowTokens === null
          ? allowUnknown
          : c.contextWindowTokens >= stable.inputTokens + stable.outputTokens) &&
        (c.maxOutputTokens === null ? allowUnknown : c.maxOutputTokens >= stable.outputTokens) &&
        stable.requiredCapabilities.every((capability) => c.capabilities.includes(capability))
      );
    });
    for (const key of [stable.explicitKey, stable.preferredKey])
      if (key !== undefined && !candidates.some((c) => c.key === key))
        throw new Error('model_selection_required_candidate_unavailable');
    // No implicit fallback when the configured baseline is unavailable.
    if (
      !candidates.some(
        (c) => c.key === (stable.explicitKey ?? stable.preferredKey ?? stable.defaultKey)
      ) &&
      !(
        pin.id === PRIORITY_MODEL_SELECTION.id &&
        candidates.some((c) => stable.orderedKeys?.includes(c.key))
      )
    )
      throw new Error('model_selection_default_unavailable');
    const { previous: _previous, ...rest } = stable;
    const request: ModelSelectionInput = {
      ...rest,
      candidates,
      ...(stable.previous && candidates.some((c) => c.key === stable.previous!.key)
        ? { previous: stable.previous }
        : {})
    };
    const { value: key, receipt } = await this.strategies.evaluate(pin, request, signal);
    const selected = candidates.find((c) => c.key === key);
    if (!selected || (stable.explicitKey !== undefined && stable.explicitKey !== key))
      throw new Error('model_selection_invalid_result');
    const estimatedCostMicros = estimateModelSelectionCost(selected, request);
    if (estimatedCostMicros !== null && !Number.isFinite(estimatedCostMicros))
      throw new Error('model_selection_invalid_cost');
    return strategySnapshot({
      key,
      receipt,
      estimatedCostMicros,
      reason: stable.explicitKey
        ? 'explicit'
        : pin.id === PRIORITY_MODEL_SELECTION.id
          ? stable.orderedKeys?.includes(key)
            ? 'priority'
            : 'default'
          : pin.id !== DEFAULT_MODEL_SELECTION.id || pin.version !== DEFAULT_MODEL_SELECTION.version
            ? 'policy'
            : stable.preferredKey === key
              ? 'role'
              : estimatedCostMicros === null
                ? 'cost-unknown'
                : request.previous?.key === key
                  ? request.previous.cachedInputTokens > 0
                    ? 'cache-retained'
                    : 'retained'
                  : key === stable.defaultKey
                    ? 'default'
                    : 'cost'
    });
  }
}

export const modelSelectionPlugin: Plugin.Object = {
  name: 'model-selection',
  apply(ctx) {
    const service = new ModelSelectionService(ctx);
    service.register(roleCostModelStrategy);
    service.register(priorityModelStrategy);
  }
};
export function createModelSelectionPlugin(
  strategy: RuntimeStrategy<ModelSelectionInput, string>
): Plugin.Object {
  return {
    name: `model-selection:${strategy.id}:${strategy.version}`,
    inject: ['modelSelection'],
    apply(ctx) {
      ctx.modelSelection.register(strategy);
    }
  };
}
