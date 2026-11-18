export const memoryManagement = {
  key: 'keeco.memory',
  name: '记忆',
  version: '0.1.0',
  consequence:
    '停用后停止记忆注入、读写、整理和使用记录查看；已有数据保留。依赖记忆的任务可能等待或失败。',
  href: '/memory/personal'
} as const;

export const memoryProjection = {
  key: memoryManagement.key,
  version: memoryManagement.version,
  uiService: 'memory',
  management: memoryManagement
} as const;

// This identifies the connection preset, never proof of identity or authority.
export const linKeeMemConnection = {
  serverName: 'linkeemem',
  profile: '2025-06-18'
} as const;

export function linKeeMemWorkspaceHref(libraryId?: string | null) {
  const query = new URLSearchParams({ section: linKeeMemConnection.serverName });
  if (libraryId) query.set('library', libraryId);
  return '/market/plugins?' + query;
}

export function isLinKeeMemRegistration(packageKey: string, componentId: string) {
  return (
    (packageKey === linKeeMemConnection.serverName ||
      /^custom-mcp-[a-f0-9]{40}$/.test(packageKey)) &&
    componentId === 'mcp:' + linKeeMemConnection.serverName
  );
}

export type LibrarySection = 'graph' | 'memories' | 'passages' | 'experiences' | 'skills';
export interface LibraryAccess {
  sections: LibrarySection[];
  createExperience: boolean;
  saveSkill: boolean;
}

export interface MemoryLibraryRegistration {
  installationId: string;
  packageId: string;
  packageKey: string;
  name: string;
  status: string;
  access: LibraryAccess;
  canBrowse: boolean;
}
