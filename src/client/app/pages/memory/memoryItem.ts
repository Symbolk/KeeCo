import type { MemoryGraphEdge, MemoryGraphNode, MemoryItem } from '@tlaic/shared/api';

export function deriveMemoryGraph(items: MemoryItem[], userId: string, userLabel = '当前账号') {
  const nodes: MemoryGraphNode[] = [
    { id: `user:${userId}`, label: userLabel, kind: 'user' },
    ...items.map((item) => ({ id: item.id, label: item.title, kind: item.kind }))
  ];
  const edges = new Map<string, MemoryGraphEdge>();
  const add = (source: string, target: string, rel: string) => {
    const id = `${source}:${rel}:${target}`;
    edges.set(id, { id, source, target, rel });
  };

  const personas = items.filter((item) => item.kind === 'persona');
  personas.forEach((item) => add(item.id, `user:${userId}`, 'persona'));
  items.forEach((item, index) => {
    item.links.forEach((link) => {
      if (nodes.some((node) => node.id === link.to)) add(item.id, link.to, link.rel);
    });
    items.slice(index + 1).forEach((candidate) => {
      if (item.sessionId && item.sessionId === candidate.sessionId) {
        add(item.id, candidate.id, 'session');
      } else if (item.sourceChannel && item.sourceChannel === candidate.sourceChannel) {
        add(item.id, candidate.id, 'source');
      } else if (sharedKeywords(item, candidate)) {
        add(item.id, candidate.id, 'keyword');
      }
    });
  });
  return { nodes, edges: [...edges.values()] };
}

function sharedKeywords(left: MemoryItem, right: MemoryItem): boolean {
  const keywords = ['SD-WebUI', '泡泡玛特', 'LABUBU', '图片', '模型'];
  return keywords.some(
    (keyword) =>
      `${left.title}${left.summary}`.includes(keyword) &&
      `${right.title}${right.summary}`.includes(keyword)
  );
}

export function filterMemoryItems(
  items: MemoryItem[],
  filters: {
    source?: string;
    kind?: string;
    pluginStatus?: string;
    keyword?: string;
    dateRange?: [string, string];
  }
) {
  const keyword = filters.keyword?.trim().toLocaleLowerCase();
  return items.filter((item) => {
    if (filters.source && item.source !== filters.source) return false;
    if (filters.kind && item.kind !== filters.kind) return false;
    if (filters.pluginStatus && item.pluginStatus !== filters.pluginStatus) return false;
    if (
      keyword &&
      !`${item.title}\n${item.summary}\n${item.rawMarkdown}`.toLocaleLowerCase().includes(keyword)
    ) {
      return false;
    }
    if (item.occurredAt && filters.dateRange) {
      const day = item.occurredAt.slice(0, 10);
      if (day < filters.dateRange[0] || day > filters.dateRange[1]) return false;
    }
    return true;
  });
}

export interface MemorySourcePathTreeNode {
  key: string;
  title: string;
  isLeaf: boolean;
  children?: MemorySourcePathTreeNode[];
}

export function buildSourcePathTree(items: MemoryItem[]): MemorySourcePathTreeNode[] {
  type MutableNode = Omit<MemorySourcePathTreeNode, 'children'> & {
    children?: Map<string, MutableNode>;
  };

  const root = new Map<string, MutableNode>();
  items.forEach((item) => {
    const parts = (item.sourcePath || item.title || item.id)
      .replaceAll('\\', '/')
      .split('/')
      .filter(Boolean);
    if (!parts.length) return;

    let level = root;
    let prefix = '';
    parts.forEach((part, index) => {
      prefix = prefix ? `${prefix}/${part}` : part;
      const isLeaf = index === parts.length - 1;
      const existing = level.get(part) ?? {
        key: isLeaf ? item.id : prefix,
        title: part,
        isLeaf,
        children: isLeaf ? undefined : new Map<string, MutableNode>()
      };
      if (isLeaf) {
        existing.key = item.id;
        existing.isLeaf = true;
        existing.children = undefined;
      }
      level.set(part, existing);
      if (!isLeaf) {
        existing.children ??= new Map<string, MutableNode>();
        level = existing.children;
      }
    });
  });

  const toList = (nodes: Map<string, MutableNode>): MemorySourcePathTreeNode[] =>
    [...nodes.values()]
      .sort(
        (left, right) =>
          Number(left.isLeaf) - Number(right.isLeaf) || left.title.localeCompare(right.title)
      )
      .map((node) => ({
        key: node.key,
        title: node.title,
        isLeaf: node.isLeaf,
        children: node.children ? toList(node.children) : undefined
      }));

  return toList(root);
}
