import { sha256Hex } from './sha256.js';

/** Default catalog fields for a model on a saved connection, whether listed or added by ID. */
export function providerCatalogModel<Protocol extends string>(input: {
  providerId: string;
  providerKey: string;
  modelId?: string;
  upstreamModelId: string;
  protocol: Protocol;
  type?: string;
  displayName?: string | null | undefined;
  contextLength?: number | null | undefined;
  maxOutputTokens?: number | null | undefined;
}) {
  const prefix = input.providerKey + ':';
  const alias = prefix + input.upstreamModelId;
  return {
    providerId: input.providerId,
    modelId:
      input.modelId ?? (alias.length <= 255 ? alias : prefix + sha256Hex(input.upstreamModelId)),
    upstreamModelId: input.upstreamModelId,
    name: (input.displayName || input.upstreamModelId).slice(0, 200),
    protocol: input.protocol,
    modelTypes: [input.type ?? 'text'],
    modelFeatures: input.protocol === 'dashscope.asr.realtime' ? ['realtime-transcription'] : [],
    ...(input.contextLength ? { contextLength: input.contextLength } : {}),
    ...(input.maxOutputTokens ? { maxOutputTokens: input.maxOutputTokens } : {})
  };
}
