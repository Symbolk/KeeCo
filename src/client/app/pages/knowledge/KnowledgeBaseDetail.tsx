import {
  App as AntdApp,
  Button,
  Input,
  InputNumber,
  Popconfirm,
  Progress,
  Skeleton,
  Space,
  Table,
  Tabs,
  Tag,
  Typography,
  Upload
} from 'antd';
import { CircleAlert, Database, Inbox, Pencil, Search, Trash2 } from 'lucide-react';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import type {
  KnowledgeBase,
  KnowledgeDocument,
  KnowledgeRetrievalResult,
  KnowledgeScope
} from '@tlaic/shared/api';
import { knowledgeBaseCanRetrieve } from '@tlaic/shared/api';
import { formatFullDateTime } from '@tlaic/shared/domain';
import {
  useDeleteKnowledgeBase,
  useDeleteKnowledgeDocument,
  useKnowledgeDocuments,
  useKnowledgeWorkflowUsage,
  useRefreshKnowledgeDocument,
  useRetrieveKnowledge,
  useUpdateKnowledgeBase,
  useUploadKnowledgeDocument
} from '@tlaic/shared/hooks';
import { CopyableText, QueryState } from '@tlaic/shared/ui';
import { marketWorkflowEditorHref } from '../marketRoutes';
import { KnowledgeChunksDrawer } from './KnowledgeChunksDrawer';
import { KnowledgeBaseFormModal, type KnowledgeBaseFormValues } from './KnowledgeBaseFormModal';
import {
  allowedDocumentMimeTypes,
  baseStatusLabels,
  baseStatusTagColors,
  documentStatusLabels,
  documentStatusTagColors,
  documentTypeLabel,
  formatBytes,
  knowledgeKindLabel,
  maximumUploadBytes,
  visibilityLabels,
  workflowUsageSourceLabels
} from './knowledgePresentation';

function engineTypeLabel(engineType: string): string {
  if (!engineType) return '未配置';
  return engineType === 'ragflow' ? 'RAGFlow' : engineType;
}

function retrievalSourceTitle(result: KnowledgeRetrievalResult): string {
  const title = result.metadata?.title;
  if (typeof title === 'string' && title.trim()) return title;
  return result.sourceRef || '未标注来源';
}

function retrievalScorePercent(score: number): number {
  const percent = score <= 1 ? score * 100 : score;
  return Math.max(0, Math.min(100, Math.round(percent)));
}

