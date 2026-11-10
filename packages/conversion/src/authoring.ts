import type { TargetKind } from './types.js';

/**
 * Authoring plugin pins (P21e), ported from the legacy Go
 * `capabilityconversion/domain/authoring.go`. These are the catalog plugin
 * keys / MCP server identities the construction agent may call for each
 * target kind. "all" is never a substitute.
 */

export const PLUGIN_AGENT_AUTHORING = 'agent_authoring';
export const PLUGIN_SKILL_AUTHORING = 'plugin_authoring';
export const PLUGIN_WORKFLOW_AUTHORING = 'workflow_authoring';
export const PLUGIN_PACKAGE_AUTHORING = 'package_authoring';
export const PLUGIN_WORKSPACE_BUILDER = 'workspace-builder';

/** The one catalog plugin the construction agent may use for the kind. */
export function authoringPluginKey(kind: TargetKind): string {
  switch (kind) {
    case 'agent':
      return PLUGIN_AGENT_AUTHORING;
    case 'skill':
      return PLUGIN_SKILL_AUTHORING;
    case 'workflow':
      return PLUGIN_WORKFLOW_AUTHORING;
    case 'plugin':
      return PLUGIN_PACKAGE_AUTHORING;
  }
}

/** MCP server identity behind the authoring plugin key. */
export function authoringMCPIdentity(kind: TargetKind): string {
  switch (kind) {
    case 'agent':
      return 'agent-authoring';
    case 'skill':
      return 'skills-admin';
    case 'workflow':
      return 'workflow-authoring';
    case 'plugin':
      return 'plugin-authoring';
  }
}

/** Hosted-workspace tool pin for the kind. */
export function authoringMCPAllowlist(kind: TargetKind): string[] {
  const identity = authoringMCPIdentity(kind);
  return identity === '' ? [] : [`mcp:${identity}:*`];
}
