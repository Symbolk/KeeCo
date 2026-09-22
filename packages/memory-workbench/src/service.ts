/**
 * Memory workbench service (P16 batch 5), ported from the legacy Go
 * `memoryworkbench/service/service.go`: query/get/import/graph over the
 * durable store, plugin health aggregation, AGFS-scoped plugin proxying and
 * the push protocol with attempt reconciliation.
 */
import { createHash, randomBytes } from 'node:crypto';
import { CallGate } from './admission.js';
import {
  MemoryWorkbenchError,
  memoryImportDigest,
  type MemoryGraph,
  type MemoryItemQueryFilter,
  type MemoryPushAttempt,
  type MemoryWorkbenchItem
} from './types.js';
import type { MemoryWorkbenchPlugin, MemoryWorkbenchStore } from './ports.js';
import {
  lookupMemoryImportAdapter,
  memoryImportAdapters,
  validMemoryAdapterId
} from './catalog.js';

/** Legacy shared id.NewString shape: 12 alphanumeric characters. */
function newAttemptId(): string {
  return randomBytes(9)
    .toString('base64url')
    .replace(/[^A-Za-z0-9]/g, '')
    .slice(0, 12)
    .padEnd(12, '0');
}

function invalid(message: string): MemoryWorkbenchError {
  return new MemoryWorkbenchError('memory_workbench_invalid', message);
}

function storage(error: unknown): MemoryWorkbenchError {
  if (error instanceof MemoryWorkbenchError) return error;
  return new MemoryWorkbenchError(
    'memory_workbench_storage_unavailable',
    'Memory workbench storage unavailable.',
    {
      cause: error
    }
  );
}

function validScope(tenantId: string, userId: string): boolean {
  return tenantId.trim() !== '' && userId.trim() !== '';
}

const ITEM_KINDS = new Set(['memory', 'persona', 'session', 'trajectory']);

/** Legacy utf8.ValidString + no-NUL check. JS strings are always valid
 * UTF-16; unpaired surrogates and NUL are rejected. */
function validText(text: string): boolean {
  if (text.includes('\0')) return false;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = text.charCodeAt(index + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return false;
      index += 1;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return false;
    }
  }
  return true;
}

export interface MemoryAdapterView {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly hasSample: boolean;
}

export interface MemoryPluginHealth {
  readonly id: string;
  readonly name: string;
  readonly baseUrl: string;
  readonly status: string;
  readonly error: string;
  readonly data: unknown;
}

export interface MemoryHealthResult {
  status: string;
  connected: boolean;
  plugins: MemoryPluginHealth[];
  adapters: MemoryAdapterView[];
}

export interface MemoryPushResult {
  readonly id: string;
  readonly status: string;
  readonly sessionId: string;
  readonly error: string;
  readonly attemptId: string;
  readonly pluginId: string;
}

function workbenchShutDown(): MemoryWorkbenchError {
  return new MemoryWorkbenchError(
    'memory_workbench_unavailable',
    'Memory workbench service has been shut down.'
  );
}

export class MemoryWorkbenchService {
  private readonly plugins: MemoryWorkbenchPlugin[];
  private readonly gate = new CallGate();

  constructor(
    private readonly store: MemoryWorkbenchStore,
    plugins: readonly (MemoryWorkbenchPlugin | null | undefined)[] = []
  ) {
    this.plugins = plugins.filter((plugin): plugin is MemoryWorkbenchPlugin => plugin != null);
  }

  /** Stop accepting work. Calls already admitted still converge; drain() waits for them. */
  close(): void {
    this.gate.close();
  }

  drain(): Promise<void> {
    return this.gate.drain();
  }

  get closed(): boolean {
    return this.gate.closed;
  }

  private admit<T>(work: () => Promise<T>): Promise<T> {
    return this.gate.run(workbenchShutDown, work);
  }

  /** Legacy Query. */
  query(
    tenantId: string,
    userId: string,
    filter: MemoryItemQueryFilter
  ): Promise<MemoryWorkbenchItem[]> {
    return this.admit(async () => {
      if (
        !validScope(tenantId, userId) ||
        (filter.from !== null && filter.to !== null && filter.from > filter.to)
      ) {
        throw invalid('Invalid memory workbench request.');
      }
      return this.store.list(tenantId, userId, filter).catch((error: unknown) => {
        throw storage(error);
      });
    });
  }

  /** Legacy Get. */
  get(tenantId: string, userId: string, id: string): Promise<MemoryWorkbenchItem> {
    return this.admit(() => this.readItem(tenantId, userId, id));
  }

