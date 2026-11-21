import { externalAgentNames } from './external-agents.js';
import type { PluginCatalogTags } from './plugin-capability-declaration.js';

/** Directory of connection targets and host contributions visible to the current actor. */
export interface DiscoveredMcpService {
  name: string;
  url: string;
  /** The local service challenged discovery before the MCP handshake. */
  requiresAuthorization?: true;
}

export interface McpPackageSource {
  digest: string;
  version: string | null;
  publisher?: string;
}

export type McpRegistryEntry = { icon?: string } & (
  | ({ kind: 'discovered'; role: 'client'; managedByMemory?: true } & DiscoveredMcpService)
  | {
      kind: 'connection';
      role: 'client';
      name: string | Record<string, string>;
      summary?: string | Record<string, string>;
      localizedTags?: PluginCatalogTags;
      packageKey: string;
      installationId: string;
      packageSource?: McpPackageSource;
      componentId: string;
      connected: boolean;
      /** This connection was registered separately by its owner. */
      standaloneMcp?: true;
      memoryLibrary?: true;
      /** The single outbound connection selected by the built-in LinkeeMem plugin. */
      coreMemoryClient?: true;
      serverOrigin?: string;
      detectedUrl?: string;
    }
  | {
      kind: 'publication';
      role: 'server';
      name: string | Record<string, string>;
      packageKey: string;
      installationId: string;
      packageSource?: McpPackageSource;
    }
  | {
      kind: 'embedded';
      role: 'server-and-client';
      serviceKey: string;
      upstream?: string;
      version?: string;
      name: string;
      tools: string[];
      managementPath: string;
    }
);

export const mcpFrameworkNames = {
  codex: 'Codex',
  'claude-code': 'Claude Code',
  'claude-desktop': 'Claude Desktop',
  cursor: 'Cursor',
  opencode: 'OpenCode',
  'gemini-cli': 'Gemini CLI',
  'qwen-code': 'Qwen Code',
  'copilot-cli': 'GitHub Copilot CLI'
} as const;
export type McpFramework = keyof typeof mcpFrameworkNames;
export const mcpFrameworks = Object.keys(mcpFrameworkNames) as McpFramework[];
export const mcpClientNames = { ...externalAgentNames, ...mcpFrameworkNames };
export type McpClientKind = keyof typeof mcpClientNames;
export type McpClientInstallations = Partial<Record<McpClientKind, boolean>>;

export function mcpFrameworkForClient(name: string) {
  return mcpFrameworks.find((framework) => mcpFrameworkNames[framework] === name);
}

export interface McpConfiguredPeer {
  name: string;
  framework: McpFramework;
  transport: 'http' | 'sse' | 'stdio';
  origin?: string;
  enabled: boolean;
}

export interface McpClientCall {
  id: string;
  clientId: string;
  client: string;
  lastHandshake: string | null;
  reportedClient: string | null;
  peer: string;
  server: string;
  tool: string;
  scope: string | null;
  outcome: 'succeeded' | 'denied' | 'failed' | 'started';
  at: string;
}

export interface McpRegisteredSource extends McpConfiguredPeer {
  id: string;
  installationId?: string;
}

export interface LocalMcpInventory {
  /** Configuration entries written by this host from plugin sharing receipts. */
  pluginClientNames?: Partial<Record<McpFramework, string[]>>;
  sources?: McpRegisteredSource[];
  listeners: (DiscoveredMcpService & { pid?: number; process?: string; version?: string })[];
  scanFailed: boolean;
  calls: McpClientCall[];
}

export interface McpOutboundCall {
  sessionId: string | null;
  agentId: string | null;
  callerSource: string | null;
  id: string;
  connectionId: string;
  runId: string;
  callId: string;
  tool: string | null;
  state: string;
  at: string;
}
