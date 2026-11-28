import { Service, type Context, type Plugin } from '@keeco/cordis';
import {
  modelRoutingSettingsSchema,
  type ModelRoutingDecisionSnapshot,
  type ModelRoutingSettings,
  type SessionModelRoute
} from '@keeco/contracts';
import {
  PRIORITY_MODEL_SELECTION,
  estimateModelSelectionCost,
  sealModelDispatchInput,
  type ModelSelectionInput,
  type ModelSelectionResult
} from '@keeco/harness';
import type { ModelSelectionRequest, SessionModelSelectionPort } from './model-selection-port.js';

export interface RetainedModelRoute {
  digest: string;
  mode: 'observe' | 'auto';
  selected: ModelSelectionResult;
  applied: ModelSelectionResult;
  modelRoute?: SessionModelRoute;
  snapshot?: ModelRoutingDecisionSnapshot;
  createdAt: string;
}
export interface ModelRoutingStore {
  read(accountId: string): Promise<ModelRoutingSettings>;
  save(accountId: string, settings: ModelRoutingSettings): Promise<ModelRoutingSettings>;
  find(accountId: string, key: string): Promise<RetainedModelRoute | null>;
  retain(accountId: string, key: string, value: RetainedModelRoute): Promise<RetainedModelRoute>;
  recent(accountId: string): Promise<RetainedModelRoute[]>;
  /** Verified historical accounts of this installation owner, for checking an immutable receipt. */
  legacyDigestSubjects?(ownerId: string): Promise<readonly string[]>;
}
export interface ModelRoutingOptions {
  store: ModelRoutingStore;
  account(request: ModelSelectionRequest): Promise<string>;
  /** Authorized, currently executable models; credentials never enter this port. */
  candidates(
    request: ModelSelectionRequest,
    settings: ModelRoutingSettings
  ): Promise<
    ModelSelectionInput & {
      modelNames?: ReadonlyMap<string, string>;
      currency?: string;
      inputEstimateMethod?: 'utf8-bytes';
    }
  >;
}
declare module '@keeco/cordis' {
  interface Context {
    modelRouting: ModelRoutingService;
  }
}
export class ModelRoutingService extends Service implements SessionModelSelectionPort {
  private readonly lifetime = new AbortController();
  constructor(
    ctx: Context,
    private readonly options: ModelRoutingOptions
  ) {
    super(ctx, 'modelRouting');
    ctx.effect(() => () => this.lifetime.abort(new Error('model_routing_unloaded')));
  }
  get available() {
    return !this.lifetime.signal.aborted;
  }
  async select(request: ModelSelectionRequest, signal: AbortSignal) {
    const active = AbortSignal.any([signal, this.lifetime.signal]);
    active.throwIfAborted();
    // Explicit session picks remain on the original authority path.
    if (request.explicitKey && request.explicitKey !== 'auto') return null;
    const account = await this.options.account(request);
    const settings = modelRoutingSettingsSchema.parse(await this.options.store.read(account));
    const digestFor = (subjectId: string) =>
      sealModelDispatchInput({
        strategyInput: {
          account: subjectId,
          tenant: request.principal.tenantId,
          subject: request.principal.subject,
          prompt: request.prompt,
          session: request.sessionId ?? null,
          role: request.role
        }
      }).requestDigest;
    const digest = digestFor(account);
    const previous = await this.options.store.find(account, request.idempotencyKey);
    if (previous && previous.digest !== digest) {
      const aliases = await this.options.store.legacyDigestSubjects?.(account);
      if (!aliases?.some((alias) => digestFor(alias) === previous.digest))
        throw new Error('model_routing_idempotency_conflict');
    }
    if (!previous && settings.mode === 'off') return null;
    const { modelNames, currency, inputEstimateMethod, ...input } = await this.options.candidates(
      previous ? { ...request, explicitKey: previous.applied.key } : request,
      previous
        ? {
            ...settings,
            strategy:
              previous.applied.receipt.id === PRIORITY_MODEL_SELECTION.id ? 'priority' : 'cost',
            candidates: [...new Set([...settings.candidates, previous.applied.key])]
          }
        : settings
    );
    active.throwIfAborted();
    const selection = this.ctx.get('modelSelection');
    if (!selection) throw new Error('model_selection_unavailable');
    const pin = settings.strategy === 'priority' ? PRIORITY_MODEL_SELECTION : undefined;
    if (previous) {
      await selection.select(
        { ...input, explicitKey: previous.applied.key },
        active,
        previous.applied.receipt
      );
      return appliedSelection(previous);
    }
    const selected = await selection.select(
      { ...input, orderedKeys: settings.candidates },
      active,
      pin
    );
    const applied =
      settings.mode === 'observe'
        ? await selection.select({ ...input, explicitKey: input.defaultKey }, active, pin)
        : selected;
    const defaultModel = modelNames?.get(input.defaultKey);
    const selectedModel = modelNames?.get(applied.key);
    const modelRoute =
      settings.mode === 'auto' && applied.key !== input.defaultKey && defaultModel && selectedModel
        ? { defaultModel, selectedModel, reason: applied.reason }
        : undefined;
    const baseline = input.candidates.find((candidate) => candidate.key === input.defaultKey);
    const snapshot: ModelRoutingDecisionSnapshot = {
      settingsRevision: settings.revision,
      defaultKey: input.defaultKey,
      modelNames: Object.fromEntries(
        input.candidates.flatMap(({ key }) => {
          const name = modelNames?.get(key);
          return name ? [[key, name]] : [];
        })
      ),
      role: input.role,
      minimumSavingsRatio: input.minimumSavingsRatio ?? 0.1,
      inputTokens: input.inputTokens,
      outputTokens: input.outputTokens,
      ...(inputEstimateMethod ? { inputEstimateMethod } : {}),
      ...(currency ? { currency } : {}),
      defaultEstimatedCostMicros: baseline ? estimateModelSelectionCost(baseline, input) : null,
      orderedKeys: [...settings.candidates],
      requiredCapabilities: [...input.requiredCapabilities],
      candidates: input.candidates.map((candidate) => ({
        key: candidate.key,
        capabilities: [...candidate.capabilities],
        contextWindowTokens: candidate.contextWindowTokens,
        maxOutputTokens: candidate.maxOutputTokens
      }))
    };
    active.throwIfAborted();
    const retained = await this.options.store.retain(account, request.idempotencyKey, {
      digest,
      mode: settings.mode as 'auto' | 'observe',
      selected,
      applied,
      snapshot,
      ...(modelRoute ? { modelRoute } : {}),
      createdAt: new Date().toISOString()
    });
    if (retained.digest !== digest) throw new Error('model_routing_idempotency_conflict');
    active.throwIfAborted();
    await selection.select(
      { ...input, explicitKey: retained.applied.key },
      active,
      retained.applied.receipt
    );
    return appliedSelection(retained);
  }
}

function appliedSelection(route: RetainedModelRoute) {
  return route.modelRoute ? { ...route.applied, modelRoute: route.modelRoute } : route.applied;
}
export function createModelRoutingPlugin(options: ModelRoutingOptions): Plugin.Object {
  return {
    name: 'model-routing',
    inject: ['modelSelection'],
    apply(ctx) {
      new ModelRoutingService(ctx, options);
    }
  };
}