  private async readItem(
    tenantId: string,
    userId: string,
    id: string
  ): Promise<MemoryWorkbenchItem> {
    const trimmed = id.trim();
    if (!validScope(tenantId, userId) || trimmed === '') {
      throw invalid('Invalid memory workbench request.');
    }
    try {
      return await this.store.get(tenantId, userId, trimmed);
    } catch (error) {
      if (
        error instanceof MemoryWorkbenchError &&
        error.code === 'memory_workbench_item_not_found'
      ) {
        throw error;
      }
      throw storage(error);
    }
  }

  /** Legacy Import: validated, digested, batch-stamped, insert-only. */
  import(
    tenantId: string,
    userId: string,
    adapter: string,
    items: MemoryWorkbenchItem[]
  ): Promise<MemoryWorkbenchItem[]> {
    return this.admit(() => this.importItems(tenantId, userId, adapter, items));
  }

  private async importItems(
    tenantId: string,
    userId: string,
    adapter: string,
    items: MemoryWorkbenchItem[]
  ): Promise<MemoryWorkbenchItem[]> {
    if (!validScope(tenantId, userId)) {
      throw invalid('Invalid memory workbench request.');
    }
    const adapterId = adapter.trim().toLowerCase();
    if (adapterId.endsWith('-sample') && items.length === 0) {
      const catalog = lookupMemoryImportAdapter(adapterId);
      if (!catalog?.sample) {
        throw invalid(
          `Invalid memory workbench request: adapter ${JSON.stringify(adapterId)} has no sample`
        );
      }
      items = catalog.sample();
    }
    if (items.length === 0 || items.length > 2000) {
      throw invalid('Invalid memory workbench request: items must contain 1 to 2000 entries');
    }
    let defaultSource = adapterId.replace(/-sample$/, '');
    if (defaultSource === '') {
      defaultSource = 'upload';
    }
    if (!validMemoryAdapterId(defaultSource)) {
      throw invalid('Invalid memory workbench request: adapter id must be a lowercase slug');
    }
    const seen = new Set<string>();
    for (const item of items) {
      item.id = item.id.trim();
      item.title = item.title.trim();
      if (
        item.id === '' ||
        item.title === '' ||
        item.id.length > 256 ||
        item.attachmentCount < 0 ||
        item.trajectoryCount < 0
      ) {
        throw invalid('Invalid memory workbench request: item id and title are required');
      }
      if (seen.has(item.id)) {
        throw invalid(
          `Invalid memory workbench request: duplicate item id ${JSON.stringify(item.id)}`
        );
      }
      seen.add(item.id);
      if (item.source === '') {
        item.source = defaultSource;
      }
      if (!validMemoryAdapterId(item.source) || !ITEM_KINDS.has(item.kind)) {
        throw invalid('Invalid memory workbench request: unsupported source or kind');
      }
      for (const text of [
        item.id,
        item.title,
        item.summary,
        item.rawMarkdown,
        item.sessionId,
        item.sourcePath,
        item.sourceChannel
      ]) {
        if (!validText(text)) {
          throw invalid('Invalid memory workbench request.');
        }
      }
      for (const link of item.links ?? []) {
        if (!validText(link.to + link.rel)) {
          throw invalid('Invalid memory workbench request.');
        }
      }
      item.pluginStatus = 'none';
      item.revision = 0;
      item.updatedAt = new Date(0);
      item.latestPush = null;
      item.links = item.links ?? [];
      item.contentDigest = memoryImportDigest(item);
    }
    items.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const digests = items.map((item) => `${item.id}:${item.contentDigest}`);
    const batch = `sha256:${createHash('sha256').update(digests.join('\n')).digest('hex')}`;
    for (const item of items) {
      item.importBatchId = batch;
    }
    try {
      return await this.store.put(tenantId, userId, items);
    } catch (error) {
      if (error instanceof MemoryWorkbenchError && error.code === 'memory_workbench_conflict') {
        throw error;
      }
      throw storage(error);
    }
  }

  /** Legacy Graph: center-scoped one-hop selection over visible items. */
  graph(tenantId: string, userId: string, centerId: string): Promise<MemoryGraph> {
    return this.admit(() => this.readGraph(tenantId, userId, centerId));
  }

  private async readGraph(
    tenantId: string,
    userId: string,
    centerId: string
  ): Promise<MemoryGraph> {
    const items = await this.query(tenantId, userId, {
      source: '',
      kind: '',
      pluginStatus: '',
      keyword: '',
      from: null,
      to: null
    });
    const selected = new Set<string>();
    if (centerId === '') {
      for (const item of items) selected.add(item.id);
    } else {
      selected.add(centerId);
      for (const item of items) {
        for (const link of item.links) {
          if (item.id === centerId) selected.add(link.to);
          if (link.to === centerId) selected.add(item.id);
        }
      }
    }
    const visible = new Set(items.map((item) => item.id));
    const graph: MemoryGraph = { nodes: [], edges: [] };
    for (const item of items) {
      if (!selected.has(item.id)) continue;
      graph.nodes.push({
        id: item.id,
        title: item.title,
        kind: item.kind,
        source: item.source,
        occurredAt: item.occurredAt
      });
      for (const link of item.links) {
        if (selected.has(link.to) && visible.has(link.to)) {
          graph.edges.push({ from: item.id, to: link.to, rel: link.rel });
        }
      }
    }
    return graph;
  }

