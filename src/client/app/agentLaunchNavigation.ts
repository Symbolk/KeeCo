import type { AgentLaunchResult } from '@tlaic/shared/api';
import { agentMarketLaunchPath } from './pages/marketRoutes';
import { externalHostname, isSameOriginUrl } from './utils/externalLaunch';

export interface AgentLaunchSummary {
  id: string;
  name: string;
  subtitle?: string;
  avatarUrl?: string;
}

interface AgentCatalogLaunchProjection {
  launchMode?: string;
  launchRoute?: string;
  runtimeProvider?: string;
  runtimeClass?: string;
}

export interface AgentMentionNavigationState {
  mentionAgent: AgentLaunchSummary;
}

export type AgentLaunchDestination =
  | { kind: 'internal'; to: string }
  | { kind: 'same-origin'; url: string }
  | { kind: 'external'; url: string; host: string }
  | { kind: 'invalid' };

export function agentLaunchPath(agentId: string) {
  return agentMarketLaunchPath(agentId);
}

export function isRegularPlatformNativeAgent(agent: AgentCatalogLaunchProjection): boolean {
  const route = agent.launchRoute?.trim() ?? '';
  return (
    agent.launchMode === 'internal_route' &&
    agent.runtimeProvider === 'builtin_page' &&
    agent.runtimeClass === 'internal-page' &&
    (route === '' || route === '/agent')
  );
}

export function agentMentionNavigationState(
  agent: AgentLaunchSummary
): AgentMentionNavigationState {
  return { mentionAgent: agent };
}

export function readAgentMentionNavigationState(state: unknown): AgentLaunchSummary | undefined {
  if (!isRecord(state) || !isRecord(state.mentionAgent)) return undefined;
  const id = stringValue(state.mentionAgent.id);
  const name = stringValue(state.mentionAgent.name);
  if (!id || !name) return undefined;
  return {
    id,
    name,
    subtitle: stringValue(state.mentionAgent.subtitle),
    avatarUrl: stringValue(state.mentionAgent.avatarUrl)
  };
}

export function resolveAgentLaunchDestination(result: AgentLaunchResult): AgentLaunchDestination {
  const target = result.routePath?.trim() || result.targetUrl?.trim();
  if (!target) return { kind: 'invalid' };

  if (/^https?:\/\//i.test(target)) {
    if (isSameOriginUrl(target)) {
      return { kind: 'same-origin', url: target };
    }
    const host = externalHostname(target);
    return host ? { kind: 'external', url: target, host } : { kind: 'invalid' };
  }

  const installationId = result.installationId?.trim() || result.agentId?.trim();
  if (target === '/agent') {
    if (!installationId) return { kind: 'invalid' };
    return {
      kind: 'internal',
      to: `/agent?id=${encodeURIComponent(installationId)}`
    };
  }

  // Unified launch returns /agent-runtime; app workspace is grant-scoped.
  if (target === '/agent-runtime') {
    if (!installationId) return { kind: 'invalid' };
    if (result.context?.executionMode === 'platform') {
      return {
        kind: 'internal',
        to: `/agent?id=${encodeURIComponent(installationId)}`
      };
    }
    return {
      kind: 'internal',
      to: appendLaunchContext(
        `/workspace?installation=${encodeURIComponent(installationId)}`,
        result.context
      )
    };
  }

  return {
    kind: 'internal',
    to: appendLaunchContext(target, result.context)
  };
}

function appendLaunchContext(target: string, context: Record<string, unknown> | undefined) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(context ?? {})) {
    if (typeof value === 'string' && value.length > 0) {
      params.append(key, value);
    } else if (typeof value === 'number' && Number.isFinite(value)) {
      params.append(key, String(value));
    } else if (typeof value === 'boolean') {
      params.append(key, String(value));
    }
  }

  const query = params.toString();
  if (!query) return target;

  const hashIndex = target.indexOf('#');
  const pathAndSearch = hashIndex >= 0 ? target.slice(0, hashIndex) : target;
  const hash = hashIndex >= 0 ? target.slice(hashIndex) : '';
  const separator = pathAndSearch.includes('?')
    ? pathAndSearch.endsWith('?') || pathAndSearch.endsWith('&')
      ? ''
      : '&'
    : '?';

  return `${pathAndSearch}${separator}${query}${hash}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stringValue(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}