function DocumentsTab({
  scope,
  base,
  canManage,
  documentId
}: {
  scope: KnowledgeScope;
  base: KnowledgeBase;
  canManage: boolean;
  documentId?: string;
}) {
  const { message } = AntdApp.useApp();
  const upload = useUploadKnowledgeDocument(scope);
  const remove = useDeleteKnowledgeDocument(scope);
  const refresh = useRefreshKnowledgeDocument(scope);
  const [chunksDoc, setChunksDoc] = useState<KnowledgeDocument | null>(null);
  const openedSearchDocument = useRef<string | undefined>(undefined);

  const documentsQuery = useKnowledgeDocuments(scope, base.id);
  useEffect(() => {
    if (!documentId || openedSearchDocument.current === documentId) return;
    const document = documentsQuery.data?.find((item) => item.id === documentId);
    if (!document) return;
    openedSearchDocument.current = documentId;
    setChunksDoc(document);
  }, [documentId, documentsQuery.data]);

  const hasParsing = useMemo(
    () =>
      (documentsQuery.data ?? []).some(
        (doc) => doc.status === 'parsing' || doc.status === 'uploaded'
      ),
    [documentsQuery.data]
  );

  // Documents stuck on "parsing" are re-synced from the retrieval engine on an
  // interval. The refresh endpoint persists the engine's real status (indexed /
  // failed) back onto the platform record and the hook patches it into the list
  // cache, so the interval stops once parsing finishes.
  const documentsRef = useRef(documentsQuery.data ?? []);
  documentsRef.current = documentsQuery.data ?? [];
  const refreshRef = useRef(refresh.mutate);
  refreshRef.current = refresh.mutate;

  useEffect(() => {
    if (!hasParsing) return undefined;
    const tick = () => {
      for (const doc of documentsRef.current) {
        if (doc.status === 'parsing' || doc.status === 'uploaded')
          refreshRef.current({ id: doc.id });
      }
    };
    tick();
    const timer = window.setInterval(tick, 3000);
    return () => window.clearInterval(timer);
  }, [hasParsing]);

  async function doUpload(file: File, onSuccess: () => void, onError: () => void) {
    try {
      await upload.mutateAsync({ knowledgeBaseId: base.id, file });
      message.success(`已上传「${file.name}」，引擎解析完成后即可检索`);
      onSuccess();
    } catch (error) {
      message.error(error instanceof Error ? error.message : '上传失败');
      onError();
    }
  }

  const columns = useMemo(
    () => [
      { title: '文件名', dataIndex: 'name', key: 'name', ellipsis: true },
      {
        title: '类型',
        dataIndex: 'mimeType',
        key: 'mimeType',
        width: 100,
        render: (value: string) => documentTypeLabel(value)
      },
      {
        title: '大小',
        dataIndex: 'sizeBytes',
        key: 'sizeBytes',
        width: 90,
        render: (value: number) => formatBytes(value)
      },
      {
        title: '状态',
        dataIndex: 'status',
        key: 'status',
        width: 180,
        render: (_: string, record: KnowledgeDocument) => (
          <Space orientation="vertical" size={2}>
            <Tag variant="filled" color={documentStatusTagColors[record.status]}>
              {documentStatusLabels[record.status]}
            </Tag>
            {record.status === 'parsing' ? (
              <Progress percent={record.parseProgress} size="small" />
            ) : null}
            {record.status === 'failed' && record.error ? (
              <Typography.Text type="danger" style={{ fontSize: 12 }}>
                {record.error}
              </Typography.Text>
            ) : null}
          </Space>
        )
      },
      {
        title: '更新时间',
        dataIndex: 'updatedAt',
        key: 'updatedAt',
        width: 170,
        render: (value: string) => formatFullDateTime(value)
      },
      {
        title: '操作',
        key: 'actions',
        width: 120,
        render: (_: unknown, record: KnowledgeDocument) => (
          <Space size="small">
            <Button
              type="text"
              color="primary"
              variant="text"
              size="small"
              onClick={() => setChunksDoc(record)}
            >
              切片
            </Button>
            {canManage ? (
              <Popconfirm
                title="删除文档"
                description={`删除「${record.name}」后，引擎中的切片一并移除。`}
                okText="删除"
                okButtonProps={{ danger: true }}
                cancelText="取消"
                onConfirm={async () => {
                  try {
                    await remove.mutateAsync({ id: record.id, knowledgeBaseId: base.id });
                    message.success('文档已删除');
                  } catch (error) {
                    message.error(error instanceof Error ? error.message : '删除失败');
                  }
                }}
              >
                <Button type="text" color="danger" variant="text" size="small">
                  删除
                </Button>
              </Popconfirm>
            ) : null}
          </Space>
        )
      }
    ],
    [base.id, canManage, remove, message]
  );

  return (
    <Space orientation="vertical" size={16} style={{ width: '100%' }}>
      {canManage ? (
        <Upload.Dragger
          accept={allowedDocumentMimeTypes.join(',')}
          showUploadList={false}
          multiple
          customRequest={(options) => {
            const { file, onSuccess, onError } = options;
            void doUpload(
              file as File,
              () => onSuccess?.({}),
              () => onError?.(new Error('upload failed'))
            );
          }}
          beforeUpload={(file) => {
            if (file.size > maximumUploadBytes) {
              message.error(`「${file.name}」超过 30MB 上限`);
              return Upload.LIST_IGNORE;
            }
            return true;
          }}
        >
          <p className="knowledge-upload-icon">
            <Inbox size={28} />
          </p>
          <p className="knowledge-upload-hint">点击或拖拽文件到此处上传</p>
          <p className="knowledge-upload-sub">
            支持 TXT、Markdown、HTML、PDF、Word、Excel、PPT、JSON，单个文件不超过 30MB
          </p>
        </Upload.Dragger>
      ) : null}
      <QueryState
        isLoading={documentsQuery.isLoading}
        error={documentsQuery.error}
        data={documentsQuery.data ?? []}
        isEmpty={(data) => data.length === 0}
        onRetry={() => documentsQuery.refetch()}
        emptyDescription={canManage ? '还没有文档，上传一个试试' : '还没有文档'}
      >
        {(data) => (
          <Table
            rowKey="id"
            size="small"
            columns={columns}
            dataSource={data}
            pagination={data.length > 20 ? { pageSize: 20, showSizeChanger: false } : false}
          />
        )}
      </QueryState>
      {chunksDoc ? (
        <KnowledgeChunksDrawer
          scope={scope}
          knowledgeBaseId={base.id}
          document={(documentsQuery.data ?? []).find((doc) => doc.id === chunksDoc.id) ?? chunksDoc}
          canManage={canManage}
          onClose={() => setChunksDoc(null)}
        />
      ) : null}
    </Space>
  );
}