  /** Legacy Health (synchronous aggregation; plugin probes fan out). */
  health(): Promise<MemoryHealthResult> {
    return this.admit(() => this.probeHealth());
  }

  private async probeHealth(): Promise<MemoryHealthResult> {
    const adapters = memoryImportAdapters().map((adapter) => ({
      id: adapter.id,
      name: adapter.name,
      description: adapter.description,
      hasSample: adapter.hasSample
    }));
    const result: MemoryHealthResult = { status: 'none', connected: false, plugins: [], adapters };
    if (this.plugins.length === 0) {
      return result;
    }
    const probed = await Promise.all(
      this.plugins.map(async (plugin): Promise<MemoryPluginHealth> => {
        try {
          const data = await plugin.health();
          return {
            id: plugin.id,
            name: plugin.name,
            baseUrl: plugin.baseUrl,
            status: 'online',
            error: '',
            data
          };
        } catch (error) {
          return {
            id: plugin.id,
            name: plugin.name,
            baseUrl: plugin.baseUrl,
            status: 'offline',
            error: error instanceof Error ? error.message : String(error),
            data: undefined
          };
        }
      })
    );
    result.plugins = probed;
    const online = probed.filter((plugin) => plugin.status === 'online').length;
    if (online === 0) {
      result.status = 'offline';
    } else if (online === this.plugins.length) {
      result.status = 'online';
      result.connected = true;
    } else {
      result.status = 'mixed';
      result.connected = true;
    }
    return result;
  }

  /** Legacy Sessions. */
  sessions(tenantId: string, userId: string, pluginId: string): Promise<unknown> {
    return this.admit(async () => {
      const plugin = this.resolvePlugin(pluginId);
      return plugin.sessions(tenantId, userId);
    });
  }

  /** Legacy ListDirectory (AGFS user-namespace guard). */
  listDirectory(tenantId: string, userId: string, pluginId: string, uri: string): Promise<unknown> {
    return this.admit(async () => {
      validateUserURI(userId, uri, false);
      const plugin = this.resolvePlugin(pluginId);
      return plugin.listDirectory(tenantId, userId, uri.trim());
    });
  }

  /** Legacy ReadFile (AGFS user-namespace guard, uri required). */
  readFile(tenantId: string, userId: string, pluginId: string, uri: string): Promise<unknown> {
    return this.admit(async () => {
      validateUserURI(userId, uri, true);
      const plugin = this.resolvePlugin(pluginId);
      return plugin.readFile(tenantId, userId, uri.trim());
    });
  }

  /** Legacy Search. */
  search(
    tenantId: string,
    userId: string,
    pluginId: string,
    mode: string,
    query: string,
    topK: number
  ): Promise<unknown> {
    return this.admit(async () => this.runSearch(tenantId, userId, pluginId, mode, query, topK));
  }

  private async runSearch(
    tenantId: string,
    userId: string,
    pluginId: string,
    mode: string,
    query: string,
    topK: number
  ): Promise<unknown> {
    let normalizedMode = mode.trim();
    if (normalizedMode === '') {
      normalizedMode = 'find';
    }
    if (!['find', 'recall'].includes(normalizedMode) || query.trim() === '') {
      throw invalid(
        'Invalid memory workbench request: mode must be find or recall and query is required'
      );
    }
    let normalizedTopK = topK;
    if (normalizedTopK === 0) {
      normalizedTopK = 5;
    }
    if (normalizedTopK < 1 || normalizedTopK > 100) {
      throw invalid('Invalid memory workbench request: topK must be between 1 and 100');
    }
    const plugin = this.resolvePlugin(pluginId);
    return plugin.search(tenantId, userId, normalizedMode, query, normalizedTopK);
  }

  /** Legacy Push: per-item attempt protocol, never re-invoking a settled or
   * in-flight attempt. */
  push(
    tenantId: string,
    userId: string,
    pluginId: string,
    ids: readonly string[]
  ): Promise<MemoryPushResult[]> {
    return this.admit(() => this.pushItems(tenantId, userId, pluginId, ids));
  }

