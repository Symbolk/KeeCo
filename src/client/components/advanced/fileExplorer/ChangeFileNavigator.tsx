import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useCallback, useMemo, useRef, type ReactNode } from 'react';
import { FileNavigator, type ExplorerEntry } from './FileNavigator';
export const changeBadges = {
  added: 'A',
  modified: 'M',
  removed: 'D',
  renamed: 'R',
  copied: 'C',
  changed: '•'
};
export const changeLabels = {
  get added() {
    return interfaceCopy('新增');
  },
  get modified() {
    return interfaceCopy('修改');
  },
  get removed() {
    return interfaceCopy('删除');
  },
  get renamed() {
    return interfaceCopy('重命名');
  },
  get copied() {
    return interfaceCopy('复制');
  },
  get changed() {
    return interfaceCopy('变更');
  }
};
interface Entry extends ExplorerEntry {
  path: string;
}
export function ChangeFileNavigator({
  files,
  selectedPath,
  onSelect,
  onRefresh,
  notice
}: {
  files: { path: string; status: keyof typeof changeBadges }[];
  selectedPath?: string;
  onSelect(path: string): void;
  onRefresh(): void;
  notice?: ReactNode;
}) {
  useInterfaceLanguage();
  const { directories, folders } = useMemo(() => {
    const directories = new Map<string, Entry[]>([['', []]]),
      folders = new Map<string, Entry>();
    for (const file of files) {
      const parts = file.path.split('/');
      let parent = '';
      for (const name of parts.slice(0, -1)) {
        const path = parent ? `${parent}/${name}` : name;
        if (!folders.has(path)) {
          const entry = { key: `directory:${path}`, name, path, pathLabel: path, folder: true };
          folders.set(path, entry);
          directories.set(path, []);
          directories.get(parent)!.push(entry);
        }
        parent = path;
      }
      directories.get(parent)!.push({
        key: `file:${file.path}`,
        name: parts.at(-1)!,
        path: file.path,
        ariaLabel: file.path,
        pathLabel: file.path,
        folder: false,
        badge: changeBadges[file.status],
        badgeLabel: changeLabels[file.status]
      });
    }
    return { directories, folders };
  }, [files]);
  const snapshot = useRef({ files, revision: 0 });
  if (snapshot.current.files !== files)
    snapshot.current = { files, revision: snapshot.current.revision + 1 };
  const current = useRef(directories);
  current.current = directories;
  const load = useCallback(
    async (entry: Entry | null) => ({ entries: current.current.get(entry?.path ?? '') ?? [] }),
    []
  );
  const reveal = useMemo(() => {
    const parts = selectedPath?.split('/').slice(0, -1) ?? [];
    return parts
      .map((_, index) => folders.get(parts.slice(0, index + 1).join('/'))!)
      .filter(Boolean);
  }, [folders, selectedPath]);
  return (
    <FileNavigator<Entry>
      previewOnSelect
      label={interfaceCopy('变更文件（{{v0}}）', { v0: files.length })}
      load={load}
      revision={snapshot.current.revision}
      selectedKey={selectedPath ? `file:${selectedPath}` : undefined}
      reveal={reveal}
      onOpen={(entry) => onSelect(entry.path)}
      onRefresh={onRefresh}
      notice={notice}
    />
  );
}
