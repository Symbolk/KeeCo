import {
  App,
  Badge,
  Button,
  Card,
  Checkbox,
  DatePicker,
  Descriptions,
  Divider,
  Input,
  Modal,
  Select,
  Space,
  Spin,
  Tag,
  Tree,
  Typography
} from 'antd';
import { ArrowLeft, Download, Upload } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  ApiError,
  beginActiveTenantScope,
  type CoreMemorySection,
  type MemoryItem,
  type MemoryItemFilters,
  type SelfCoreMemoryUserView
} from '@tlaic/shared/api';
import { useCurrentUser } from '@tlaic/shared/auth';
import {
  useImportMemories,
  useMemoryItems,
  useMemoryPluginHealth,
  usePushMemories,
  useSelfCoreMemory,
  useUpdateSelfCoreMemory
} from '@tlaic/shared/hooks';
import { ResourceExplorer } from '../../workspace/ResourceExplorer';
import { memorySections, type MemorySection } from '../../workspace/ResourcePanels';
import { MarketplaceTagFilter } from '../MarketplaceTagFilter';
import MemoryGraph from './MemoryGraph';
import MemoryPluginPanel from './MemoryPluginPanel';
import {
  MemoryRichTextEditor,
  markdownToMemoryEditorHTML,
  memoryEditorHTMLToMarkdown,
  type MemoryEditorSaveState
} from './MemoryRichTextEditor';
import MemorySessionsPanel from './MemorySessionsPanel';
import MemoryTimeline from './MemoryTimeline';
import { buildSourcePathTree, filterMemoryItems } from './memoryItem';
import {
  detectImportAdapter,
  fallbackImportAdapters,
  parseImportedFiles,
  sampleItemsFor
} from './importAdapters';
import type { MemoryImportPreview } from './parseOpenClawBundle';
import './MemoryWorkbench.css';

type WorkbenchTab = 'timeline' | 'graph' | 'sessions' | 'tree' | 'plugin';
type MemoryPageView = 'core' | 'workbench';
type CoreMemoryTab = 'text' | 'private' | 'team' | 'tenant';
const coreTabLabels: Record<CoreMemoryTab, string> = {
  text: '个人公开记忆',
  private: '隐私记忆',
  team: '所属团队记忆',
  tenant: '全局记忆'
};

