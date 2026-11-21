import type { AuthorizedModel, ModelProtocol } from '@keeco/shared/api';

// Keep this priority aligned with modelhub.ProtocolRouteProtocols so browser
// chat and compiled agent executions choose the same native gateway endpoint.
const GENERATIVE_AGENT_PROTOCOLS: readonly ModelProtocol[] = [
  'openai.chat',
  'openai.responses',
  'anthropic.messages',
  'gemini.generate_content'
];

type AgentProtocolEvidence = Pick<
  AuthorizedModel,
  'nativeProtocols' | 'protocolCapabilities' | 'ingressProtocols'
>;

export function selectAgentProtocol(model: AgentProtocolEvidence): ModelProtocol | undefined {
  const nativeProtocols = new Set(model.nativeProtocols ?? []);
  const native = GENERATIVE_AGENT_PROTOCOLS.find((protocol) => nativeProtocols.has(protocol));
  if (native) return native;
  // Models served only through translated lanes (for example ark.chat
  // upstreams executed by the gateway's Eino lane) expose no native edge.
  // They are addressed through the OpenAI-compatible ingress skin, which the
  // gateway translates onto the upstream lane; require the graph to actually
  // open that ingress so the fallback stays fail-closed.
  const ingressProtocols = new Set(model.ingressProtocols ?? []);
  if (ingressProtocols.has('openai.chat')) return 'openai.chat';
  return undefined;
}