function RetrievalTestTab({ scope, base }: { scope: KnowledgeScope; base: KnowledgeBase }) {
  const { message } = AntdApp.useApp();
  const [query, setQuery] = useState('');
  const [topK, setTopK] = useState(5);
  const retrieve = useRetrieveKnowledge(scope);
  const canRetrieve = knowledgeBaseCanRetrieve(base);

  function runRetrieve() {
    const nextQuery = query.trim();
    if (!nextQuery || !canRetrieve) return;
    retrieve.mutate(
      { knowledgeBaseId: base.id, query: nextQuery, topK },
      { onError: (error) => message.error(error.message) }
    );
  }

  return (
    <div className="knowledge-panel">
      <p className="knowledge-panel-lead">输入问题，查看这个知识库实际召回的切片与相似度。</p>

      {!canRetrieve ? (
        <div className="knowledge-panel-empty" role="status">
          <span className="knowledge-panel-empty-icon" aria-hidden="true">
            <CircleAlert size={22} />
          </span>
          <strong>{base.enabled ? '知识库尚未准备好' : '知识库已停用'}</strong>
          <p>
            {base.enabled
              ? '请确认检索服务已配置，并且至少有一份文档完成索引。'
              : '启用后即可在这里测试召回效果。'}
          </p>
        </div>
      ) : (
        <>
          <form
            className="knowledge-retrieval-composer"
            onSubmit={(event) => {
              event.preventDefault();
              runRetrieve();
            }}
          >
            <Input
              size="large"
              placeholder="例如：退货需要哪些材料？"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              allowClear
              prefix={<Search size={16} />}
              aria-label="检索问题"
            />
            <div className="knowledge-retrieval-controls">
              <label className="knowledge-retrieval-topk">
                <span>召回条数</span>
                <InputNumber
                  min={1}
                  max={20}
                  value={topK}
                  onChange={(value) => setTopK(value ?? 5)}
                  aria-label="召回条数"
                />
              </label>
              <Button
                type="primary"
                htmlType="submit"
                loading={retrieve.isPending}
                disabled={!query.trim()}
              >
                检索
              </Button>
            </div>
          </form>

          {retrieve.isPending ? (
            <div className="knowledge-retrieval-pending" aria-busy="true">
              <Skeleton active title={{ width: '30%' }} paragraph={{ rows: 3 }} />
            </div>
          ) : retrieve.data ? (
            retrieve.data.length === 0 ? (
              <div className="knowledge-panel-empty" role="status">
                <span className="knowledge-panel-empty-icon" aria-hidden="true">
                  <Search size={22} />
                </span>
                <strong>没有召回结果</strong>
                <p>换个问法，或确认文档已经完成解析后再试。</p>
              </div>
            ) : (
              <section className="knowledge-retrieval-results" aria-live="polite">
                <header className="knowledge-retrieval-results-head">
                  <h2>召回 {retrieve.data.length} 条</h2>
                  <span>按相似度从高到低排列</span>
                </header>
                <ol className="knowledge-retrieval-list">
                  {retrieve.data.map((result, index) => {
                    const percent = retrievalScorePercent(result.score);
                    return (
                      <li key={`${result.sourceRef}-${index}`} className="knowledge-retrieval-item">
                        <div className="knowledge-retrieval-item-header">
                          <span className="knowledge-retrieval-rank">{index + 1}</span>
                          <div className="knowledge-retrieval-score" title={`相似度 ${percent}%`}>
                            <span className="knowledge-retrieval-score-track" aria-hidden="true">
                              <span
                                className="knowledge-retrieval-score-fill"
                                style={{ width: `${percent}%` }}
                              />
                            </span>
                            <strong>{percent}%</strong>
                          </div>
                          <span
                            className="knowledge-retrieval-source"
                            title={retrievalSourceTitle(result)}
                          >
                            {retrievalSourceTitle(result)}
                          </span>
                        </div>
                        <p className="knowledge-retrieval-snippet">{result.text}</p>
                      </li>
                    );
                  })}
                </ol>
              </section>
            )
          ) : (
            <div className="knowledge-panel-empty" role="status">
              <span className="knowledge-panel-empty-icon" aria-hidden="true">
                <Search size={22} />
              </span>
              <strong>还没有开始测试</strong>
              <p>用文档里的原话，或一个具体业务问题，最容易看出召回是否准确。</p>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function SettingsField({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="knowledge-settings-field">
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function SettingsTab({
  base,
  canManage,
  onEdit,
  onDelete
}: {
  base: KnowledgeBase;
  canManage: boolean;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const engineBound = Boolean(base.engineType);
  const description = base.description?.trim();

  return (
    <div className="knowledge-panel knowledge-settings">
      <section className="knowledge-settings-card">
        <header className="knowledge-settings-card-head">
          <div>
            <h2>基本信息</h2>
            <p>名称、描述与谁可以看见这份知识。</p>
          </div>
          {canManage ? (
            <Button icon={<Pencil size={14} />} onClick={onEdit}>
              编辑
            </Button>
          ) : null}
        </header>
        <dl className="knowledge-settings-fields">
          <SettingsField label="名称">{base.name}</SettingsField>
          <SettingsField label="描述">
            {description ? description : <span className="knowledge-settings-muted">暂无描述</span>}
          </SettingsField>
          <SettingsField label="可见范围">
            {visibilityLabels[base.visibility] ?? base.visibility}
          </SettingsField>
          <SettingsField label="类型">{knowledgeKindLabel(base.kind)}</SettingsField>
          <SettingsField label="状态">
            <Tag variant="filled" color={base.enabled ? 'green' : 'default'}>
              {base.enabled ? '启用' : '已停用'}
            </Tag>
          </SettingsField>
          <SettingsField label="ID">
            <CopyableText value={base.id} />
          </SettingsField>
          <SettingsField label="创建时间">{formatFullDateTime(base.createdAt)}</SettingsField>
          <SettingsField label="更新时间">{formatFullDateTime(base.updatedAt)}</SettingsField>
        </dl>
      </section>

      <section className="knowledge-settings-card">
        <header className="knowledge-settings-card-head">
          <div>
            <h2>检索引擎</h2>
            <p>绑定状态决定文档能否被智能体检索到。</p>
          </div>
          <Tag variant="filled" color={baseStatusTagColors[base.status] ?? 'default'}>
            {baseStatusLabels[base.status] ?? base.status}
          </Tag>
        </header>
        <dl className="knowledge-settings-fields">
          <SettingsField label="引擎绑定">
            {engineBound
              ? `${engineTypeLabel(base.engineType)} · ${baseStatusLabels[base.status] ?? base.status}`
              : '未配置（知识库服务为空时仅保留元数据）'}
          </SettingsField>
          <SettingsField label="引擎类型">{engineTypeLabel(base.engineType)}</SettingsField>
          <SettingsField label="数据集 ID">
            {base.engineDatasetId ? (
              <CopyableText value={base.engineDatasetId} />
            ) : (
              <span className="knowledge-settings-muted">未绑定</span>
            )}
          </SettingsField>
        </dl>
        <div className="knowledge-settings-config">
          <div className="knowledge-settings-config-label">
            <Database size={14} aria-hidden="true" />
            引擎配置
          </div>
          <pre className="knowledge-config-json">
            {JSON.stringify(base.engineConfig ?? {}, null, 2)}
          </pre>
        </div>
      </section>

      {canManage ? (
        <section className="knowledge-settings-card knowledge-settings-danger-card">
          <header className="knowledge-settings-card-head">
            <div>
              <h2>危险操作</h2>
              <p>
                删除「{base.name}」后，文档与切片一并移除，引用它的检索节点将失效。此操作不可恢复。
              </p>
            </div>
            <Button danger icon={<Trash2 size={14} />} onClick={onDelete}>
              删除知识库
            </Button>
          </header>
        </section>
      ) : null}
    </div>
  );
}

function WorkflowUsageTab({ scope, base }: { scope: KnowledgeScope; base: KnowledgeBase }) {
  const usageQuery = useKnowledgeWorkflowUsage(scope, base.id);

  return (
    <QueryState
      isLoading={usageQuery.isLoading}
      error={usageQuery.error}
      data={usageQuery.data ?? []}
      isEmpty={(data) => data.length === 0}
      onRetry={() => usageQuery.refetch()}
      emptyDescription="没有工作流引用这个知识库。在编排器里添加「知识检索」节点即可接入。"
    >
      {(data) => (
        <div className="knowledge-workflow-list">
          {data.map((usage) => (
            <div key={usage.workflowId} className="knowledge-workflow-item">
              <div className="knowledge-workflow-item-header">
                <strong>{usage.name}</strong>
                <Tag variant="filled">
                  {workflowUsageSourceLabels[usage.source] ?? usage.source}
                </Tag>
              </div>
              <div className="knowledge-workflow-meta">
                <span>v{usage.version}</span>
                <Link
                  className="knowledge-workflow-link"
                  to={marketWorkflowEditorHref(usage.workflowId)}
                >
                  打开编排
                </Link>
              </div>
            </div>
          ))}
        </div>
      )}
    </QueryState>
  );
}

export function KnowledgeBaseDetail({
  scope,
  base,
  canManage,
  documentId,
  onBack
}: {
  scope: KnowledgeScope;
  base: KnowledgeBase;
  canManage: boolean;
  documentId?: string;
  onBack: () => void;
}) {
  const { message, modal } = AntdApp.useApp();
  const [editOpen, setEditOpen] = useState(false);
  const [editSubmitting, setEditSubmitting] = useState(false);
  const update = useUpdateKnowledgeBase(scope);
  const removeBase = useDeleteKnowledgeBase(scope);

  async function submitEdit(values: KnowledgeBaseFormValues) {
    setEditSubmitting(true);
    try {
      await update.mutateAsync({
        id: base.id,
        name: values.name,
        description: values.description,
        enabled: values.enabled
      });
      message.success('知识库已更新');
      setEditOpen(false);
    } catch (error) {
      message.error(error instanceof Error ? error.message : '保存失败');
    } finally {
      setEditSubmitting(false);
    }
  }

  function confirmDelete() {
    modal.confirm({
      title: '删除知识库',
      content: `删除「${base.name}」后，其中的文档与切片一并移除，引用它的「知识检索」节点将无法再检索。此操作不可恢复。`,
      okText: '删除',
      okButtonProps: { danger: true },
      cancelText: '取消',
      onOk: async () => {
        try {
          await removeBase.mutateAsync({ id: base.id });
          message.success('知识库已删除');
          onBack();
        } catch (error) {
          message.error(error instanceof Error ? error.message : '删除失败');
        }
      }
    });
  }

  return (
    <div className="knowledge-detail">
      <header className="knowledge-detail-header">
        <div className="knowledge-detail-heading">
          <h1 className="knowledge-detail-title" title={base.name}>
            {base.name}
          </h1>
          {!base.enabled && <Tag variant="filled">已停用</Tag>}
        </div>
      </header>

      <Tabs
        defaultActiveKey="documents"
        items={[
          {
            key: 'documents',
            label: `文档（${base.itemCount}）`,
            children: (
              <DocumentsTab
                scope={scope}
                base={base}
                canManage={canManage}
                documentId={documentId}
              />
            )
          },
          {
            key: 'retrieval',
            label: '检索测试',
            children: <RetrievalTestTab scope={scope} base={base} />
          },
          {
            key: 'settings',
            label: '设置',
            children: (
              <SettingsTab
                base={base}
                canManage={canManage}
                onEdit={() => setEditOpen(true)}
                onDelete={confirmDelete}
              />
            )
          },
          {
            key: 'workflows',
            label: '接入的工作流',
            children: <WorkflowUsageTab scope={scope} base={base} />
          }
        ]}
      />

      <KnowledgeBaseFormModal
        open={editOpen}
        editing={base}
        submitting={editSubmitting}
        onClose={() => setEditOpen(false)}
        onSubmit={(values) => void submitEdit(values)}
      />
    </div>
  );
}