export default function MemoryWorkbenchPage() {
  const { message } = App.useApp();
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedSection = searchParams.get('section');
  const linkedItemId = searchParams.get('itemId')?.trim() || undefined;
  const user = useCurrentUser();
  const userDisplayName = user?.name?.trim() || user?.email?.trim() || '当前账号';
  const [scopeReady, setScopeReady] = useState(false);
  const [pageView, setPageView] = useState<MemoryPageView>(
    linkedItemId || requestedSection === 'archive' ? 'workbench' : 'core'
  );
  const [coreTab, setCoreTab] = useState<CoreMemoryTab>(
    requestedSection === 'private' || requestedSection === 'team' || requestedSection === 'tenant'
      ? requestedSection
      : 'text'
  );
  const coreMemory = useSelfCoreMemory({ enabled: scopeReady, retry: false });
  const updateCoreMemory = useUpdateSelfCoreMemory();
  const coreMemoryRef = useRef<SelfCoreMemoryUserView | undefined>(undefined);
  const [coreSaveStates, setCoreSaveStates] = useState<
    Record<CoreMemorySection, MemoryEditorSaveState>
  >({ text: 'idle', private: 'idle' });
  const workbenchReady = scopeReady && pageView === 'workbench';
  const health = useMemoryPluginHealth({ enabled: workbenchReady });
  const importer = useImportMemories();
  const push = usePushMemories();
  const [localItems, setLocalItems] = useState<MemoryItem[]>([]);
  const [selectedId, setSelectedId] = useState<string>();
  const [checkedIds, setCheckedIds] = useState(new Set<string>());
  const [tab, setTab] = useState<WorkbenchTab>('timeline');
  const [filters, setFilters] = useState<{
    source?: string;
    kind?: string;
    pluginStatus?: string;
    keyword?: string;
    dateRange?: [string, string];
  }>({});
  const query = useMemoryItems(
    {
      source: filters.source,
      kind: filters.kind as MemoryItemFilters['kind'],
      pluginStatus: filters.pluginStatus as MemoryItemFilters['pluginStatus'],
      keyword: filters.keyword,
      from: filters.dateRange?.[0],
      to: filters.dateRange?.[1]
    },
    { enabled: workbenchReady, retry: false }
  );
  const [preview, setPreview] = useState<MemoryImportPreview>();
  const previewRef = useRef<MemoryImportPreview | undefined>(undefined);
  const [previewItemId, setPreviewItemId] = useState<string>();
  const [previewSaveState, setPreviewSaveState] = useState<MemoryEditorSaveState>('idle');
  const [adapter, setAdapter] = useState('openclaw');
  const [pluginId, setPluginId] = useState<string>();
  const directoryInput = useRef<HTMLInputElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setLocalItems([]);
    setSelectedId(linkedItemId);
    setCheckedIds(new Set());
    setPreview(undefined);
    previewRef.current = undefined;
    setPreviewItemId(undefined);
    setPreviewSaveState('idle');
    setPageView(linkedItemId ? 'workbench' : 'core');
    setCoreTab('text');
    coreMemoryRef.current = undefined;
    setCoreSaveStates({ text: 'idle', private: 'idle' });
    const scope = beginActiveTenantScope(user?.tenantId);
    setScopeReady(Boolean(user?.tenantId));
    return scope.release;
  }, [user?.tenantId, user?.id, linkedItemId]);

  useEffect(() => {
    setPageView(linkedItemId || requestedSection === 'archive' ? 'workbench' : 'core');
    setCoreTab(
      requestedSection === 'private' || requestedSection === 'team' || requestedSection === 'tenant'
        ? requestedSection
        : 'text'
    );
  }, [requestedSection, linkedItemId, user?.tenantId, user?.id]);

  function openSection(section: MemorySection) {
    const next = new URLSearchParams(searchParams);
    next.delete('itemId');
    next.set('section', section);
    setSearchParams(next, { replace: true });
    setPageView(section === 'archive' ? 'workbench' : 'core');
    if (section !== 'archive') setCoreTab(section);
  }

  useEffect(() => {
    coreMemoryRef.current = coreMemory.data?.user;
  }, [coreMemory.data]);

  const items = useMemo(
    () => mergeItems(localItems, query.data?.items ?? []),
    [localItems, query.data?.items]
  );
  const adapters = health.data?.adapters?.length ? health.data.adapters : fallbackImportAdapters;
  const plugins = health.data?.connections ?? health.data?.plugins ?? [];
  const onlinePlugins = plugins.filter((plugin) => plugin.status === 'online');
  const activePluginId =
    pluginId && plugins.some((plugin) => plugin.id === pluginId)
      ? pluginId
      : (onlinePlugins[0]?.id ?? plugins[0]?.id);
  const pluginBadge = describePluginBadge(health.data);
  const sampleAdapter = adapters.find((item) => item.hasSample)?.id ?? 'openclaw';
  const sourceOptions = useMemo(() => {
    const known = new Map(adapters.map((item) => [item.id, item.name]));
    items.forEach((item) => {
      if (!known.has(item.source)) known.set(item.source, item.source);
    });
    return [...known].map(([value, label]) => ({ value, label }));
  }, [adapters, items]);
  const visibleItems = useMemo(() => filterMemoryItems(items, filters), [filters, items]);
  const timelineItems = useMemo(
    () => visibleItems.filter((item) => item.kind === 'memory' || item.kind === 'persona'),
    [visibleItems]
  );
  const sourceTree = useMemo(() => buildSourcePathTree(visibleItems), [visibleItems]);
  const previewDocuments = useMemo(
    () => preview?.items.filter((item) => item.kind === 'memory' || item.kind === 'persona') ?? [],
    [preview]
  );
  const previewItem =
    previewDocuments.find((item) => item.id === previewItemId) ?? previewDocuments[0];
  const selected = items.find((item) => item.id === selectedId) ?? timelineItems[0];
  const relatedSession = selected?.sessionId
    ? items.find((item) => item.kind === 'session' && item.sessionId === selected.sessionId)
    : undefined;
  const relatedTrajectory = selected?.sessionId
    ? items.find((item) => item.kind === 'trajectory' && item.sessionId === selected.sessionId)
    : undefined;

  async function handleFiles(event: ChangeEvent<HTMLInputElement>) {
    if (!event.target.files?.length) return;
    try {
      const detected = detectImportAdapter(event.target.files);
      const parsed = await parseImportedFiles(detected, event.target.files);
      setAdapter(detected);
      setPreview(parsed);
      previewRef.current = parsed;
      setPreviewItemId(
        parsed.items.find((item) => item.kind === 'memory' || item.kind === 'persona')?.id
      );
      setPreviewSaveState('idle');
    } catch (error) {
      void message.error(error instanceof Error ? error.message : '文件解析失败');
    } finally {
      event.target.value = '';
    }
  }

  async function saveCoreMemory(section: CoreMemorySection, html: string) {
    const current = coreMemoryRef.current ?? coreMemory.data?.user;
    if (!current) throw new Error('核心记忆尚未加载');
    try {
      const saved = await updateCoreMemory.mutateAsync({
        section,
        text: memoryEditorHTMLToMarkdown(html),
        expectedRevision: current.revision
      });
      coreMemoryRef.current = saved;
    } catch (error) {
      if (error instanceof ApiError && error.isConflict) {
        const refreshed = await coreMemory.refetch();
        coreMemoryRef.current = refreshed.data?.user;
        void message.error('记忆已在其他位置更新，请查看最新内容后重新编辑。');
      } else {
        void message.error(error instanceof Error ? error.message : '记忆保存失败，请重试。');
      }
      throw error;
    }
  }

  async function confirmImport() {
    const pendingPreview = previewRef.current ?? preview;
    if (!pendingPreview) return;
    try {
      const saved = await importer.mutateAsync({
        adapter: pendingPreview.adapter ?? adapter,
        bundleName: pendingPreview.bundleName,
        items: pendingPreview.items
      });
      setLocalItems((current) => mergeItems(current, saved.items ?? []));
      clearPreview();
      void message.success(`已导入 ${saved.imported} 条记忆`);
    } catch {
      setLocalItems((current) => mergeItems(current, pendingPreview.items));
      clearPreview();
      void message.warning('后端暂不可用，解析结果已保留在本页');
    }
  }

  function clearPreview() {
    setPreview(undefined);
    previewRef.current = undefined;
    setPreviewItemId(undefined);
    setPreviewSaveState('idle');
  }

  async function updatePreviewMarkdown(html: string) {
    if (!previewItem) return;
    const markdown = memoryEditorHTMLToMarkdown(html);
    const update = (current?: MemoryImportPreview) => {
      if (!current) return current;
      return {
        ...current,
        items: current.items.map((item) =>
          item.id === previewItem.id
            ? {
                ...item,
                rawMarkdown: markdown,
                summary: summarizeMarkdown(markdown)
              }
            : item
        )
      };
    };
    setPreview((current) => {
      const next = update(current);
      previewRef.current = next;
      return next;
    });
  }

  async function loadSample() {
    const sample = sampleItemsFor(sampleAdapter);
    if (!sample.length) {
      void message.error('当前适配器没有内置示例');
      return;
    }
    try {
      const saved = await importer.mutateAsync({
        adapter: sampleAdapter,
        bundleName: `${sampleAdapter}-sample`,
        items: sample
      });
      setLocalItems((current) => mergeItems(current, saved.items ?? []));
      setSelectedId(saved.items?.find((item) => item.kind === 'memory')?.id);
      void message.success(`示例已加载（${saved.imported} 条）`);
    } catch (error) {
      void message.error(error instanceof Error ? error.message : '示例未保存，请重试。');
    }
  }

  async function pushSelected() {
    try {
      const result = await push.mutateAsync({ ids: [...checkedIds], pluginId: activePluginId });
      setCheckedIds(new Set(result.failed));
      if (result.failed.length)
        void message.warning(
          `已同步 ${result.synced.length} 条，${result.failed.length} 条需查看状态；结果未知时不会重复推送。`
        );
      else void message.success(`已同步 ${result.synced.length} 条记忆`);
    } catch (error) {
      void message.error(error instanceof Error ? error.message : '推送失败');
    }
  }

  return (
    <ResourceExplorer
      title="记忆"
      className="memory-explorer"
      section={pageView === 'workbench' ? 'archive' : coreTab}
      sections={memorySections}
      onChange={openSection}
      actions={
        <div className="memory-page-actions">
          {pageView === 'core' ? null : (
            <>
              <Button icon={<ArrowLeft size={15} />} onClick={() => openSection('text')}>
                返回核心记忆
              </Button>
              <Button icon={<Download size={15} />} onClick={() => directoryInput.current?.click()}>
                导入目录
              </Button>
              <Button icon={<Upload size={15} />} onClick={() => fileInput.current?.click()}>
                导入文件
              </Button>
              <Button onClick={() => void loadSample()} loading={importer.isPending}>
                加载示例
              </Button>
              <Button onClick={() => setTab('plugin')}>试召回</Button>
              <Button
                type="primary"
                disabled={onlinePlugins.length === 0 || checkedIds.size === 0}
                loading={push.isPending}
                onClick={() => void pushSelected()}
              >
                推送到记忆连接（{checkedIds.size}）
              </Button>
            </>
          )}
        </div>
      }
      footer={
        <span>
          {pageView === 'workbench'
            ? visibleItems.length + ' 条记录'
            : coreTab === 'private'
              ? '仅自己可见'
              : coreTab === 'text'
                ? '在你参与的对话中使用'
                : '共享记忆 · 只读'}
        </span>
      }
    >
      <div className={`memory-workbench${pageView === 'core' ? ' memory-personal-view' : ''}`}>
        {!user?.tenantId && (
          <Card className="memory-tenant-warning">
            <Space direction="vertical" size={4}>
              <Typography.Text type="danger">
                当前账号未加入可用团队，记忆工作台暂不可用。
              </Typography.Text>
              <Typography.Text type="secondary">
                请切换到已加入的团队后重试；如果仍无法使用，请退出后重新登录。
              </Typography.Text>
            </Space>
          </Card>
        )}

        {user?.tenantId && pageView === 'core' ? (
          <section className="memory-document" aria-label={coreTabLabels[coreTab]}>
            <div className="memory-document-heading">
              <h1>{coreTabLabels[coreTab]}</h1>
              {coreTab === 'team' || coreTab === 'tenant' ? <Tag>只读</Tag> : null}
            </div>
            {coreMemory.isLoading && !coreMemory.data ? (
              <div className="memory-core-loading">
                <Spin />
              </div>
            ) : coreMemory.isError || !coreMemory.data ? (
              <div className="memory-core-error-content">
                <Typography.Text type="danger">记忆读取失败</Typography.Text>
                <Button onClick={() => void coreMemory.refetch()}>重试</Button>
              </div>
            ) : coreTab === 'text' || coreTab === 'private' ? (
              <>
                <MemoryRichTextEditor
                  key={coreTab}
                  value={markdownToMemoryEditorHTML(coreMemory.data.user[coreTab])}
                  valueKey={`${coreTab}:${coreMemory.data.user.revision}`}
                  ariaLabel={`${coreTabLabels[coreTab]}正文`}
                  toolbarAriaLabel={`${coreTabLabels[coreTab]}格式工具栏`}
                  emptyActionLabel="添加记忆"
                  onSave={(html) => saveCoreMemory(coreTab, html)}
                  onSaveStateChange={(state) =>
                    setCoreSaveStates((current) => ({ ...current, [coreTab]: state }))
                  }
                />
                <div className="memory-document-footer">
                  <span>{coreTab === 'private' ? '仅自己可见' : '在你参与的对话中使用'}</span>
                  <span role="status">{coreEditorStatusText(coreSaveStates[coreTab])}</span>
                </div>
              </>
            ) : coreTab === 'team' ? (
              <div className="memory-readonly-documents">
                {coreMemory.data.teams.length ? (
                  coreMemory.data.teams.map((team) => (
                    <article className="memory-readonly-document" key={team.entityId}>
                      <h2>{team.label || '未命名团队'}</h2>
                      {team.text.trim() ? (
                        <div className="memory-markdown-detail">
                          <ReactMarkdown remarkPlugins={[remarkGfm]}>{team.text}</ReactMarkdown>
                        </div>
                      ) : (
                        <Typography.Text type="secondary">暂无团队记忆</Typography.Text>
                      )}
                    </article>
                  ))
                ) : (
                  <Typography.Text type="secondary">当前账号暂未加入团队</Typography.Text>
                )}
              </div>
            ) : (
              <div className="memory-readonly-document">
                <h2>{coreMemory.data.tenant.label || '当前工作空间'}</h2>
                {coreMemory.data.tenant.text.trim() ? (
                  <div className="memory-markdown-detail">
                    <ReactMarkdown remarkPlugins={[remarkGfm]}>
                      {coreMemory.data.tenant.text}
                    </ReactMarkdown>
                  </div>
                ) : (
                  <Typography.Text type="secondary">暂无全局记忆</Typography.Text>
                )}
              </div>
            )}
          </section>
        ) : null}

        {user?.tenantId && pageView === 'workbench' ? (
          <>
            <div className="memory-workbench-section-heading">
              <div>
                <Typography.Title level={2}>导入与浏览</Typography.Title>
                <Typography.Text type="secondary">
                  管理外部记忆文件、会话轨迹和记忆连接数据。
                </Typography.Text>
              </div>
            </div>

            <div className="memory-toolbar">
              <Badge status={pluginBadge.status} text={pluginBadge.text} />
              {plugins.length > 0 && (
                <Select
                  value={activePluginId}
                  className="memory-toolbar-select"
                  placeholder="选择记忆连接"
                  options={plugins.map((plugin) => ({
                    value: plugin.id,
                    label: `${plugin.name || plugin.id}${plugin.status === 'online' ? '' : '（不可用）'}`
                  }))}
                  onChange={setPluginId}
                />
              )}
              <Select
                value={adapter}
                className="memory-toolbar-select"
                options={adapters.map((item) => ({ value: item.id, label: item.name }))}
                onChange={setAdapter}
              />
              <MemoryFilterFields
                filters={filters}
                sourceOptions={sourceOptions}
                onChange={setFilters}
              />
              <span className="memory-toolbar-meta">
                <Tag>KeeCoMem</Tag>
                当前账号：{userDisplayName}
              </span>
            </div>

            <div className="memory-layout">
              <Card className="memory-content-card">
                <MarketplaceTagFilter<WorkbenchTab>
                  ariaLabel="记忆视图切换"
                  value={tab}
                  onChange={setTab}
                  options={[
                    { label: '时间轴', value: 'timeline' },
                    { label: '图谱', value: 'graph' },
                    { label: '会话与轨迹', value: 'sessions' },
                    { label: '文件目录', value: 'tree' },
                    { label: '连接数据', value: 'plugin' }
                  ]}
                />
                <div className="memory-content-body">
                  {query.isLoading && !items.length ? (
                    <Spin className="memory-content-spin" />
                  ) : tab === 'timeline' ? (
                    <MemoryTimeline
                      items={timelineItems}
                      selectedId={selected?.id}
                      checkedIds={checkedIds}
                      onSelect={(item) => setSelectedId(item.id)}
                      onCheck={(id, checked) =>
                        setCheckedIds((current) => {
                          const next = new Set(current);
                          if (checked) next.add(id);
                          else next.delete(id);
                          return next;
                        })
                      }
                    />
                  ) : tab === 'graph' ? (
                    <MemoryGraph
                      items={timelineItems}
                      userId={user?.id ?? 'unknown'}
                      userLabel={userDisplayName}
                      selectedId={selected?.id}
                      onSelect={(item) => setSelectedId(item.id)}
                    />
                  ) : tab === 'sessions' ? (
                    <MemorySessionsPanel
                      items={visibleItems}
                      selectedId={selected?.id}
                      onSelect={(item) => setSelectedId(item.id)}
                    />
                  ) : tab === 'tree' ? (
                    sourceTree.length ? (
                      <Tree
                        aria-label="记忆文件目录"
                        className="memory-source-tree"
                        defaultExpandAll
                        selectedKeys={selected ? [selected.id] : []}
                        treeData={sourceTree}
                        onSelect={(keys) => {
                          const id = String(keys[0] ?? '');
                          if (items.some((item) => item.id === id)) setSelectedId(id);
                        }}
                      />
                    ) : (
                      <Typography.Text type="secondary">暂无可浏览的记忆文件</Typography.Text>
                    )
                  ) : (
                    <MemoryPluginPanel
                      health={health.data}
                      pluginId={activePluginId}
                      onPluginIdChange={setPluginId}
                    />
                  )}
                </div>
              </Card>
              <MemoryDetail
                item={selected}
                relatedSession={relatedSession}
                relatedTrajectory={relatedTrajectory}
                onOpenRelated={(item) => {
                  setSelectedId(item.id);
                  setTab('sessions');
                }}
              />
            </div>
          </>
        ) : null}
      </div>

      <input
        ref={directoryInput}
        type="file"
        multiple
        hidden
        onChange={(event) => void handleFiles(event)}
        {...({ webkitdirectory: '' } as Record<string, string>)}
      />
      <input
        ref={fileInput}
        type="file"
        multiple
        hidden
        accept=".md,.json,.jsonl,.txt"
        onChange={(event) => void handleFiles(event)}
      />

      <Modal
        open={Boolean(preview)}
        title="导入解析预览"
        okText="写入工作台"
        cancelText="取消"
        width={820}
        confirmLoading={importer.isPending}
        onOk={() => void confirmImport()}
        onCancel={clearPreview}
      >
        {preview && (
          <div className="memory-import-preview">
            <Descriptions column={2} size="small">
              <Descriptions.Item label="导入包">{preview.bundleName}</Descriptions.Item>
              <Descriptions.Item label="将生成">
                {preview.items.length} 条（含 Session / 轨迹浏览项）
              </Descriptions.Item>
              <Descriptions.Item label="日期范围">
                {preview.dateRange?.map((date) => date.slice(0, 16)).join(' ～ ') ?? '仅常驻人设'}
              </Descriptions.Item>
              <Descriptions.Item label="Session">
                {preview.sessionAttachmentCount} 个（在「会话与轨迹」查看）
              </Descriptions.Item>
              <Descriptions.Item label="跳过的轨迹包/指针">
                {preview.ignoredTrajectories} 个
              </Descriptions.Item>
              <Descriptions.Item label="忽略 deleted sessions">
                {preview.ignoredDeletedSessions} 个
              </Descriptions.Item>
              <Descriptions.Item label="归属账号">{userDisplayName}</Descriptions.Item>
            </Descriptions>

            {previewItem ? (
              <section className="memory-import-editor" aria-label="导入正文预览">
                <div className="memory-import-editor-heading">
                  <div>
                    <Typography.Text strong>导入前编辑正文</Typography.Text>
                    <Typography.Text type="secondary">
                      修改只会随本次导入提交，不会改动原始文件。
                    </Typography.Text>
                  </div>
                  <Select
                    aria-label="选择要编辑的导入记忆"
                    value={previewItem.id}
                    options={previewDocuments.map((item) => ({
                      value: item.id,
                      label: item.sourcePath || item.title
                    }))}
                    onChange={(id) => {
                      setPreviewItemId(id);
                      setPreviewSaveState('idle');
                    }}
                  />
                </div>
                <Typography.Text className="memory-import-editor-status" type="secondary">
                  {previewEditorStatusText(previewSaveState)}
                </Typography.Text>
                <MemoryRichTextEditor
                  value={markdownToMemoryEditorHTML(previewItem.rawMarkdown)}
                  valueKey={previewItem.id}
                  ariaLabel="导入记忆正文"
                  toolbarAriaLabel="导入记忆格式工具栏"
                  emptyActionLabel="点击编辑导入正文"
                  onSave={updatePreviewMarkdown}
                  onSaveStateChange={setPreviewSaveState}
                />
              </section>
            ) : null}
          </div>
        )}
      </Modal>
    </ResourceExplorer>
  );
}

