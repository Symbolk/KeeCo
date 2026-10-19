import type { NativeModelCall, NativeModelRequest } from '@keeco/agent-protocol';
import {
  executeNativeModel,
  lookupProtocol,
  validateEmbeddingInput,
  validateEmbeddingResponse,
  ProviderHttpError,
  type NativeReceipt
} from '@keeco/model-adapters';
import type { ModelCatalogStore } from './catalog/port.js';
import type { ProviderCredentialResolver } from './credentials.js';
import { currentProviderOrFail, type ModelAccessPolicy, type ModelPrincipal } from './resolver.js';
import {
  resolveNativeBinding,
  validateNativeBinding,
  type AuthorizedNativeBinding
} from './native-binding.js';

export interface NativeModelCallDeps {
  store: ModelCatalogStore;
  policy: ModelAccessPolicy;
  credentials: ProviderCredentialResolver;
  onStart?: (
    binding: AuthorizedNativeBinding,
    principal: ModelPrincipal,
    request: NativeModelRequest
  ) => Promise<{
    beforeDispatch?(): Promise<void>;
    beforeSend?(): Promise<void>;
    onResponse?(upstreamRequestId: string): Promise<void>;
    settle(receipt: NativeReceipt): Promise<void>;
  }>;
}

/** The same catalog/grant/credential authority as language dispatch, selected by operation. */
export function createNativeModelCall(deps: NativeModelCallDeps): NativeModelCall {
  return async (input) => {
    const embedding = input.request.protocol === 'openai.embeddings';
    const protocol = lookupProtocol(input.request.protocol);
    if (
      !protocol?.operations.some((item) => item.name === (input.request.operation ?? 'inference'))
    )
      throw new ProviderHttpError(
        'provider_unsupported_protocol',
        400,
        'Unsupported model operation'
      );
    if (embedding) {
      if (input.request.body instanceof FormData)
        throw new ProviderHttpError(
          'provider_unsupported_protocol',
          400,
          'Embedding requires JSON input'
        );
      validateEmbeddingInput(input.request.body);
    }
    const principal = {
      tenantId: input.tenantId,
      userId: input.userId,
      ...(input.accountAuthentication ? { accountAuthentication: input.accountAuthentication } : {})
    };
    const binding = await resolveNativeBinding(
      deps.store,
      deps.policy,
      principal,
      input.modelIdentifier,
      protocol.id
    );
    const provider = await currentProviderOrFail(
      (id) => deps.store.getProvider(binding.provider.tenantId, id),
      binding
    );
    const apiKey = deps.credentials.resolve(provider);
    const lifecycle = await deps.onStart?.(binding, principal, input.request);
    const validate = async () => {
      await validateNativeBinding(deps.store, deps.policy, principal, binding);
      const current = await currentProviderOrFail(
        (id) => deps.store.getProvider(binding.provider.tenantId, id),
        binding
      );
      if (current.credentialRef !== provider.credentialRef)
        throw new Error('provider_credential_changed');
    };
    let receipt: NativeReceipt | undefined;
    const result = await executeNativeModel({
      binding: {
        protocol: binding.route.protocol,
        model: binding.route.upstreamModelId,
        baseUrl: provider.baseUrl,
        apiKey
      },
      request: input.request,
      beforeDispatch: async () => {
        await validate();
        await input.request.validateInput?.(input.request.signal);
        await lifecycle?.beforeDispatch?.();
        // Scheduling can wait: recheck revocation, ownership, limits and credentials after admission.
        await input.request.validateInput?.(input.request.signal);
        await validate();
      },
      onSettled: (settled) => {
        if (embedding && settled.status === 'succeeded') {
          receipt = settled;
          return Promise.resolve();
        }
        return lifecycle?.settle(settled) ?? Promise.resolve();
      },
      beforeSend: async () => {
        await lifecycle?.beforeSend?.();
      },
      onResponse: async (upstreamRequestId) => {
        await lifecycle?.onResponse?.(upstreamRequestId);
      }
    });
    if (!embedding) return result;
    try {
      const bytes = await new Response(result.body).arrayBuffer();
      validateEmbeddingResponse(
        JSON.parse(new TextDecoder().decode(bytes)),
        input.request.body as Record<string, unknown>
      );
      if (receipt) await lifecycle?.settle(receipt);
      return { ...result, body: new Response(bytes).body! };
    } catch (error) {
      if (receipt)
        await lifecycle?.settle({
          ...receipt,
          status: 'failed',
          errorCode: 'provider_invalid_response'
        });
      if (error instanceof ProviderHttpError) throw error;
      throw new ProviderHttpError('provider_invalid_response', 502, 'Invalid embedding response');
    }
  };
}
