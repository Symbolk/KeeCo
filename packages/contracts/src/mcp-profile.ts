export const mcpProfiles = ['2026-07-28', '2025-11-25', '2025-06-18'] as const;
export type McpProfile = (typeof mcpProfiles)[number];
export const defaultMcpProfile = mcpProfiles[0];