function describePluginBadge(health?: {
  status?: string;
  connected?: boolean;
  plugins?: Array<{ id?: string; name?: string; status?: string }>;
  connections?: Array<{ id?: string; name?: string; status?: string }>;
}): { status: 'default' | 'success' | 'warning'; text: string } {
  const plugins = health?.connections ?? health?.plugins ?? [];
  if (!plugins.length || health?.status === 'none') {
    return { status: 'default', text: '暂无记忆连接' };
  }
  const online = plugins.filter((plugin) => plugin.status === 'online').length;
  if (online === plugins.length) {
    return { status: 'success', text: `${online} 个连接在线` };
  }
  if (online > 0) {
    return { status: 'warning', text: `${online} / ${plugins.length} 个连接在线` };
  }
  return { status: 'warning', text: '已配置连接当前不可用' };
}

function previewEditorStatusText(state: MemoryEditorSaveState): string {
  if (state === 'editing') return '编辑中，离开正文后更新预览';
  if (state === 'saving') return '正在更新预览…';
  if (state === 'saved') return '预览已更新';
  if (state === 'error') return '预览更新失败，请重试';
  if (state === 'too-long') return '正文超过 131072 个字符，尚未更新';
  return '点击正文即可编辑';
}

function coreEditorStatusText(state: MemoryEditorSaveState): string {
  if (state === 'editing') return '编辑中，离开正文后保存';
  if (state === 'saving') return '正在保存…';
  if (state === 'saved') return '已保存，将在下一次对话中生效';
  if (state === 'error') return '保存失败，请重新编辑';
  if (state === 'too-long') return '内容超过 131072 个字符，尚未保存';
  return '点击正文开始编辑';
}

