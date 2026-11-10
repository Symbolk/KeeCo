import type { ModelParameterProfile, ModelProtocol, ModelProtocolCapability } from './api';

const parameterProfileProtocolOrder: readonly ModelProtocol[] = [
  'openai.chat',
  'openai.responses',
  'anthropic.messages',
  'gemini.generate_content',
  'ark.chat'
];

/** Resolve the application-facing profile deterministically before Gateway routing. */
export function resolveModelParameterProfile(
  capabilities?: Partial<Record<ModelProtocol, ModelProtocolCapability>>,
  nativeProtocols: readonly ModelProtocol[] = []
): ModelParameterProfile | undefined {
  const protocols = [...new Set([...nativeProtocols, ...parameterProfileProtocolOrder])];
  for (const protocol of protocols) {
    const profile = capabilities?.[protocol]?.parameterProfile;
    if (profile) return profile;
  }
  return Object.values(capabilities ?? {}).find((capability) => capability?.parameterProfile)
    ?.parameterProfile;
}
