import { ContentState } from '@keeco/components/basic/ContentState';
import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useEffect, useMemo, useState, type Key, type ReactNode } from 'react';
import {
  Button,
  ConfigProvider,
  Drawer,
  Tree,
  type ThemeConfig,
  type TreeDataNode
} from '@keeco/components/basic';
import { ChevronDown, FolderTree } from 'lucide-react';
import { FileTypeIcon } from '../fileExplorer/FileTypeIcon';
import './ResourceFileBrowser.css';

export interface ResourceFileEntry {
  path: string;
}

const treeTheme: ThemeConfig = {
  components: {
    Tree: {
      titleHeight: 32,
      indentSize: 16,
      directoryNodeSelectedBg: 'var(--resource-tree-selected-bg)',
      directoryNodeSelectedColor: 'var(--app-primary, #3264d6)',
      borderRadius: 5
    }
  }
};

function parentKeys(path?: string): string[] {
  const parts = path?.split('/') ?? [];
  return parts.slice(0, -1).map((_, index) => `folder:${parts.slice(0, index + 1).join('/')}`);
}

function fileTree(files: ResourceFileEntry[]): TreeDataNode[] {
  const roots: TreeDataNode[] = [];
  const folders = new Map<string, TreeDataNode>();
  for (const file of files) {
    const parts = file.path.split('/');
    let siblings = roots;
    for (let index = 0; index < parts.length - 1; index++) {
      const path = parts.slice(0, index + 1).join('/');
      let folder = folders.get(path);
      if (!folder) {
        folder = {
          key: `folder:${path}`,
          title: <span title={path}>{parts[index]}</span>,
          icon: ({ expanded }) => <FileTypeIcon name={path} folder expanded={expanded} />,
          selectable: false,
          children: []
        };
        folders.set(path, folder);
        siblings.push(folder);
      }
      siblings = folder.children!;
    }
    siblings.push({
      key: `file:${file.path}`,
      isLeaf: true,
      icon: <FileTypeIcon name={file.path} />,
      title: (
        <span className="resource-file-title" title={file.path}>
          <span>{parts.at(-1)}</span>
        </span>
      )
    });
  }
  return roots;
}

/** Navigation only: every selection returns the original authoritative file path. */
export function ResourceFileBrowser({
  files,
  selectedPath,
  onSelect,
  loading = false,
  children
}: {
  files: ResourceFileEntry[];
  selectedPath?: string;
  onSelect: (path: string) => void;
  loading?: boolean;
  children: ReactNode;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState<Key[]>(() => parentKeys(selectedPath));

  const tree = useMemo(() => fileTree(files), [files]);
  useEffect(() => {
    setExpanded((keys) => [...new Set([...keys, ...parentKeys(selectedPath)])]);
  }, [selectedPath]);
  const navigation = (
    <ConfigProvider theme={treeTheme}>
      <nav aria-label={interfaceCopy('文档文件')}>
        {loading ? (
          <ContentState busy title={interfaceCopy('正在读取文件…')} />
        ) : files.length === 0 ? (
          <StatusNotice as="p" tone="neutral">
            {interfaceCopy('暂无文件')}
          </StatusNotice>
        ) : (
          <Tree.DirectoryTree
            blockNode
            showIcon
            switcherIcon={
              <span>
                <ChevronDown size={12} strokeWidth={1.6} aria-hidden />
              </span>
            }
            expandAction="click"
            treeData={tree}
            selectedKeys={selectedPath ? [`file:${selectedPath}`] : []}
            expandedKeys={expanded}
            onExpand={(keys) => setExpanded(keys)}
            onSelect={(_, info) => {
              const file = files.find((entry) => `file:${entry.path}` === info.node.key);
              if (!file) return;
              onSelect(file.path);
              setOpen(false);
            }}
          />
        )}
      </nav>
    </ConfigProvider>
  );
  return (
    <div className="resource-file-browser">
      <div className="resource-file-browser-layout">
        <aside className="resource-file-rail" aria-label={interfaceCopy('文件目录')}>
          <h3>{interfaceCopy('文件目录')}</h3>
          {navigation}
        </aside>
        <div className="resource-file-main">
          <Button
            type="text"
            className="resource-file-open"
            icon={<FolderTree size={18} aria-hidden />}
            aria-haspopup="dialog"
            aria-expanded={open}
            onClick={() => setOpen(true)}
          >
            <span>{interfaceCopy('文件目录')}</span>
            <span className="resource-file-current" title={selectedPath}>
              {selectedPath?.split('/').at(-1)}
            </span>
          </Button>
          {children}
        </div>
      </div>
      <Drawer
        title={interfaceCopy('文件目录')}
        placement="left"
        overlaySize="compact"
        open={open}
        onClose={() => setOpen(false)}
        destroyOnHidden
        className="resource-file-drawer"
      >
        {navigation}
      </Drawer>
    </div>
  );
}