function summarizeMarkdown(markdown: string): string {
  return markdown
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[#>*_~`()!-]/g, ' ')
    .replaceAll('[', ' ')
    .replaceAll(']', ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 240);
}

function MemoryFilterFields({
  filters,
  sourceOptions,
  onChange
}: {
  filters: {
    source?: string;
    kind?: string;
    pluginStatus?: string;
    keyword?: string;
    dateRange?: [string, string];
  };
  sourceOptions: Array<{ value: string; label: string }>;
  onChange: (filters: {
    source?: string;
    kind?: string;
    pluginStatus?: string;
    keyword?: string;
    dateRange?: [string, string];
  }) => void;
}) {
  return (
    <>
      <Input
        allowClear
        className="memory-filter-keyword"
        placeholder="关键词"
        value={filters.keyword}
        onChange={(event) => onChange({ ...filters, keyword: event.target.value })}
      />
      <Select
        allowClear
        placeholder="来源"
        className="memory-toolbar-select"
        value={filters.source}
        options={sourceOptions}
        onChange={(source) => onChange({ ...filters, source })}
      />
      <Select
        allowClear
        placeholder="类型"
        className="memory-toolbar-select"
        value={filters.kind}
        options={[
          { label: '记忆', value: 'memory' },
          { label: '人设', value: 'persona' },
          { label: 'Session', value: 'session' },
          { label: '轨迹', value: 'trajectory' }
        ]}
        onChange={(kind) => onChange({ ...filters, kind })}
      />
      <Select
        allowClear
        placeholder="推送状态"
        className="memory-toolbar-select"
        value={filters.pluginStatus}
        options={[
          { label: '未推送', value: 'none' },
          { label: '推送中', value: 'pending' },
          { label: '已同步', value: 'synced' },
          { label: '失败', value: 'error' }
        ]}
        onChange={(pluginStatus) => onChange({ ...filters, pluginStatus })}
      />
      <DatePicker.RangePicker
        className="memory-filter-range"
        onChange={(dates) =>
          onChange({
            ...filters,
            dateRange:
              dates?.[0] && dates[1]
                ? [dates[0].format('YYYY-MM-DD'), dates[1].format('YYYY-MM-DD')]
                : undefined
          })
        }
      />
      <Checkbox
        className="memory-filter-resident"
        checked={filters.kind === 'persona'}
        onChange={(event) =>
          onChange({ ...filters, kind: event.target.checked ? 'persona' : undefined })
        }
      >
        仅看常驻
      </Checkbox>
    </>
  );
}

function MemoryDetail({
  item,
  relatedSession,
  relatedTrajectory,
  onOpenRelated
}: {
  item?: MemoryItem;
  relatedSession?: MemoryItem;
  relatedTrajectory?: MemoryItem;
  onOpenRelated: (item: MemoryItem) => void;
}) {
  const markdown = item?.rawMarkdown?.trim() || item?.summary?.trim() || '';
  return (
    <Card className="memory-detail-card" title={item?.title ?? '记忆详情'}>
      {item ? (
        <>
          <Space wrap>
            <Tag color="blue">{item.source}</Tag>
            <Tag>{item.kind}</Tag>
            <Tag>
              {
                {
                  none: '未同步',
                  pending: '处理中／待核对',
                  synced: '已同步',
                  error: '同步失败',
                  unknown: '结果待核对'
                }[item.pluginStatus]
              }
            </Tag>
          </Space>
          {item.latestPush ? (
            <details style={{ marginTop: 12 }}>
              <summary>同步记录</summary>
              <p>目标连接：{item.latestPush.pluginId}</p>
              <p>尝试标识：{item.latestPush.id}</p>
              {item.latestPush.sessionId && <p>连接会话：{item.latestPush.sessionId}</p>}
              {item.latestPush.error && <p>{item.latestPush.error}</p>}
              {['pending', 'unknown'].includes(item.latestPush.status) && (
                <p>请在连接会话中核对本次结果。系统会保留原记录，避免重复推送。</p>
              )}
            </details>
          ) : null}
          {(relatedSession || relatedTrajectory) && (
            <Space wrap style={{ marginTop: 10 }}>
              {relatedSession && (
                <Button size="small" onClick={() => onOpenRelated(relatedSession)}>
                  查看 Session
                </Button>
              )}
              {relatedTrajectory && (
                <Button size="small" onClick={() => onOpenRelated(relatedTrajectory)}>
                  查看轨迹
                </Button>
              )}
            </Space>
          )}
          <Divider style={{ margin: '12px 0' }} />
          {markdown ? (
            <article className="memory-markdown-detail">
              <ReactMarkdown remarkPlugins={[remarkGfm]}>{markdown}</ReactMarkdown>
            </article>
          ) : (
            <Typography.Text type="secondary">
              这条记录没有正文。请重新点击「加载示例」，或导入完整的 OpenClaw 导出目录。
            </Typography.Text>
          )}
          <Divider style={{ margin: '16px 0 12px' }} />
          <Descriptions column={1} size="small">
            <Descriptions.Item label="时间">{item.occurredAt ?? '常驻'}</Descriptions.Item>
            <Descriptions.Item label="路径">{item.sourcePath || '—'}</Descriptions.Item>
            <Descriptions.Item label="Session">{item.sessionId ?? '—'}</Descriptions.Item>
            <Descriptions.Item label="附件">{item.attachmentCount ?? 0}</Descriptions.Item>
            <Descriptions.Item label="轨迹计数">{item.trajectoryCount ?? 0}</Descriptions.Item>
          </Descriptions>
          {item.rawMarkdown?.trim() && (
            <>
              <Divider style={{ margin: '12px 0' }} />
              <Typography.Text type="secondary" style={{ display: 'block', marginBottom: 8 }}>
                原文
              </Typography.Text>
              <pre className="memory-detail-raw">{item.rawMarkdown}</pre>
            </>
          )}
        </>
      ) : (
        <Typography.Text type="secondary">选择一条记忆查看 Markdown 原文。</Typography.Text>
      )}
    </Card>
  );
}

function mergeItems(current: MemoryItem[], incoming: MemoryItem[]) {
  const merged = new Map(current.map((item) => [item.id, item]));
  for (const item of incoming) {
    const previous = merged.get(item.id);
    if (!previous || (item.revision ?? 0) >= (previous.revision ?? 0)) merged.set(item.id, item);
  }
  return [...merged.values()];
}
