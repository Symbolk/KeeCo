import { withHostFeature } from '@keeco/components/advanced/HostFeatureBoundary';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import type { KnowledgeBase } from '@keeco/shared/api/types/knowledge';
import { useCan } from '@keeco/shared/auth';
import {
  useCreateKnowledgeBase,
  useDeleteKnowledgeBase,
  useKnowledgeBase,
  useKnowledgeBases
} from '@keeco/plugins/builtin/knowledge/client/hooks';
import { QueryState } from '@keeco/components/basic';
import { UnifiedSearchInput } from '@keeco/components/basic/UnifiedSearchInput';
import { App as AntdApp, Button } from '@keeco/components/basic';
import { Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { MaterialPreviewLayout } from '@keeco/components/advanced/resourceDocument/MaterialPreviewLayout';
import { useFileReadOnlyPresentation } from '@keeco/shared/hooks/useFileReadOnlyPresentation';
import { useSearchParams } from 'react-router-dom';
import { GuestAccessEmpty } from '@keeco/components/advanced/auth/GuestAccess';
import { useSignedIn } from '@keeco/shared/auth/useSignedIn';
import type { KnowledgeUIHost } from './host';
import {
  KnowledgeEntries,
  knowledgeSections
} from '@keeco/plugins/builtin/knowledge/client/KnowledgeBrowser';
import { KnowledgeBaseDetail } from './KnowledgeBaseDetail';
import { KnowledgeBaseFormModal, type KnowledgeBaseFormValues } from './KnowledgeBaseFormModal';
import './KnowledgeHubPage.css';

type Scope = 'self' | 'tenant';

function KnowledgeHubPage({
  Frame: ResourceExplorer,
  LayoutSwitch: ExplorerLayoutSwitch
}: KnowledgeUIHost) {
  const settings = useSettingsLayout();
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const { message, modal } = AntdApp.useApp();
  const signedIn = useSignedIn();
  const canManageContent = useCan('workspace.content.manage');
  const [searchParams, setSearchParams] = useSearchParams();

  const scope: Scope = searchParams.get('scope') === 'tenant' ? 'tenant' : 'self';
  const [keyword, setKeyword] = useState('');
  const layout = !settings && searchParams.get('layout') === 'grid' ? 'grid' : 'list';
  const readOnly = useFileReadOnlyPresentation();
  const [createOpen, setCreateOpen] = useState(false);
  const [createSubmitting, setCreateSubmitting] = useState(false);

  const knowledgeQuery = useKnowledgeBases(scope, { enabled: signedIn });
  const createMutation = useCreateKnowledgeBase(scope);
  const deleteMutation = useDeleteKnowledgeBase(scope);

  const activeId = searchParams.get('id')?.trim() ?? '';
  const listedBase = (knowledgeQuery.data ?? []).find((item) => item.id === activeId);
  const detailQuery = useKnowledgeBase(scope, activeId, {
    enabled: signedIn && Boolean(activeId) && !listedBase
  });
  const activeBase = listedBase ?? detailQuery.data;

  const canManage = !readOnly && (scope === 'self' ? signedIn : canManageContent);

  function openDetail(base: KnowledgeBase) {
    const next = new URLSearchParams(searchParams);
    next.set('id', base.id);
    setSearchParams(next, { replace: true });
  }

  function closeDetail() {
    const next = new URLSearchParams(searchParams);
    next.delete('id');
    setSearchParams(next, { replace: true });
  }

  async function submitCreate(values: KnowledgeBaseFormValues) {
    setCreateSubmitting(true);
    try {
      await createMutation.mutateAsync({
        name: values.name,
        description: values.description,
        kind: 'vector',
        visibility: scope === 'self' ? 'private' : 'tenant'
      });
      message.success('知识库已创建');
      setCreateOpen(false);
    } catch (error) {
      message.error(error instanceof Error ? error.message : '保存失败');
    } finally {
      setCreateSubmitting(false);
    }
  }

  function confirmDelete(base: KnowledgeBase) {
    modal.confirm({
      title: interfaceCopy('删除知识库'),
      content: `删除「${base.name}」后，其中的文档与切片一并移除，引用它的「知识检索」节点将无法再检索。此操作不可恢复。`,
      okText: interfaceCopy('删除'),
      okButtonProps: { danger: true },
      cancelText: interfaceCopy('取消'),
      onOk: async () => {
        try {
          await deleteMutation.mutateAsync({ id: base.id });
          message.success('知识库已删除');
        } catch (error) {
          message.error(error instanceof Error ? error.message : '删除失败');
        }
      }
    });
  }

  function switchScope(next: Scope) {
    const params = new URLSearchParams(searchParams);
    params.set('scope', next);
    params.delete('id');
    setSearchParams(params, { replace: true });
  }

  const items = (knowledgeQuery.data ?? []).filter((base) =>
    [base.name, base.description]
      .join(' ')
      .toLocaleLowerCase()
      .includes(keyword.trim().toLocaleLowerCase())
  );
  return (
    <ResourceExplorer
      title={interfaceCopy('知识库')}
      className="knowledge-explorer"
      section={scope}
      sections={knowledgeSections}
      onChange={switchScope}
      path={activeBase?.name}
      actions={
        <>
          {!activeId && !settings && (
            <ExplorerLayoutSwitch
              value={layout}
              onChange={(value) => {
                const next = new URLSearchParams(searchParams);
                next.set('layout', value);
                setSearchParams(next, { replace: true });
              }}
            />
          )}
          {canManage && (
            <Button type="primary" icon={<Plus size={15} />} onClick={() => setCreateOpen(true)}>
              {interfaceCopy('新建知识库')}
            </Button>
          )}
        </>
      }
      footer={
        <span>{activeBase ? activeBase.itemCount + ' 篇文档' : items.length + ' 个知识库'}</span>
      }
    >
      <MaterialPreviewLayout
        onReturn={closeDetail}
        preview={
          signedIn && activeId ? (
            activeBase ? (
              <>
                <Button onClick={closeDetail}>{interfaceCopy('返回知识库')}</Button>
                <KnowledgeBaseDetail
                  browseOnly={readOnly}
                  scope={scope}
                  base={activeBase}
                  canManage={canManage}
                  documentId={searchParams.get('documentId')?.trim() || undefined}
                  onBack={closeDetail}
                />
              </>
            ) : (
              <>
                <Button onClick={closeDetail}>{interfaceCopy('返回知识库')}</Button>
                <QueryState
                  layout="fill"
                  isLoading={detailQuery.isLoading}
                  error={detailQuery.error}
                  data={activeBase}
                  isEmpty={() => true}
                  onRetry={() => detailQuery.refetch()}
                  emptyDescription="知识库不存在或无权访问"
                >
                  {() => null}
                </QueryState>
              </>
            )
          ) : undefined
        }
      >
        <>
          <UnifiedSearchInput
            className="resource-search"

            aria-label={interfaceCopy('搜索知识库')}
            placeholder={interfaceCopy('搜索知识库')}
            allowClear
            value={keyword}
            onChange={(value) => setKeyword(value)}
          />
          <QueryState
            layout="fill"
            isLoading={signedIn && knowledgeQuery.isLoading}
            error={signedIn ? knowledgeQuery.error : null}
            data={signedIn ? items : []}
            isEmpty={(data) => data.length === 0}
            onRetry={() => knowledgeQuery.refetch()}
            empty={
              signedIn ? undefined : (
                <GuestAccessEmpty description={interfaceCopy('登录后查看知识库')} />
              )
            }
            emptyDescription={keyword ? '没有匹配的知识库' : '暂无知识库'}
          >
            {(data) => (
              <KnowledgeEntries
                items={data}
                layout={layout}
                onOpen={openDetail}
                renderAction={
                  canManage
                    ? (base) => (
                        <Button
                          type="text"
                          size="small"
                          danger
                          aria-label={interfaceCopy('删除知识库：') + base.name}
                          icon={<Trash2 size={14} />}
                          onClick={() => confirmDelete(base)}
                        />
                      )
                    : undefined
                }
              />
            )}
          </QueryState>
        </>
      </MaterialPreviewLayout>
      <KnowledgeBaseFormModal
        open={createOpen}
        editing={null}
        submitting={createSubmitting}
        onClose={() => setCreateOpen(false)}
        onSubmit={(values) => void submitCreate(values)}
      />
    </ResourceExplorer>
  );
}

export default withHostFeature(KnowledgeHubPage, 'knowledge');
import { useSettingsLayout } from '@keeco/components/advanced/SettingsLayout';
