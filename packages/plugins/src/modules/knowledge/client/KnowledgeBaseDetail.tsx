import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { spectrumIcons } from '@keeco/shared/icons/SpectrumIcon';
import './KnowledgeHubPage.css';
import { MaterialDetailHeader } from '@keeco/components/advanced/resourceDocument/MaterialsCatalog';
import { FileTypeIcon } from '@keeco/components/advanced/fileExplorer/FileTypeIcon';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { Disclosure } from '@keeco/components/basic/Disclosure';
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
  Upload
} from '@keeco/components/basic';
import { Inbox, Pencil, Search, Trash2 } from 'lucide-react';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import type {
  KnowledgeBase,
  KnowledgeDocument,
  KnowledgeRetrievalResult,
  KnowledgeScope
} from '@keeco/shared/api/types/knowledge';
import { knowledgeBaseCanRetrieve } from '@keeco/plugins/knowledge/client/api/knowledge';
import { formatFullDateTime } from '@keeco/shared/domain';
import {
  useDeleteKnowledgeBase,
  useDeleteKnowledgeDocument,
  useKnowledgeDocuments,
  useKnowledgeWorkflowUsage,
  useRefreshKnowledgeDocument,
  useRetrieveKnowledge,
  useUpdateKnowledgeBase,
  useUploadKnowledgeDocument
} from '@keeco/plugins/knowledge/client/hooks';
import { ContentState, CopyableText, QueryState } from '@keeco/components/basic';
import { marketWorkflowEditorHref } from '@keeco/shared/menu/marketRoutes';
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
  documentId,
  browseOnly = false
}: {
  scope: KnowledgeScope;
  base: KnowledgeBase;
  canManage: boolean;
  documentId?: string;
  browseOnly?: boolean;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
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
    if (!hasParsing || !canManage) return undefined;
    const tick = () => {
      for (const doc of documentsRef.current) {
        if (doc.status === 'parsing' || doc.status === 'uploaded')
          refreshRef.current({ id: doc.id });
      }
    };
    tick();
    const timer = window.setInterval(tick, 3000);
    return () => window.clearInterval(timer);
  }, [hasParsing, canManage]);

  async function doUpload(file: File, onSuccess: () => void, onError: () => void) {
    try {
      await upload.mutateAsync({ knowledgeBaseId: base.id, file });
      message.success(`已上传「${file.name}」，处理完成后即可搜索`);
      onSuccess();
    } catch (error) {
      message.error(error instanceof Error ? error.message : '上传失败');
      onError();
    }
  }

  const columns = useMemo(
    () => [
      {
        title: interfaceCopy('文件名'),
        dataIndex: 'name',
        key: 'name',
        width: 240,
        ellipsis: true,
        render: (name: string, record: KnowledgeDocument) => (
          <Button
            type="text"
            inline
            className="knowledge-document-name"
            onClick={() => setChunksDoc(record)}
          >
            <FileTypeIcon name={name} mediaType={record.mimeType} size={24} />
            <span>{name}</span>
          </Button>
        )
      },
      {
        title: interfaceCopy('类型'),
        dataIndex: 'mimeType',
        key: 'mimeType',
        width: 100,
        render: (value: string) => documentTypeLabel(value)
      },
      {
        title: interfaceCopy('大小'),
        dataIndex: 'sizeBytes',
        key: 'sizeBytes',
        width: 90,
        render: (value: number) => formatBytes(value)
      },
      {
        title: interfaceCopy('状态'),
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
              <StatusNotice
                as="span"
                tone="error"

                style={{ fontSize: 'calc(12px * var(--keeco-font-size-scale, 1))' }}
              >
                {record.error}
              </StatusNotice>
            ) : null}
          </Space>
        )
      },
      {
        title: interfaceCopy('更新时间'),
        dataIndex: 'updatedAt',
        key: 'updatedAt',
        width: 170,
        render: (value: string) => formatFullDateTime(value)
      },
      {
        title: interfaceCopy('操作'),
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
              {interfaceCopy('查看内容')}
            </Button>
            {canManage ? (
              <Popconfirm
                title={interfaceCopy('删除文档')}
                description={`「${record.name}」及其内容将从知识库中删除。`}
                okText={interfaceCopy('删除')}
                okButtonProps={{ danger: true }}
                cancelText={interfaceCopy('取消')}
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
                  {interfaceCopy('删除')}
                </Button>
              </Popconfirm>
            ) : null}
          </Space>
        )
      }
    ],
    [base.id, canManage, remove, message, interfaceLanguage]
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
          <p className="knowledge-upload-hint">{interfaceCopy('点击或拖拽文件到此处上传')}</p>
          <p className="knowledge-upload-sub">
            {interfaceCopy(
              '支持 TXT、Markdown、HTML、PDF、Word、Excel、PPT、JSON，单个文件不超过 30MB'
            )}
          </p>
        </Upload.Dragger>
      ) : null}
      <QueryState
        isLoading={documentsQuery.isLoading}
        error={documentsQuery.error}
        data={documentsQuery.data ?? []}
        isEmpty={(data) => data.length === 0}
        onRetry={() => documentsQuery.refetch()}
        emptyDescription="暂无文档"
      >
        {(data) =>
          browseOnly ? (
            <ul className="knowledge-reading-list">
              {data.map((doc) => (
                <li key={doc.id}>
                  <Button type="text" onClick={() => setChunksDoc(doc)}>
                    <FileTypeIcon name={doc.name} mediaType={doc.mimeType} size={24} />
                    {doc.name}
                  </Button>
                  <span>{documentStatusLabels[doc.status]}</span>
                </li>
              ))}
            </ul>
          ) : (
            <Table
              rowKey="id"
              size="small"
              columns={columns}
              dataSource={data}
              scroll={{ x: 900 }}
              pagination={data.length > 20 ? { pageSize: 20, showSizeChanger: false } : false}
            />
          )
        }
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
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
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
      {!canRetrieve ? (
        <ContentState
          title={base.enabled ? interfaceCopy('知识库尚未准备好') : interfaceCopy('知识库已停用')}
          description={
            base.enabled ? '请先上传文档，等待处理完成后再搜索。' : '启用后即可搜索其中的内容。'
          }
        />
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
              placeholder={interfaceCopy('例如：退货需要哪些材料？')}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              allowClear
              prefix={<Search size={16} />}
              aria-label={interfaceCopy('搜索问题')}
            />
            <div className="knowledge-retrieval-controls">
              <label className="knowledge-retrieval-topk">
                <span>{interfaceCopy('结果数量')}</span>
                <InputNumber
                  min={1}
                  max={20}
                  value={topK}
                  onChange={(value) => setTopK(value ?? 5)}
                  aria-label={interfaceCopy('结果数量')}
                />
              </label>
              <Button
                type="primary"
                htmlType="submit"
                loading={retrieve.isPending}
                disabled={!query.trim()}
              >
                {interfaceCopy('搜索')}
              </Button>
            </div>
          </form>

          {retrieve.isPending ? (
            <div className="knowledge-retrieval-pending" aria-busy="true">
              <Skeleton active title={{ width: '30%' }} paragraph={{ rows: 3 }} />
            </div>
          ) : retrieve.data ? (
            retrieve.data.length === 0 ? (
              <ContentState
                title={interfaceCopy('没有找到相关内容')}
                description={interfaceCopy('换个问法，或确认文档已经完成解析后再试。')}
              />
            ) : (
              <section className="knowledge-retrieval-results" aria-live="polite">
                <header className="knowledge-retrieval-results-head">
                  <h2>
                    {interfaceCopy('召回 ')}
                    {retrieve.data.length}
                    {interfaceCopy(' 条')}
                  </h2>
                  <span>{interfaceCopy('按相似度从高到低排列')}</span>
                </header>
                <ol className="knowledge-retrieval-list">
                  {retrieve.data.map((result, index) => {
                    const percent = retrievalScorePercent(result.score);
                    return (
                      <li key={`${result.sourceRef}-${index}`} className="knowledge-retrieval-item">
                        <div className="knowledge-retrieval-item-header">
                          <span className="knowledge-retrieval-rank">{index + 1}</span>
                          <div
                            className="knowledge-retrieval-score"
                            title={interfaceCopy('相似度 {{v0}}%', { v0: percent })}
                          >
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
            <ContentState title={interfaceCopy('输入问题，查找知识库中的内容')} />
          )}
        </>
      )}
    </div>
  );
}

function SettingsField({ label, children }: { label: string; children: ReactNode }) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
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
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const description = base.description?.trim();

  return (
    <div className="knowledge-panel knowledge-settings">
      <section className="knowledge-settings-card">
        <header className="knowledge-settings-card-head">
          <div>
            <h2>{interfaceCopy('基本信息')}</h2>
          </div>
          {canManage ? (
            <Button variant="outlined" icon={<Pencil size={14} />} onClick={onEdit}>
              {interfaceCopy('编辑')}
            </Button>
          ) : null}
        </header>
        <dl className="knowledge-settings-fields">
          <SettingsField label={interfaceCopy('名称')}>{base.name}</SettingsField>
          <SettingsField label={interfaceCopy('描述')}>
            {description ? (
              description
            ) : (
              <span className="knowledge-settings-muted">{interfaceCopy('暂无描述')}</span>
            )}
          </SettingsField>
          <SettingsField label={interfaceCopy('可见范围')}>
            {visibilityLabels[base.visibility] ?? base.visibility}
          </SettingsField>
          <SettingsField label={interfaceCopy('状态')}>
            <Tag variant="filled" color={base.enabled ? 'green' : 'default'}>
              {base.enabled ? interfaceCopy('启用') : interfaceCopy('已停用')}
            </Tag>
          </SettingsField>
          <SettingsField label={interfaceCopy('创建时间')}>
            {formatFullDateTime(base.createdAt)}
          </SettingsField>
          <SettingsField label={interfaceCopy('更新时间')}>
            {formatFullDateTime(base.updatedAt)}
          </SettingsField>
        </dl>
      </section>

      <Disclosure className="knowledge-settings-advanced">
        <Disclosure.Summary>{interfaceCopy('高级信息')}</Disclosure.Summary>
        <section className="knowledge-settings-card">
          <header className="knowledge-settings-card-head">
            <div>
              <h2>{interfaceCopy('检索引擎')}</h2>
            </div>
            <Tag variant="filled" color={baseStatusTagColors[base.status] ?? 'default'}>
              {baseStatusLabels[base.status] ?? base.status}
            </Tag>
          </header>
          <dl className="knowledge-settings-fields">
            <SettingsField label="ID">
              <CopyableText value={base.id} />
            </SettingsField>
            <SettingsField label={interfaceCopy('类型')}>
              {knowledgeKindLabel(base.kind)}
            </SettingsField>
            <SettingsField label={interfaceCopy('引擎类型')}>
              {engineTypeLabel(base.engineType)}
            </SettingsField>
            <SettingsField label={interfaceCopy('数据集 ID')}>
              {base.engineDatasetId ? (
                <CopyableText value={base.engineDatasetId} />
              ) : (
                <span className="knowledge-settings-muted">{interfaceCopy('未绑定')}</span>
              )}
            </SettingsField>
          </dl>
          {Object.keys(base.engineConfig ?? {}).length > 0 && (
            <Disclosure className="knowledge-settings-config">
              <Disclosure.Summary className="knowledge-settings-config-label">
                {interfaceCopy('引擎配置')}
              </Disclosure.Summary>
              <pre className="knowledge-config-json">
                {JSON.stringify(base.engineConfig, null, 2)}
              </pre>
            </Disclosure>
          )}
        </section>
      </Disclosure>

      {canManage ? (
        <section className="knowledge-settings-card knowledge-settings-danger-card">
          <header className="knowledge-settings-card-head">
            <div>
              <h2>{interfaceCopy('删除知识库')}</h2>
              <StatusNotice as="p" tone="warning">
                {interfaceCopy('删除「')}
                {base.name}
                {interfaceCopy('」及其中的文档将被永久删除，相关工作流将无法再使用它。')}
              </StatusNotice>
            </div>
            <Button variant="outlined" danger icon={<Trash2 size={14} />} onClick={onDelete}>
              {interfaceCopy('删除知识库')}
            </Button>
          </header>
        </section>
      ) : null}
    </div>
  );
}

function WorkflowUsageTab({ scope, base }: { scope: KnowledgeScope; base: KnowledgeBase }) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const usageQuery = useKnowledgeWorkflowUsage(scope, base.id);

  return (
    <QueryState
      isLoading={usageQuery.isLoading}
      error={usageQuery.error}
      data={usageQuery.data ?? []}
      isEmpty={(data) => data.length === 0}
      onRetry={() => usageQuery.refetch()}
      emptyDescription="暂无工作流使用这个知识库。"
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
                  {interfaceCopy('打开编排')}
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
  browseOnly = false,
  backLabel = interfaceCopy('返回知识库'),
  onBack
}: {
  scope: KnowledgeScope;
  base: KnowledgeBase;
  canManage: boolean;
  documentId?: string;
  browseOnly?: boolean;
  backLabel?: string;
  onBack: () => void;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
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
      title: interfaceCopy('删除知识库'),
      content: `「${base.name}」及其中的文档将被永久删除，相关工作流将无法再使用它。此操作无法撤销。`,
      okText: interfaceCopy('删除'),
      okButtonProps: { danger: true },
      cancelText: interfaceCopy('取消'),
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
      <MaterialDetailHeader
        backLabel={backLabel}
        onBack={onBack}
        icon={<spectrumIcons.knowledge size={48} />}
        title={base.name}
        meta={
          (base.description || !base.enabled) && (
            <>
              {base.description && (
                <p className="knowledge-detail-description">{base.description}</p>
              )}
              {!base.enabled && <Tag variant="filled">{interfaceCopy('已停用')}</Tag>}
            </>
          )
        }
      />

      {browseOnly ? (
        <DocumentsTab
          browseOnly
          scope={scope}
          base={base}
          canManage={false}
          documentId={documentId}
        />
      ) : (
        <Tabs
          defaultActiveKey="documents"
          items={[
            {
              key: 'documents',
              label: interfaceCopy('文档（{{v0}}）', { v0: base.itemCount }),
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
              label: interfaceCopy('搜索知识库'),
              children: <RetrievalTestTab scope={scope} base={base} />
            },
            {
              key: 'settings',
              label: interfaceCopy('设置'),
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
              label: interfaceCopy('相关工作流'),
              children: <WorkflowUsageTab scope={scope} base={base} />
            }
          ]}
        />
      )}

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
