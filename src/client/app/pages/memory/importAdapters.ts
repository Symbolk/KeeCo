import type { MemoryImportAdapter, MemoryItem } from '@tlaic/shared/api';
import {
  openClawSampleItems,
  parseOpenClawBundle,
  type MemoryImportPreview
} from './parseOpenClawBundle';

export const fallbackImportAdapters: MemoryImportAdapter[] = [
  {
    id: 'openclaw',
    name: 'OpenClaw 导出',
    description: '记忆 Markdown、人设和 session 记录',
    hasSample: true
  },
  {
    id: 'upload',
    name: '通用文件',
    description: '任意智能体导出的 Markdown 或 JSON',
    hasSample: false
  }
];

export function detectImportAdapter(
  files: Iterable<{ name: string; webkitRelativePath?: string }>
): string {
  const paths = Array.from(files).map((file) =>
    (file.webkitRelativePath || file.name).replaceAll('\\', '/')
  );
  if (
    paths.some(
      (path) =>
        /(?:^|\/)persona\/[^/]+\.md$/i.test(path) ||
        /(?:^|\/)memory\/memory\//i.test(path) ||
        /(?:^|\/)sessions\/[^/]+\.jsonl$/i.test(path)
    )
  ) {
    return 'openclaw';
  }
  return 'upload';
}

export async function parseImportedFiles(
  adapter: string,
  files: Iterable<{ name: string; webkitRelativePath?: string; text(): Promise<string> }>
): Promise<MemoryImportPreview & { adapter: string }> {
  const preview = await parseOpenClawBundle(files);
  return applyImportAdapter(preview, adapter);
}

export function applyImportAdapter(
  preview: MemoryImportPreview,
  adapter: string
): MemoryImportPreview & { adapter: string } {
  if (adapter === 'upload') {
    return { ...preview, adapter, items: preview.items.map((item) => retarget(item, 'upload')) };
  }
  return { ...preview, adapter };
}

export function sampleItemsFor(adapter: string): MemoryItem[] {
  return adapter === 'openclaw' ? openClawSampleItems : [];
}

function retarget(item: MemoryItem, source: string): MemoryItem {
  return {
    ...item,
    id: item.id.replace(/^[^:]+:/, `${source}:`),
    source,
    links: item.links.map((link) => ({
      ...link,
      to: link.to.replace(/^[^:]+:/, `${source}:`)
    }))
  };
}
