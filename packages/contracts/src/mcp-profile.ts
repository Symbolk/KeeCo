export const mcpProfiles = ['2026-07-28', '2025-11-25', '2025-06-18'] as const;
export type McpProfile = (typeof mcpProfiles)[number];
export const defaultMcpProfile = mcpProfiles[0];

/** Connection policy is distinct from the protocol version negotiated by the SDK. */
export const mcpConnectionProfiles = ['auto', ...mcpProfiles] as const;
export type McpConnectionProfile = (typeof mcpConnectionProfiles)[number];
export const defaultMcpConnectionProfile: McpConnectionProfile = 'auto';

export interface McpConnectionInfo {
  protocolVersion: string;
  server: { name: string; version: string };
  connectedAt: string;
}
