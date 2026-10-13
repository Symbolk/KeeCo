import { awaitScheduling } from '@keeco/storage';
import { newEntityId } from '@keeco/ids';
import { QuotaExceededError, type QuotaGuard } from '@keeco/quota';
import { computeCostPicos, decimalToPicos, resolvePricingAt, type TokenUsage } from '@keeco/usage';
import type { AuthorizedModelBinding, AuthorizedNativeBinding } from '@keeco/model-gateway';
import type { ModelGenerateRequest } from '@keeco/agent-protocol';
import type { NativeModelRequest } from '@keeco/agent-protocol';

export function boundNativeProviderRequest(
  binding: AuthorizedNativeBinding,
  request: NativeModelRequest
): { input: number; output: number } | undefined {
  if (
    !(binding.provider.tpmLimit || binding.provider.spendLimitMicros) ||
    request.operation === 'count_tokens'
  )
    return;
  if (request.body instanceof FormData || !binding.model.contextLength)
    throw new ProviderBudgetError('provider_budget_operation_unverifiable');
  const body = request.body;
  if (request.protocol === 'openai.embeddings') {
    const value = body['input'];
    const count = Array.isArray(value) && typeof value[0] !== 'number' ? value.length : 1;
    return { input: binding.model.contextLength * count, output: 0 };
  }
  if (
    ![
      'openai.chat',
      'ark.chat',
      'openai.responses',
      'anthropic.messages',
      'gemini.generate_content'
    ].includes(request.protocol) ||
    !binding.model.maxOutputTokens
  )
    throw new ProviderBudgetError('provider_budget_operation_unverifiable');
  const generation = body['generationConfig'] as Record<string, unknown> | undefined;
  if (
    [body['n'], body['best_of'], generation?.['candidateCount']].some(
      (n) => n !== undefined && n !== 1
    ) ||
    (Array.isArray(body['modalities']) && body['modalities'].some((x) => x !== 'text')) ||
    (Array.isArray(generation?.['responseModalities']) &&
      generation!['responseModalities'].some((x) => x !== 'TEXT')) ||
    (Array.isArray(body['tools']) &&
      body['tools'].some(
        (tool) =>
          tool &&
          typeof tool === 'object' &&
          ('type' in tool
            ? !['function', 'custom'].includes(String(tool.type))
            : !('input_schema' in tool))
      ))
  )
    throw new ProviderBudgetError('provider_budget_operation_unverifiable');
  let output = binding.model.maxOutputTokens;
  for (const n of [
    body['max_tokens'],
    body['max_completion_tokens'],
    body['max_output_tokens'],
    generation?.['maxOutputTokens']
  ]) {
    if (n === undefined) continue;
    if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 1)
      throw new ProviderBudgetError('provider_budget_capacity_invalid');
    output = Math.min(output, n);
  }
  delete body['max_tokens'];
  delete body['max_completion_tokens'];
  delete body['max_output_tokens'];
  if (request.protocol === 'openai.responses') body['max_output_tokens'] = output;
  else if (request.protocol === 'gemini.generate_content')
    body['generationConfig'] = { ...generation, maxOutputTokens: output };
  else body['max_tokens'] = output;
  return { input: binding.model.contextLength, output };
}

/** Explicit resource caps opt into bounded provider work. Uncapped providers
 * retain their existing full-output behavior. */
export function providerBudgetRequest(
  binding: AuthorizedNativeBinding,
  request: ModelGenerateRequest
): ModelGenerateRequest {
  if (!(binding.provider.tpmLimit || binding.provider.spendLimitMicros)) return request;
  const input = binding.model.contextLength,
    output = binding.model.maxOutputTokens;
  if (!input || !output) throw new ProviderBudgetError('provider_budget_capacity_unavailable');
  return {
    ...request,
    callBudget: request.callBudget ?? {
      maxInputTokens: input,
      maxOutputTokens: output,
      inputAccounting: 'capacity-reservation'
    }
  };
}

