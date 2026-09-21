import { App as AntdApp, Button, Tabs } from 'antd';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { KnowledgeBase } from '@tlaic/shared/api';
import { useCan } from '@tlaic/shared/auth';
import {
  useCreateKnowledgeBase,
  useDeleteKnowledgeBase,
  useKnowledgeBase,
  useKnowledgeBases
} from '@tlaic/shared/hooks';
import { ProPageContainer, QueryState } from '@tlaic/shared/ui';
import { GuestAccessEmpty, useSignedIn } from '../../guestAccess';
import { KnowledgeBaseCard } from './KnowledgeBaseCard';
import { KnowledgeBaseDetail } from './KnowledgeBaseDetail';
import { KnowledgeBaseFormModal, type KnowledgeBaseFormValues } from './KnowledgeBaseFormModal';
import { knowledgeScopeLabels } from './knowledgePresentation';
import './KnowledgeHubPage.css';

type Scope = 'self' | 'tenant';

export default function KnowledgeHubPage() {
  const { message, modal } = AntdApp.useApp();
  const signedIn = useSignedIn();
  const canManageContent = useCan('workspace.content.manage');
  const [searchParams, setSearchParams] = useSearchParams();

  const scope: Scope = searchParams.get('scope') === 'self' ? 'self' : 'tenant';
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

  const canManage = scope === 'self' ? signedIn : canManageContent;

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
      title: '删除知识库',
      content: `删除「${base.name}」后，其中的文档与切片一并移除，引用它的「知识检索」节点将无法再检索。此操作不可恢复。`,
      okText: '删除',
      okButtonProps: { danger: true },
      cancelText: '取消',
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

  if (signedIn && activeId) {
    return (
      <ProPageContainer scrollable className="knowledge-hub-page">
        {activeBase ? (
          <KnowledgeBaseDetail
            scope={scope}
            base={activeBase}
            canManage={canManage}
            onBack={closeDetail}
          />
        ) : (
          <>
            <Button onClick={closeDetail}>返回知识库</Button>
            <QueryState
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
        )}
      </ProPageContainer>
    );
  }

  return (
    <ProPageContainer scrollable className="knowledge-hub-page">
      <div className="knowledge-hub">
        <Tabs
          className="app-page-tabs"
          activeKey={scope}
          onChange={(key) => switchScope(key as Scope)}
          items={[
            { key: 'tenant', label: knowledgeScopeLabels.tenant },
            { key: 'self', label: knowledgeScopeLabels.self }
          ]}
        />
        <header className="knowledge-page-header">
          <div className="knowledge-page-heading">
            <h1 className="knowledge-page-title">知识库</h1>
            <p className="knowledge-page-subtitle">
              管理企业与个人知识库，为智能体和流程提供检索依据。
            </p>
          </div>
          {canManage ? (
            <Button type="primary" icon={<Plus size={15} />} onClick={() => setCreateOpen(true)}>
              新建知识库
            </Button>
          ) : null}
        </header>

        <QueryState
          isLoading={signedIn && knowledgeQuery.isLoading}
          error={signedIn ? knowledgeQuery.error : null}
          data={signedIn ? (knowledgeQuery.data ?? []) : []}
          isEmpty={(data) => data.length === 0}
          onRetry={() => knowledgeQuery.refetch()}
          empty={signedIn ? undefined : <GuestAccessEmpty description="登录后查看知识库" />}
          emptyDescription={scope === 'tenant' ? '还没有企业知识库' : '还没有个人知识库'}
        >
          {(data) => (
            <div className="knowledge-hub-grid">
              {data.map((item) => (
                <KnowledgeBaseCard
                  key={item.id}
                  base={item}
                  canManage={canManage}
                  onOpen={openDetail}
                  onDelete={confirmDelete}
                />
              ))}
            </div>
          )}
        </QueryState>
      </div>

      <KnowledgeBaseFormModal
        open={createOpen}
        editing={null}
        submitting={createSubmitting}
        onClose={() => setCreateOpen(false)}
        onSubmit={(values) => void submitCreate(values)}
      />
    </ProPageContainer>
  );
}