  private async pushItems(
    tenantId: string,
    userId: string,
    pluginId: string,
    ids: readonly string[]
  ): Promise<MemoryPushResult[]> {
    if (!validScope(tenantId, userId) || ids.length === 0 || ids.length > 100) {
      throw invalid('Invalid memory workbench request.');
    }
    const plugin = this.resolvePlugin(pluginId);
    const results: MemoryPushResult[] = [];
    const seen = new Set<string>();
    for (const rawId of ids) {
      const id = rawId.trim();
      if (seen.has(id)) continue;
      seen.add(id);
      let item: MemoryWorkbenchItem;
      try {
        item = await this.store.get(tenantId, userId, id);
      } catch (error) {
        if (
          error instanceof MemoryWorkbenchError &&
          error.code === 'memory_workbench_item_not_found'
        ) {
          results.push({
            id,
            status: 'error',
            sessionId: '',
            error: 'memory item not found',
            attemptId: '',
            pluginId: ''
          });
          continue;
        }
        throw storage(error);
      }
      if (item.kind !== 'memory') {
        results.push({
          id,
          status: item.pluginStatus,
          sessionId: '',
          error: 'only memory items can be pushed',
          attemptId: '',
          pluginId: ''
        });
        continue;
      }
      const attempt: MemoryPushAttempt = {
        id: newAttemptId(),
        itemId: id,
        pluginId: plugin.id,
        status: 'pending',
        sessionId: '',
        error: '',
        startedAt: new Date(),
        finishedAt: null
      };
      let begin: { attempt: MemoryPushAttempt; invoke: boolean };
      try {
        begin = await this.store.beginPush(tenantId, userId, attempt);
      } catch (error) {
        throw storage(error);
      }
      let settled = begin.attempt;
      if (begin.invoke) {
        let content = item.rawMarkdown.trim();
        if (content === '') {
          content = `${item.title}\n\n${item.summary}`.trim();
        }
        let sessionId: string;
        let status = 'synced';
        let errorText = '';
        try {
          sessionId = await plugin.push(tenantId, userId, content);
        } catch (error) {
          // Legacy Push surfaces the session id even on failure.
          sessionId = (error as { sessionId?: string }).sessionId ?? '';
          status = 'unknown';
          errorText = error instanceof Error ? error.message : String(error);
        }
        settled = { ...begin.attempt, sessionId, status, error: errorText, finishedAt: new Date() };
        // A disconnected caller must not erase the record of a completed
        // external call: finishPush failure is a reconciliation fault.
        try {
          await this.store.finishPush(tenantId, userId, settled);
        } catch (error) {
          throw new MemoryWorkbenchError(
            'memory_workbench_storage_unavailable',
            `Memory workbench storage unavailable: external result needs reconciliation: ${error instanceof Error ? error.message : String(error)}`,
            { cause: error }
          );
        }
      }
      const result: MemoryPushResult = {
        id,
        status: settled.status,
        sessionId: settled.sessionId,
        error: settled.error,
        attemptId: settled.id,
        pluginId: settled.pluginId
      };
      if (!begin.invoke && settled.status !== 'synced') {
        results.push({
          ...result,
          error: '上次推送仍在处理或结果待核对，请先查看插件会话；本次未重复推送。'
        });
      } else {
        results.push(result);
      }
    }
    return results;
  }

  /** Legacy resolvePlugin. */
  private resolvePlugin(pluginId: string): MemoryWorkbenchPlugin {
    const normalized = pluginId.trim().toLowerCase();
    if (this.plugins.length === 0) {
      throw invalid('Invalid memory workbench request: no memory plugin is configured');
    }
    if (normalized === '') {
      return this.plugins[0]!;
    }
    const found = this.plugins.find((plugin) => plugin.id === normalized);
    if (!found) {
      throw invalid(
        `Invalid memory workbench request: unknown memory plugin ${JSON.stringify(normalized)}`
      );
    }
    return found;
  }
}

/** Legacy validateUserURI: AGFS paths stay inside the caller's user
 * namespace, percent-decoded, without . or .. segments. */
export function validateUserURI(userId: string, uri: string, required: boolean): void {
  const trimmed = uri.trim();
  if (trimmed === '') {
    if (required) {
      throw invalid('Invalid memory workbench request: AGFS uri is required');
    }
    return;
  }
  const normalizedUser = userId.trim();
  if (normalizedUser === '' || normalizedUser.includes('/')) {
    throw invalid('Invalid memory workbench request: authenticated user id is not valid for AGFS');
  }
  const root = `viking://user/${normalizedUser}/`;
  if (!trimmed.startsWith(root)) {
    throw invalid(
      'Invalid memory workbench request: AGFS uri is outside the current user namespace'
    );
  }
  let decoded: string;
  try {
    decoded = decodeURIComponent(trimmed.slice(root.length));
  } catch {
    throw invalid('Invalid memory workbench request: AGFS uri is not valid');
  }
  for (const segment of decoded.split('/')) {
    if (segment === '.' || segment === '..') {
      throw invalid('Invalid memory workbench request: AGFS uri contains an unsafe path segment');
    }
  }
}