/** Upper-bound admission, distinct from billing. Unknown usage retains the hold. */
export async function reserveProviderBudget(
  quota: QuotaGuard,
  binding: AuthorizedNativeBinding,
  request?: ModelGenerateRequest,
  bounds?: { input: number; output: number },
  requestId?: string
): Promise<(usage: TokenUsage | null) => Promise<void>> {
  const tpm = binding.provider.tpmLimit ?? 0,
    spend = binding.provider.spendLimitMicros ?? 0;
  if (tpm < 1 && spend < 1) return async () => {};
  const store = quota.reservations;
  if (!store) throw new ProviderBudgetError('provider_budget_reservation_unavailable');
  // Counting happens at the guarded dispatch boundary. Estimates are never
  // treated as upper bounds; without one reserve the provider's full capacity.
  const count = request?.contextBudget?.count;
  const input =
    bounds?.input ??
    (count && count.precision !== 'estimate' ? count.upperBound : binding.model.contextLength);
  const output =
    bounds?.output ??
    request?.callBudget?.outputReservationTokens ??
    request?.callBudget?.maxOutputTokens ??
    binding.model.maxOutputTokens;
  if (
    input == null ||
    output == null ||
    input < 0 ||
    output < 0 ||
    !Number.isSafeInteger(input + output) ||
    input + output < 1
  )
    throw new ProviderBudgetError('provider_budget_capacity_unavailable');
  const tokens = input + output;
  const pricing = resolvePricingAt(binding.model.pricing, new Date());
  let maxPrice = 0n;
  if (spend > 0) {
    if (
      !pricing ||
      !pricing['currency'] ||
      pricing['inputPer1k'] == null ||
      (output > 0 && pricing['outputPer1k'] == null)
    )
      throw new ProviderBudgetError('provider_budget_pricing_unavailable');
    for (const field of [
      'inputPer1k',
      'outputPer1k',
      'implicitCacheHitPer1k',
      'explicitCacheReadPer1k',
      'cacheCreationPer1k',
      'reasoningOutputPer1k',
      'imageOutputPer1k'
    ]) {
      if (pricing[field] == null) continue;
      const rate = decimalToPicos(String(pricing[field]));
      if (rate < 0n) throw new ProviderBudgetError('provider_budget_pricing_invalid');
      if (rate > maxPrice) maxPrice = rate;
    }
  }
  const cost = Number((maxPrice * BigInt(tokens) + 999_999_999n) / 1_000_000_000n);
  if (!Number.isSafeInteger(cost)) throw new ProviderBudgetError('provider_budget_cost_overflow');
  const holds: { id: string; kind: 'tokens' | 'cost' }[] = [];
  try {
    for (const item of [
      { kind: 'tokens' as const, limit: tpm, amount: tokens, windowMs: 60_000 },
      { kind: 'cost' as const, limit: spend, amount: cost, windowMs: 86_400_000 }
    ]) {
      if (item.limit < 1 || item.amount === 0) continue;
      const id = newEntityId();
      if (
        !(await store.reserve({
          id,
          tenantId: binding.provider.tenantId,
          ...(requestId ? { requestId } : {}),
          bucket: `provider:${binding.provider.id}:${item.kind}`,
          limit: item.limit,
          amount: item.amount,
          windowMs: item.windowMs
        }))
      )
        throw new QuotaExceededError(`provider:${binding.provider.id}:${item.kind}`, item.windowMs);
      holds.push({ id, kind: item.kind });
    }
  } catch (error) {
    await Promise.allSettled(holds.map((hold) => store.settle(hold.id, 0)));
    throw error;
  }
  let settled = false;
  return async (usage) => {
    if (settled) return;
    const priced =
      usage && pricing
        ? computeCostPicos(pricing, usage, {
            protocol: binding.route.protocol,
            providerKey: binding.provider.providerKey
          })
        : null;
    const actualCost = priced ? Number((priced.picos + 999_999n) / 1_000_000n) : null;
    await Promise.all(
      holds.map((hold) =>
        store.settle(hold.id, hold.kind === 'tokens' ? (usage?.totalTokens ?? null) : actualCost)
      )
    );
    settled = true;
  };
}

class ProviderBudgetError extends Error {
  readonly httpStatus = 503;
  constructor(readonly code: string) {
    super(code);
  }
}

/** Shared by direct gateway, native operations, workflow and harness model calls. */
export async function scheduleProviderCall(
  quota: QuotaGuard,
  binding: Pick<AuthorizedModelBinding, 'provider'>,
  actor: string,
  signal?: AbortSignal,
  requestId?: string
): Promise<() => Promise<void>> {
  if (!quota.scheduler) return async () => {};
  const provider = await awaitScheduling(
    quota.scheduler,
    {
      id: newEntityId(),
      ...(requestId ? { requestId } : {}),
      resource: `provider:${binding.provider.tenantId}:${binding.provider.id}`,
      actor,
      limit: 16,
      actorLimit: 4
    },
    signal
  );
  try {
    const global = await awaitScheduling(
      quota.scheduler,
      {
        id: newEntityId(),
        ...(requestId ? { requestId } : {}),
        resource: 'model-dispatch',
        actor,
        limit: 32,
        actorLimit: 4
      },
      signal
    );
    return async () => {
      const results = await Promise.allSettled([provider(), global()]);
      const errors = results.filter((result) => result.status === 'rejected');
      if (errors.length)
        throw new AggregateError(
          errors.map((result) => result.reason),
          'capacity_release_unconfirmed'
        );
    };
  } catch (error) {
    await provider();
    throw error;
  }
}
