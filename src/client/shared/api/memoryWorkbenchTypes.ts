export type MemorySource = string;
export type MemoryKind = 'memory' | 'persona' | 'session' | 'trajectory';
export type MemoryPluginStatus = 'none' | 'pending' | 'synced' | 'error' | 'unknown';
export type MemorySearchMode = 'find' | 'recall';

export interface MemoryLink {
  to: string;
  rel: 'persona' | 'session' | 'source' | 'keyword' | string;
}

export interface MemoryItem {
  id: string;
  occurredAt: string | null;
  title: string;
  summary: string;
  source: MemorySource;
  kind: MemoryKind;
  sessionId?: string;
  sourcePath: string;
  rawMarkdown: string;
  links: MemoryLink[];
  pluginStatus: MemoryPluginStatus;
  sourceChannel?: string;
  attachmentCount?: number;
  trajectoryCount?: number;
  revision?: number;
  updatedAt?: string;
  contentDigest?: string;
  importBatchId?: string;
  latestPush?: {
    id: string;
    itemId: string;
    pluginId: string;
    status: string;
    sessionId?: string;
    error?: string;
    startedAt: string;
    finishedAt?: string;
  };
}

export interface MemoryItemFilters {
  source?: MemorySource;
  kind?: MemoryKind;
  pluginStatus?: MemoryPluginStatus;
  keyword?: string;
  from?: string;
  to?: string;
}

export interface MemoryItemsResponse {
  items: MemoryItem[];
}

export interface MemoryGraphNode {
  id: string;
  label: string;
  kind: MemoryKind | 'user';
}

export interface MemoryGraphEdge {
  id: string;
  source: string;
  target: string;
  rel: string;
}

export interface MemoryGraphResponse {
  nodes: MemoryGraphNode[];
  edges: MemoryGraphEdge[];
}

export interface MemoryImportRequest {
  adapter: string;
  bundleName: string;
  items: MemoryItem[];
}

export interface MemoryImportResponse {
  imported: number;
  items?: MemoryItem[];
}

export interface MemoryImportAdapter {
  id: string;
  name: string;
  description?: string;
  hasSample?: boolean;
}

export interface MemoryPluginDescriptor {
  id?: string;
  name?: string;
  baseUrl?: string;
  status?: 'online' | 'offline';
  error?: string;
  data?: unknown;
}

export interface MemoryPluginHealth {
  /** Actual Cordis memory Fibers, separate from external service connections. */
  cordisPlugins?: import('./types').ExecutionPluginCatalogItemView[];
  connections?: MemoryPluginHealth['plugins'];
  status?: 'none' | 'online' | 'offline' | 'mixed';
  connected: boolean;
  plugins?: MemoryPluginDescriptor[];
  plugin?: MemoryPluginDescriptor;
  adapters?: MemoryImportAdapter[];
  baseUrl?: string;
  data?: unknown;
  error?: string;
  message?: string;
}

export interface MemoryPluginSession {
  id?: string;
  sessionId?: string;
  status?: string;
  createdAt?: string;
  [key: string]: unknown;
}

export interface MemoryPluginSessionsResponse {
  sessions: MemoryPluginSession[];
}

export interface MemoryPluginFileEntry {
  name: string;
  uri: string;
  isDirectory: boolean;
  size?: number;
  modifiedAt?: string;
  abstract?: string;
  [key: string]: unknown;
}

export interface MemoryPluginDirectoryResponse {
  uri: string;
  entries: MemoryPluginFileEntry[];
}

export interface MemoryPluginFileResponse {
  uri: string;
  content: string;
  raw?: unknown;
}

export interface MemoryPluginSearchRequest {
  query: string;
  mode: MemorySearchMode;
  pluginId?: string;
}

export interface MemoryPluginSearchResponse {
  results?: unknown[];
  memories?: unknown[];
  [key: string]: unknown;
}

export interface MemoryPluginPushResponse {
  synced: string[];
  failed: string[];
}
