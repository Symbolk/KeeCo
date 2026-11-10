import type { NativeModelCall, NativeModelRequest } from '@keeco/agent-protocol';
import {
  executeNativeModel,
  lookupProtocol,
  validateEmbeddingInput,
  validateEmbeddingResponse,
  ProviderHttpError,
  isLanguageProtocol,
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
import {
  checkModelContent,
  nativeContentChannels,
  nativeContentText,
  opaqueModelMedia,
  readModelContentPolicy,
  readPolicyResponse
} from './model-content-policy.js';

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
    let contentPolicy = await readModelContentPolicy(deps.store, binding.model.tenantId);
    const inspectInput = async () => {
      contentPolicy = await readModelContentPolicy(deps.store, binding.model.tenantId);
      if (!contentPolicy.dlpEnabled) return;
      if (
        input.request.body instanceof FormData ||
        opaqueModelMedia(input.request.body) ||
        (!embedding && !isLanguageProtocol(protocol.id) && protocol.role !== 'rerank')
      )
        throw new ProviderHttpError(
          'model_dlp_transport_unsupported',
          403,
          'Model content policy requires inspectable text input and output'
        );
      checkModelContent(contentPolicy, input.request.body, 'input');
    };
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
        await inspectInput();
      },
      onSettled: (settled) => {
        if ((embedding || contentPolicy.dlpEnabled) && settled.status === 'succeeded') {
          receipt = settled;
          return Promise.resolve();
        }
        return lifecycle?.settle(settled) ?? Promise.resolve();
      },
      beforeSend: async () => {
        await lifecycle?.beforeSend?.();
        await inspectInput();
      },
      onResponse: async (upstreamRequestId) => {
        await lifecycle?.onResponse?.(upstreamRequestId);
      }
    });
    if (!embedding && !contentPolicy.dlpEnabled) return result;
    try {
      const bytes = await readPolicyResponse(result.body, input.request.signal);
      const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      const outputPolicy = await readModelContentPolicy(deps.store, binding.model.tenantId);
      checkModelContent(outputPolicy, text, 'output');
      // SSE fragments may divide a forbidden phrase across separate JSON chunks.
      // Decode and join text fields before releasing any native response bytes.
      if (
        outputPolicy.dlpEnabled &&
        result.headers['content-type']?.includes('text/event-stream')
      ) {
        const fragments: string[] = [];
        const channels = new Map<string, string>();
        for (const line of text.split(/\r?\n/)) {
          if (!line.startsWith('data:')) continue;
          const data = line.slice(5).trim();
          if (data && data !== '[DONE]') {
            const decoded: unknown = JSON.parse(data);
            if (opaqueModelMedia(decoded))
              throw new ProviderHttpError(
                'model_dlp_transport_unsupported',
                403,
                'Model content policy requires inspectable text input and output'
              );
            checkModelContent(outputPolicy, decoded, 'output');
            fragments.push(nativeContentText(decoded));
            for (const [channel, fragment] of nativeContentChannels(decoded))
              channels.set(channel, (channels.get(channel) ?? '') + fragment);
          }
        }
        checkModelContent(outputPolicy, fragments.join(''), 'output');
        for (const text of channels.values()) checkModelContent(outputPolicy, text, 'output');
      } else if (outputPolicy.dlpEnabled) {
        const decoded: unknown = JSON.parse(text);
        if (opaqueModelMedia(decoded))
          throw new ProviderHttpError(
            'model_dlp_transport_unsupported',
            403,
            'Model content policy requires inspectable text input and output'
          );
        checkModelContent(outputPolicy, decoded, 'output');
        checkModelContent(outputPolicy, nativeContentText(decoded), 'output');
      }
      if (embedding)
        validateEmbeddingResponse(JSON.parse(text), input.request.body as Record<string, unknown>);
      if (receipt) await lifecycle?.settle(receipt);
      return { ...result, body: new Response(bytes).body! };
    } catch (error) {
      if (receipt)
        await lifecycle?.settle({
          ...receipt,
          status: 'failed',
          errorCode: error instanceof ProviderHttpError ? error.code : 'provider_invalid_response'
        });
      if (error instanceof ProviderHttpError) throw error;
      throw new ProviderHttpError('provider_invalid_response', 502, 'Invalid embedding response');
    }
  };
}
