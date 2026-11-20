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
export const linkeeMemConnection = {
  serverName: 'linkeemem',
  profile: '2025-06-18'
} as const;

export function linkeeMemWorkspaceHref(libraryId?: string | null, view?: LibrarySection) {
  const query = new URLSearchParams({ section: linkeeMemConnection.serverName });
  if (libraryId) query.set('library', libraryId);
  if (libraryId && view) query.set('view', view);
  return '/market/plugins?' + query;
}

export function isLinkeeMemRegistration(packageKey: string, componentId: string) {
  return (
    (packageKey === linkeeMemConnection.serverName ||
      /^custom-mcp-[a-f0-9]{40}$/.test(packageKey)) &&
    componentId === 'mcp:' + linkeeMemConnection.serverName
  );
}

export type LibrarySection = 'graph' | 'memories' | 'passages' | 'experiences' | 'skills';
export interface LibraryAccess {
  sections: LibrarySection[];
  createExperience: boolean;
  saveSkill: boolean;
}

export interface MemoryLibraryRegistration {
  coreMemoryClient?: true;
  installationId: string;
  packageId: string;
  packageKey: string;
  name: string;
  status: string;
  access: LibraryAccess;
  canBrowse: boolean;
  serverOrigin?: string;
  /** Present only for a live binding of this installation revision. */
  availableToolCount?: number;
}

export type MemoryServerStatus = {
  state: 'running' | 'client' | 'connected' | 'embedded' | 'stopped' | 'failed' | 'unavailable';
  reason?: 'engine' | 'listener' | 'discovery' | 'connection' | 'host';
  endpoint?: string;
  requiresAuthorization?: boolean;
  installationId?: string;
  origin?: string;
};
