import type { AgentCard } from '@a2a-js/sdk';
import type { A2ATransportPrincipal } from './authz.js';

/**
 * AgentCard projection source. The card served on the wire is projected from
 * PUBLISHED, authorized agent installations — never hand-written config, and
 * never anything the caller's own body claims. Only capabilities this adapter
 * actually implements are declared (streaming: true because the JSON-RPC SSE
 * path is real; push notifications and extended card: false).
 */

export interface A2APublishedAgent {
  /** Stable endpoint key: the card is served at /a2a/<agentKey>/. */
  readonly agentKey: string;
  readonly publicCard?: boolean;
  readonly security?: Pick<AgentCard, 'securityRequirements' | 'securitySchemes'>;
  readonly name: string;
  readonly description: string;
  readonly version: string;
  readonly skills: readonly {
    readonly id: string;
    readonly name: string;
    readonly description: string;
    readonly tags: readonly string[];
  }[];
  readonly defaultInputModes: readonly string[];
  readonly defaultOutputModes: readonly string[];
  /** Tool set submitted with runs of this agent (run-declared tool policy). */
  readonly tools: readonly string[];
  /** E01 agent context when the publication pins an installation; null for free agents. */
  readonly agent: { readonly agentId: string; readonly installationId: string } | null;
}

export interface A2ACardSource {
  findPublishedAgent?(
    agentKey: string,
    principal: A2ATransportPrincipal | null
  ): Promise<A2APublishedAgent | null>;
  /**
   * Published agents visible to this principal (the port applies publication
   * and authorization itself — an empty answer is a valid, empty card).
   */
  listPublishedAgents(principal: A2ATransportPrincipal | null): Promise<A2APublishedAgent[]>;
}

export interface AgentCardProjectionInput {
  readonly agent: A2APublishedAgent;
  /** Absolute URL of this agent's JSON-RPC endpoint (deployment fact). */
  readonly url: string;
}

export const A2A_JSONRPC_BINDING = 'JSONRPC';
export const A2A_PROTOCOL_VERSION = '1.0';

/**
 * Per-agent JSON-RPC endpoint URL. Default convention: config.baseUrl is the
 * A2A mount prefix (e.g. "http://host:port/a2a") and the endpoint is
 * "<prefix>/<agentKey>/jsonrpc" — exactly the route the HTTP bridge serves.
 */
export function agentEndpointUrl(
  baseUrl: string,
  agentKey: string,
  urlFor?: (agentKey: string) => string
): string {
  const configured = urlFor?.(agentKey);
  if (configured) return configured;
  return `${baseUrl.replace(/\/+$/, '')}/${agentKey}/jsonrpc`;
}

/** Projects the wire card. Capabilities mirror the adapter's real surface. */
export function projectAgentCard(input: AgentCardProjectionInput): AgentCard {
  return {
    name: input.agent.name,
    description: input.agent.description,
    version: input.agent.version,
    provider: undefined,
    supportedInterfaces: [
      {
        url: input.url,
        protocolBinding: A2A_JSONRPC_BINDING,
        tenant: '',
        protocolVersion: A2A_PROTOCOL_VERSION
      }
    ],
    capabilities: {
      streaming: true,
      pushNotifications: false,
      extendedAgentCard: false,
      extensions: []
    },
    securitySchemes: input.agent.security?.securitySchemes ?? {},
    securityRequirements: input.agent.security?.securityRequirements ?? [],
    defaultInputModes: [...input.agent.defaultInputModes],
    defaultOutputModes: [...input.agent.defaultOutputModes],
    skills: input.agent.skills.map((skill) => ({
      id: skill.id,
      name: skill.name,
      description: skill.description,
      tags: [...skill.tags],
      examples: [],
      inputModes: [...input.agent.defaultInputModes],
      outputModes: [...input.agent.defaultOutputModes],
      securityRequirements: []
    })),
    signatures: []
  };
}
