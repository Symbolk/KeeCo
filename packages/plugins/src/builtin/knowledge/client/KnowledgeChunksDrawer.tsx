import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import {
  App as AntdApp,
  Button,
  Drawer,
  Empty,
  Input,
  List,
  Modal,
  QueryState,
  Space,
  Tag,
  Typography
} from '@keeco/components/basic';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import type {
  KnowledgeChunk,
  KnowledgeDocument,
  KnowledgeScope
} from '@keeco/shared/api/types/knowledge';
import {
  useAddKnowledgeChunk,
  useDeleteKnowledgeChunk,
  useKnowledgeChunks,
  useUpdateKnowledgeChunk
} from '@keeco/plugins/builtin/knowledge/client/hooks';
import { documentTypeLabel } from './knowledgePresentation';

/**
 * Chunk editor for one document. Chunks live in the retrieval engine; this
 * panel lists them and supports add/edit/delete through the engine proxy.
 */
export function KnowledgeChunksDrawer({
  scope,
  knowledgeBaseId,
  document,
  canManage,
  onClose
}: {
  scope: KnowledgeScope;
  knowledgeBaseId: string;
  document: KnowledgeDocument;
  canManage: boolean;
  onClose: () => void;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const { message } = AntdApp.useApp();

  const [editing, setEditing] = useState<KnowledgeChunk | 'new' | null>(null);
  const [draft, setDraft] = useState('');

  const chunksQuery = useKnowledgeChunks(scope, knowledgeBaseId, document.id, {
    enabled: true,
    retry: false
  });
  const addChunk = useAddKnowledgeChunk(scope);
  const updateChunk = useUpdateKnowledgeChunk(scope);
  const deleteChunk = useDeleteKnowledgeChunk(scope);

  const editable = canManage && document.status === 'indexed';

  function openEdit(chunk: KnowledgeChunk | 'new') {
    setEditing(chunk);
    setDraft(chunk === 'new' ? '' : chunk.content);
  }

  async function submitDraft() {
    const content = draft.trim();
    if (!content) {
      message.warning('切片内容不能为空');
      return;
    }
    try {
      if (editing === 'new') {
        await addChunk.mutateAsync({ knowledgeBaseId, documentId: document.id, content });
        message.success('切片已添加');
      } else if (editing) {
        await updateChunk.mutateAsync({
          knowledgeBaseId,
          documentId: document.id,
          chunkId: editing.id,
          content
        });
        message.success('切片已更新');
      }
      setEditing(null);
    } catch (error) {
      message.error(error instanceof Error ? error.message : '保存失败');
    }
  }

  async function confirmDelete(chunk: KnowledgeChunk) {
    try {
      await deleteChunk.mutateAsync({
        knowledgeBaseId,
        documentId: document.id,
        chunkId: chunk.id
      });
      message.success('切片已删除');
    } catch (error) {
      message.error(error instanceof Error ? error.message : '删除失败');
    }
  }

  return (
    <Drawer
      title={
        <Space wrap>
          <span>
            {document.name}
            {interfaceCopy(' · 切片')}
          </span>
          <Tag variant="filled">{documentTypeLabel(document.mimeType)}</Tag>
        </Space>
      }
      overlaySize="standard"
      open
      onClose={onClose}
      destroyOnHidden
      extra={
        editable ? (
          <Button color="primary" icon={<Plus size={14} />} onClick={() => openEdit('new')}>
            {interfaceCopy('新增切片')}
          </Button>
        ) : null
      }
    >
      {document.status !== 'indexed' ? (
        <Typography.Paragraph type="secondary">
          {interfaceCopy('文档完成解析并索引后，才能查看和编辑切片。当前状态：')}
          {document.status === 'parsing'
            ? interfaceCopy('解析中（{{v0}}%）', { v0: document.parseProgress })
            : document.status}
        </Typography.Paragraph>
      ) : null}
      <QueryState
        isLoading={chunksQuery.isLoading}
        error={chunksQuery.error}
        data={chunksQuery.data}
        isEmpty={(data) => data.length === 0}
        onRetry={() => chunksQuery.refetch()}
        empty={<Empty description={interfaceCopy('这个文档还没有切片。')} />}
      >
        {(data) => (
          <List
            dataSource={data}
            rowKey={(chunk) => chunk.id}
            renderItem={(chunk) => (
              <List.Item
                actions={
                  editable
                    ? [
                        <Button key="edit" size="small" onClick={() => openEdit(chunk)}>
                          {interfaceCopy('编辑')}
                        </Button>,
                        <Button
                          key="delete"
                          size="small"
                          danger
                          onClick={() => void confirmDelete(chunk)}
                        >
                          {interfaceCopy('删除')}
                        </Button>
                      ]
                    : undefined
                }
              >
                <List.Item.Meta
                  title={<Typography.Text type="secondary">{chunk.id}</Typography.Text>}
                  description={
                    <Typography.Paragraph style={{ whiteSpace: 'pre-wrap', marginBottom: 0 }}>
                      {chunk.content}
                    </Typography.Paragraph>
                  }
                />
              </List.Item>
            )}
          />
        )}
      </QueryState>

      <Modal
        title={editing === 'new' ? interfaceCopy('新增切片') : interfaceCopy('编辑切片')}
        open={editing !== null}
        onCancel={() => setEditing(null)}
        onOk={() => void submitDraft()}
        confirmLoading={addChunk.isPending || updateChunk.isPending}
        okText={interfaceCopy('保存')}
        cancelText={interfaceCopy('取消')}
        destroyOnHidden
      >
        <Input.TextArea
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          rows={10}
          maxLength={65536}
          showCount
          placeholder={interfaceCopy('切片内容')}
        />
      </Modal>
    </Drawer>
  );
}
