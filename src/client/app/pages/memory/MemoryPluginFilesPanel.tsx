import { Alert, Button, Card, Empty, Spin, Tree, Typography } from 'antd';
import { RefreshCw } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { memoryWorkbenchApi, type MemoryPluginFileEntry } from '@tlaic/shared/api';
import { useMemoryPluginFile, useMemoryPluginFiles } from '@tlaic/shared/hooks';

interface PluginTreeNode {
  key: string;
  title: string;
  isLeaf: boolean;
  children?: PluginTreeNode[];
}

export default function MemoryPluginFilesPanel({
  pluginId,
  enabled
}: {
  pluginId?: string;
  enabled: boolean;
}) {
  const root = useMemoryPluginFiles(pluginId, undefined, { enabled: Boolean(pluginId && enabled) });
  const [directories, setDirectories] = useState<Record<string, MemoryPluginFileEntry[]>>({});
  const [selectedURI, setSelectedURI] = useState<string>();
  const file = useMemoryPluginFile(pluginId, selectedURI, {
    enabled: Boolean(enabled && selectedURI)
  });

  useEffect(() => {
    setDirectories({});
    setSelectedURI(undefined);
  }, [pluginId]);

  useEffect(() => {
    if (!root.data?.uri) return;
    setDirectories((current) => ({ ...current, [root.data.uri]: root.data.entries }));
  }, [root.data]);

  const entriesByURI = useMemo(() => {
    const result = new Map<string, MemoryPluginFileEntry>();
    Object.values(directories).forEach((entries) =>
      entries.forEach((entry) => result.set(entry.uri, entry))
    );
    root.data?.entries.forEach((entry) => result.set(entry.uri, entry));
    return result;
  }, [directories, root.data?.entries]);

  const treeData = useMemo(
    () => buildPluginFileTree(root.data?.entries ?? [], directories),
    [directories, root.data?.entries]
  );

  async function loadDirectory(uri: string) {
    if (Object.prototype.hasOwnProperty.call(directories, uri)) return;
    const result = await memoryWorkbenchApi.pluginFiles(pluginId, uri);
    setDirectories((current) => ({ ...current, [uri]: result.entries }));
  }

  return (
    <Card
      title="OpenViking 目录"
      extra={
        <Button
          type="text"
          size="small"
          icon={<RefreshCw size={14} />}
          loading={root.isFetching}
          onClick={() => {
            setDirectories({});
            setSelectedURI(undefined);
            void root.refetch();
          }}
        >
          刷新
        </Button>
      }
    >
      {!enabled ? (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="所选插件当前不可用" />
      ) : root.isLoading ? (
        <Spin />
      ) : root.error ? (
        <Alert showIcon type="error" message="目录读取失败" description={root.error.message} />
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(240px, 34%) 1fr', gap: 16 }}>
          <div
            style={{
              minHeight: 420,
              maxHeight: 560,
              overflow: 'auto',
              borderRight: '1px solid #f0f0f0'
            }}
          >
            {treeData.length ? (
              <Tree
                blockNode
                showLine
                treeData={treeData}
                selectedKeys={selectedURI ? [selectedURI] : []}
                loadData={async (node) => {
                  const entry = entriesByURI.get(String(node.key));
                  if (entry?.isDirectory) await loadDirectory(entry.uri);
                }}
                onSelect={(keys) => {
                  const uri = String(keys[0] ?? '');
                  const entry = entriesByURI.get(uri);
                  if (entry && !entry.isDirectory) setSelectedURI(entry.uri);
                }}
              />
            ) : (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="当前用户目录为空" />
            )}
          </div>
          <div style={{ minWidth: 0, minHeight: 420, maxHeight: 560, overflow: 'auto' }}>
            {!selectedURI ? (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="选择文件预览完整内容" />
            ) : file.isLoading ? (
              <Spin />
            ) : file.error ? (
              <Alert
                showIcon
                type="error"
                message="文件读取失败"
                description={file.error.message}
              />
            ) : (
              <>
                <Typography.Text
                  type="secondary"
                  copyable
                  style={{ display: 'block', marginBottom: 12 }}
                >
                  {file.data?.uri ?? selectedURI}
                </Typography.Text>
                {file.data?.content ? (
                  <article className="memory-markdown-detail">
                    <ReactMarkdown remarkPlugins={[remarkGfm]}>{file.data.content}</ReactMarkdown>
                  </article>
                ) : (
                  <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="文件内容为空" />
                )}
              </>
            )}
          </div>
        </div>
      )}
    </Card>
  );
}

export function buildPluginFileTree(
  entries: MemoryPluginFileEntry[],
  directories: Record<string, MemoryPluginFileEntry[]>
): PluginTreeNode[] {
  return entries.map((entry) => ({
    key: entry.uri,
    title: entry.name,
    isLeaf: !entry.isDirectory,
    children: entry.isDirectory
      ? Object.prototype.hasOwnProperty.call(directories, entry.uri)
        ? buildPluginFileTree(directories[entry.uri] ?? [], directories)
        : undefined
      : undefined
  }));
}
