import { assetLocalization, localizedAssetField } from '@keeco/contracts';
import { interfaceLocale } from '@keeco/shared/interfaceLocale';
import { i18n } from '@keeco/shared/i18n';
import { copyTextToClipboard } from '@keeco/components/basic/copyText';
import { tagAccent } from '@keeco/components/basic/GlobalTags';
import {
  AssetFallbackLocaleField,
  AssetTranslationField
} from '@keeco/components/advanced/LocalizedTextInput';
import {
  Alert,
  App,
  Button,
  CopyableText,
  Form,
  GlobalTag,
  Grid,
  InlineTabs,
  Input,
  Select,
  Space,
  Typography
} from '@keeco/components/basic';
import { type ProColumns, type ProFormInstance } from '@keeco/components/advanced/ProControls';
import { ChevronLeft, Plus, Search } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { DataProTable, ProPageContainer } from '@keeco/components/advanced';
import { TableActionGroup, useRemoteTableState } from '@keeco/components';
import {
  type CreateGlobalTagRequest,
  type GlobalTagStatus,
  type GlobalTagType,
  type GlobalTagView
} from '@keeco/shared/api';
import { formatFullDateTime } from '@keeco/shared/domain';
import {
  useCreateGlobalTag,
  useDeleteGlobalTag,
  useGlobalTagsTable,
  useUpdateGlobalTag
} from '@keeco/shared/hooks';
import './TagsPage.css';

const { Text } = Typography;

interface TagQueryForm {
  keyword?: string;
  type: GlobalTagType | 'all';
  status: GlobalTagStatus | 'all';
}

type TagFormValues = {
  label: string;
  i18n?: CreateGlobalTagRequest['i18n'];
  type: GlobalTagType;
  colorTheme: string;
  colorHex: string;
  badgeDisplay: 'show' | 'hide';
  badge: string;
  description: string;
  status: GlobalTagStatus;
};

const DEFAULT_TAG_FILTERS: TagQueryForm = {
  keyword: '',
  type: 'all',
  status: 'all'
};

export const tagTypeOptions = [
  { label: '通用', value: 'general' },
  { label: '官方', value: 'official' },
  { label: '热门', value: 'hot' },
  { label: '模型特性', value: 'feature' },
  { label: '模型', value: 'model' },
  { label: '智能体', value: 'agent' },
  { label: '上下文', value: 'context' },
  { label: '计费', value: 'billing' },
  { label: '来源', value: 'source' },
  { label: '自定义', value: 'custom' }
];

const colorThemeOptions = [
  { label: '系统主色', value: 'system' },
  { label: '蓝紫色', value: 'blue' },
  { label: '红色', value: 'red' },
  { label: '橙色', value: 'orange' },
  { label: '绿色', value: 'green' },
  { label: '青色', value: 'cyan' },
  { label: '紫色', value: 'purple' },
  { label: '深蓝', value: 'geekblue' },
  { label: '灰色', value: 'gray' },
  { label: '自定义色', value: 'custom' }
];

export function tagThemeLabel(tag: Pick<GlobalTagView, 'colorHex' | 'colorTheme'>) {
  if (tag.colorHex) return '自定义色';
  if (!tag.colorTheme || tag.colorTheme === 'system' || tag.colorTheme === 'primary') {
    return '系统主色';
  }
  return colorThemeOptions.find((o) => o.value === tag.colorTheme)?.label ?? tag.colorTheme;
}

function tagUsage(count: number, partial: boolean) {
  if (partial && count === 0) return '未知';
  return `${partial ? '至少 ' : ''}${count.toLocaleString(interfaceLocale())} 处`;
}

export function nextSimilarLabel(label: string, existingLabels: string[]) {
  const base = `${label.trim() || '标签'} 副本`;
  const existing = new Set(existingLabels.map((item) => item.trim().toLowerCase()).filter(Boolean));
  if (!existing.has(base.toLowerCase())) {
    return base;
  }
  for (let index = 2; index < 1000; index += 1) {
    const candidate = `${base} ${index}`;
    if (!existing.has(candidate.toLowerCase())) {
      return candidate;
    }
  }
  return `${base} ${Date.now()}`;
}

export default function TagsPage() {
  const screens = Grid.useBreakpoint();
  const { message } = App.useApp();

  const queryFormRef = useRef<ProFormInstance<TagQueryForm> | undefined>(undefined);
  const [tableState, setTableState] = useRemoteTableState({ defaultPageSize: 10 });
  const [searchParams, setSearchParams] = useSearchParams();

  // 通过 editId 参数判断是否进入编辑视图：'new' = 新建，UUID = 编辑
  const editId = searchParams.get('editId') ?? '';

  const filters: TagQueryForm = {
    keyword: tableState.search ?? '',
    type: tagTypeOptions.some((option) => option.value === searchParams.get('type'))
      ? (searchParams.get('type') as GlobalTagType)
      : 'all',
    status:
      searchParams.get('status') === 'active' || searchParams.get('status') === 'disabled'
        ? (searchParams.get('status') as GlobalTagStatus)
        : 'all'
  };
  useEffect(() => {
    queryFormRef.current?.setFieldsValue(filters);
  }, [filters.keyword, filters.type, filters.status]);

  const tableParams = useMemo(
    () => ({
      ...tableState,
      includePermissions: true,
      search: filters.keyword?.trim() || undefined,
      type: filters.type === 'all' ? undefined : filters.type,
      status: filters.status === 'all' ? undefined : filters.status
    }),
    [filters.keyword, filters.status, filters.type, tableState]
  );
  const tagsQuery = useGlobalTagsTable(tableParams);
  const canManage = tagsQuery.data?.canManage === true;
  const denied = [401, 403].includes(tagsQuery.error?.status ?? 0);
  const createTag = useCreateGlobalTag();
  const updateTag = useUpdateGlobalTag();
  const deleteTag = useDeleteGlobalTag();
  const rows = tagsQuery.error ? [] : (tagsQuery.data?.data ?? []);
  const total = tagsQuery.data?.pagination?.total ?? rows.length;

  const sourceId = editId === 'new' ? searchParams.get('copyFrom') : editId;
  const detail = useGlobalTagsTable(
    { id: sourceId || '', pageSize: 1 },
    {
      enabled: Boolean(sourceId && !denied && (canManage || editId !== 'new')),
      placeholderData: undefined
    }
  );
  const source = detail.data?.data.find((row) => row.id === sourceId);
  const usagePartial = Boolean(tagsQuery.data?.usageUnavailable?.length);

  const handleTagQuery = (values: TagQueryForm) => {
    const next = new URLSearchParams(searchParams);
    for (const [key, value] of Object.entries({
      q: values.keyword?.trim(),
      type: values.type,
      status: values.status
    })) {
      if (value && value !== 'all') next.set(key, value);
      else next.delete(key);
    }
    next.delete('page');
    setSearchParams(next, { replace: true });
  };

  const resetTagQuery = () => {
    queryFormRef.current?.setFieldsValue(DEFAULT_TAG_FILTERS);
    const next = new URLSearchParams(searchParams);
    for (const key of ['q', 'type', 'status', 'page', 'sort', 'order']) next.delete(key);
    setSearchParams(next, { replace: true });
  };

  function openCreate() {
    const next = new URLSearchParams(searchParams);
    next.delete('copyFrom');
    next.set('editId', 'new');
    setSearchParams(next, { replace: true });
  }

  function openEdit(record: GlobalTagView) {
    const next = new URLSearchParams(searchParams);
    next.set('editId', record.id);
    setSearchParams(next, { replace: true });
  }

  function openCreateSimilar(record: GlobalTagView) {
    const next = new URLSearchParams(searchParams);
    next.set('editId', 'new');
    next.set('copyFrom', record.id);
    setSearchParams(next, { replace: true });
  }

  function closeEdit() {
    const next = new URLSearchParams(searchParams);
    next.delete('editId');
    next.delete('copyFrom');
    setSearchParams(next, { replace: true });
    void tagsQuery.refetch();
  }

  const columns: ProColumns<GlobalTagView>[] = [
    {
      title: '搜索',
      dataIndex: 'keyword',
      key: 'keyword',
      hideInTable: true,
      order: 3,
      fieldProps: {
        allowClear: true,
        prefix: <Search size="1em" aria-hidden />,
        placeholder: '标签名称、徽标或描述'
      }
    },
    {
      title: '标签',
      dataIndex: 'label',
      key: 'label',
      search: false,
      width: 220,
      sorter: true,
      render: (_dom, record) => (
        <Button type="link" size="small" aria-label={record.label} onClick={() => openEdit(record)}>
          <GlobalTag tag={record} showFallbackMark />
        </Button>
      )
    },
    {
      title: 'ID',
      dataIndex: 'id',
      key: 'id',
      search: false,
      width: 180,
      ellipsis: true,
      render: (_dom, record) => <CopyableText value={record.id} ellipsis />
    },
    {
      title: '类型',
      dataIndex: 'type',
      key: 'type',
      valueType: 'select',
      order: 2,
      width: 110,
      fieldProps: {
        options: [{ label: '全部类型', value: 'all' }, ...tagTypeOptions],
        allowClear: false,
        popupMatchSelectWidth: false
      },
      render: (_dom, record) =>
        tagTypeOptions.find((item) => item.value === record.type)?.label ?? record.type
    },
    {
      title: '主题',
      dataIndex: 'colorTheme',
      key: 'colorTheme',
      search: false,
      width: 120,
      render: (_dom, record) => (
        <Space>
          <span className="tag-theme-swatch" style={{ backgroundColor: tagAccent(record) }} />
          <Text>{tagThemeLabel(record)}</Text>
        </Space>
      )
    },
    {
      title: '使用情况',
      dataIndex: 'usageCount',
      key: 'usageCount',
      search: false,
      width: 100,
      sorter: true,
      render: (_dom, record) => <Text>{tagUsage(record.usageCount, usagePartial)}</Text>
    },
    {
      title: '状态',
      dataIndex: 'status',
      key: 'status',
      valueType: 'select',
      order: 1,
      width: 90,
      fieldProps: {
        options: [
          { label: '全部状态', value: 'all' },
          { label: '启用', value: 'active' },
          { label: '停用', value: 'disabled' }
        ],
        allowClear: false
      },
      render: (_dom, record) => (record.status === 'active' ? '启用' : '停用')
    },
    {
      title: '更新时间',
      dataIndex: 'updatedAt',
      key: 'updatedAt',
      search: false,
      width: 160,
      render: (_dom, record) => (
        <Text type="secondary">{formatFullDateTime(record.updatedAt ?? '')}</Text>
      )
    },
    {
      title: '操作',
      key: 'actions',
      valueType: 'option',
      search: false,
      width: 180,
      fixed: 'right',
      render: (_dom, record) => (
        <TableActionGroup
          actions={[
            {
              key: 'copy',
              label: '复制为新标签',
              onClick: () => openCreateSimilar(record)
            },
            {
              key: 'delete',
              label: '删除',
              danger: true,
              loading: deleteTag.isPending,
              confirm: {
                title: '删除标签',
                okText: '确认删除',
                subject: (
                  <Space size="small">
                    <Text strong>{record.label}</Text>
                    <CopyableText value={record.id} type="secondary" />
                  </Space>
                ),
                impact: [
                  '删除后，已有引用将无法解析此标签的名称和样式。模型或智能体本身会保留。',
                  usagePartial
                    ? '部分引用统计不可用。'
                    : record.usageCount > 0
                      ? `当前已有 ${record.usageCount.toLocaleString(interfaceLocale())} 处引用。`
                      : '当前引用数为0，不会影响现有业务对象的标签展示。'
                ],
                recoverability: '删除后不可恢复，需要重新创建标签并重新配置展示样式。',
                auditNote: '删除动作会写入租户审计记录。',
                tone: 'danger'
              },
              onClick: async () => {
                try {
                  await deleteTag.mutateAsync(record.id);
                  message.success('标签已删除');
                } catch (failure) {
                  message.error(failure instanceof Error ? failure.message : '删除失败，请重试');
                }
                void tagsQuery.refetch();
              }
            }
          ]}
          maxVisible={1}
        />
      )
    }
  ];

  // 判断是否进入编辑视图
  const isEditView = Boolean(editId);

  if (isEditView) {
    // 确定编辑数据来源
    if (denied || (!tagsQuery.data && (tagsQuery.isLoading || tagsQuery.error))) {
      return (
        <ProPageContainer surface="admin">
          <Alert
            type={tagsQuery.error ? 'error' : 'info'}
            title={
              denied ? '无权访问标签目录' : tagsQuery.error ? '读取标签权限失败' : '正在读取标签'
            }
            action={
              <Space>
                <Button onClick={closeEdit}>返回标签列表</Button>
                {tagsQuery.error && <Button onClick={() => void tagsQuery.refetch()}>重试</Button>}
              </Space>
            }
          />
        </ProPageContainer>
      );
    }
    if (
      (!canManage && editId === 'new') ||
      (sourceId && !source) ||
      [401, 403].includes(detail.error?.status ?? 0)
    ) {
      return (
        <ProPageContainer surface="admin">
          <Alert
            type={detail.isLoading ? 'info' : 'warning'}
            showIcon
            title={
              !canManage && editId === 'new'
                ? '需要平台目录管理权限'
                : detail.isLoading
                  ? '正在读取标签'
                  : detail.error
                    ? '读取标签失败'
                    : '标签不存在'
            }
            action={
              <Space>
                <Button onClick={closeEdit}>返回标签列表</Button>
                {sourceId && !detail.isLoading && (canManage || editId !== 'new') && (
                  <Button onClick={() => void detail.refetch()}>重试</Button>
                )}
              </Space>
            }
          />
        </ProPageContainer>
      );
    }
    const sourceTag = editId !== 'new' ? source : null;
    return (
      <ProPageContainer surface="admin" className="tenant-tags-page">
        {(tagsQuery.error || detail.error) && (
          <Alert
            type="warning"
            showIcon
            title="重新读取标签失败"
            action={
              <Button
                onClick={() => {
                  void tagsQuery.refetch();
                  if (sourceId) void detail.refetch();
                }}
              >
                重试
              </Button>
            }
          />
        )}
        <TagEditView
          readOnly={!canManage}
          key={`${editId}:${sourceId}`}
          usagePartial={Boolean(detail.data?.usageUnavailable?.length)}
          editId={editId}
          editingTag={sourceTag ?? null}
          templateTag={editId === 'new' ? (source ?? null) : null}
          existingLabels={rows.map((r) => r.label)}
          onSave={async (payload) => {
            if (editId !== 'new') {
              if (!sourceTag || sourceTag.id !== editId) return;
              await updateTag.mutateAsync({ id: sourceTag.id, body: payload });
              message.success('标签已更新');
            } else {
              await createTag.mutateAsync(payload);
              message.success('标签已创建');
            }
            closeEdit();
          }}
          onCancel={closeEdit}
          savePending={createTag.isPending || updateTag.isPending}
        />
      </ProPageContainer>
    );
  }

  return (
    <ProPageContainer surface="admin" className="tenant-tags-page">
      {usagePartial && (
        <Alert type="warning" showIcon title="部分引用来源暂不可用，仅显示已知引用。" />
      )}
      <Text type="secondary" className="tenant-tags-desc">
        修改会影响各处引用，不受当前企业筛选限制。
      </Text>
      <DataProTable<GlobalTagView, TagQueryForm>
        rowKey="id"
        className="tenant-tags-table"
        columns={canManage ? columns : columns.filter((column) => column.key !== 'actions')}
        dataSource={rows}
        loading={tagsQuery.isLoading}
        listTitle="平台共享标签"
        total={total}
        totalUnit="个"
        columnsStateKey="tenant-global-tags-protable-v1"
        loadError={
          tagsQuery.error
            ? {
                message: '标签列表加载失败',
                onRetry: () => {
                  void tagsQuery.refetch();
                }
              }
            : null
        }
        formRef={queryFormRef}
        form={{ initialValues: filters }}
        onSubmit={handleTagQuery}
        onReset={resetTagQuery}
        options={{
          reload: () => {
            void tagsQuery.refetch();
          }
        }}
        toolBarRender={() =>
          canManage
            ? [
                <Button
                  key="create"
                  color="primary"
                  variant="solid"
                  aria-label="新增标签"
                  icon={<Plus size="1em" aria-hidden />}
                  onClick={openCreate}
                >
                  {screens.sm ? '新增标签' : null}
                </Button>
              ]
            : []
        }
        pagination={{
          current: tagsQuery.data?.pagination?.current ?? tableState.page,
          pageSize: tagsQuery.data?.pagination?.pageSize ?? tableState.pageSize,
          total
        }}
        onChange={(pagination, _filters, sorter) => {
          const activeSorter = Array.isArray(sorter) ? sorter.find((item) => item.order) : sorter;
          const field = activeSorter?.field;
          const sort =
            typeof activeSorter?.columnKey === 'string'
              ? activeSorter.columnKey
              : typeof field === 'string'
                ? field
                : undefined;
          const order =
            activeSorter?.order === 'ascend'
              ? 'asc'
              : activeSorter?.order === 'descend'
                ? 'desc'
                : undefined;
          setTableState({
            page: pagination.current ?? tableState.page,
            pageSize: pagination.pageSize ?? tableState.pageSize,
            sort,
            order
          });
        }}
        locale={{
          emptyText: '暂无标签，请新增标签或调整筛选条件'
        }}
      />
    </ProPageContainer>
  );
}

/** 全页面编辑/新建标签视图（嵌入在 TagsPage 路由内，通过 editId searchParam 切换） */
function TagEditView({
  readOnly,
  editId,
  editingTag,
  templateTag,
  usagePartial,
  existingLabels,
  onSave,
  onCancel,
  savePending
}: {
  readOnly: boolean;
  editId: string;
  editingTag: GlobalTagView | null;
  templateTag: GlobalTagView | null;
  usagePartial: boolean;
  existingLabels: string[];
  onSave: (payload: CreateGlobalTagRequest) => Promise<void>;
  onCancel: () => void;
  savePending: boolean;
}) {
  const isNew = editId === 'new';
  const [form] = Form.useForm<TagFormValues>();
  const [copyMessage, setCopyMessage] = useState('');
  const [saveError, setSaveError] = useState('');
  const [resultUnknown, setResultUnknown] = useState(false);
  const [isDirty, setIsDirty] = useState(false);
  const [activeTab, setActiveTab] = useState('basic');
  const submitting = useRef(false);

  // 表单监听（全在组件顶层调用，遵循 React hooks 规则）
  const watchedColorTheme = Form.useWatch('colorTheme', form) || 'system';
  const watchedColorHex = Form.useWatch('colorHex', form) || '';
  const watchedLabel = Form.useWatch('label', form) || '';
  const watchedType = Form.useWatch('type', form) || 'custom';
  const watchedBadge = Form.useWatch('badge', form) || '';
  const badgeDisplay = Form.useWatch('badgeDisplay', form) ?? 'hide';
  const watchedI18n = Form.useWatch('i18n', { form, preserve: true });
  const watchedStatus = Form.useWatch('status', form) ?? 'active';

  // 初始化表单值
  useEffect(() => {
    if (isNew && templateTag) {
      // 新建（复制模板）
      form.setFieldsValue({
        label: nextSimilarLabel(
          assetLocalization(templateTag).label || templateTag.label,
          existingLabels
        ),
        i18n: assetLocalization(templateTag).i18n,
        type: templateTag.type || 'custom',
        colorTheme: templateTag.colorHex ? 'custom' : templateTag.colorTheme || 'system',
        colorHex: templateTag.colorHex || '',
        badgeDisplay: templateTag.badge ? 'show' : 'hide',
        badge: templateTag.badge || '',
        description: assetLocalization(templateTag).description ?? '',
        status: templateTag.status || 'active'
      });
    } else if (isNew) {
      // 新建（空表单）
      form.setFieldsValue({
        label: '',
        i18n: { defaultLocale: 'zh-CN', translations: {} },
        type: 'custom',
        colorTheme: 'system',
        colorHex: '',
        badgeDisplay: 'hide',
        badge: '',
        description: '',
        status: 'active'
      });
    } else if (editingTag) {
      // 编辑已有标签
      form.setFieldsValue({
        i18n: assetLocalization(editingTag).i18n,
        label: assetLocalization(editingTag).label ?? '',
        description: assetLocalization(editingTag).description ?? '',
        type: editingTag.type,
        colorTheme: editingTag.colorHex ? 'custom' : editingTag.colorTheme || 'system',
        colorHex: editingTag.colorHex || '',
        badgeDisplay: editingTag.badge ? 'show' : 'hide',
        badge: editingTag.badge || '',
        status: editingTag.status || 'active'
      });
    }
    setIsDirty(false);
    setSaveError('');
    setActiveTab('basic');
  }, [editingTag?.id, isNew, templateTag?.id]);

  async function submitTag() {
    if (readOnly || submitting.current || resultUnknown) return;
    submitting.current = true;
    setSaveError('');
    try {
      await form.validateFields();
      const values = form.getFieldsValue(true);
      const visualSource = editingTag ?? templateTag;
      const colorHex = String(values.colorHex ?? '').trim();
      const payload: CreateGlobalTagRequest = {
        label: values.label,
        i18n: values.i18n,
        iconKey: visualSource?.iconKey ?? '',
        avatarUrl: visualSource?.avatarUrl ?? '',
        badge: values.badgeDisplay === 'show' ? values.badge?.trim() || '' : '',
        colorTheme: colorHex ? 'custom' : values.colorTheme || 'system',
        colorHex,
        type: values.type || 'custom',
        description: values.description ?? '',
        status: values.status ?? 'active',
        sortOrder: visualSource?.sortOrder ?? 100
      };
      await onSave(payload);
    } catch (error) {
      if (error && typeof error === 'object' && 'errorFields' in error) setActiveTab('basic');
      else {
        if (error instanceof Error && 'status' in error && error.status === 0) {
          setResultUnknown(true);
          setSaveError('连接中断，请先核对目录中的记录，再决定是否重新提交。');
        } else setSaveError(error instanceof Error ? error.message : '保存失败，请重试');
      }
    } finally {
      submitting.current = false;
    }
  }

  // 实时预览用的标签对象（使用顶层 hook变量，不在此处再调用 hook）
  const previewTag: GlobalTagView = {
    id: editingTag?.id ?? 'preview',
    label:
      localizedAssetField({ label: watchedLabel, i18n: watchedI18n }, 'label', i18n.language) ||
      '标签文本',
    iconKey: (editingTag ?? templateTag)?.iconKey ?? '',
    avatarUrl: (editingTag ?? templateTag)?.avatarUrl ?? '',
    badge: badgeDisplay === 'show' ? watchedBadge.trim() : '',
    colorTheme: watchedColorHex ? 'custom' : watchedColorTheme,
    colorHex: watchedColorHex,
    type: watchedType,
    description: '',
    status: watchedStatus,
    sortOrder: editingTag?.sortOrder ?? 100,
    usageCount: editingTag?.usageCount ?? 0
  };

  const pageTitle = isNew
    ? templateTag
      ? `复制标签：${templateTag.label}`
      : '新增标签'
    : (editingTag?.label ?? '编辑标签');

  return (
    <div className="tag-edit-page">
      {/* 顶部面包屑导航 */}
      <div className="tag-edit-breadcrumb">
        <Button
          type="link"
          size="small"
          inline
          icon={<ChevronLeft size="1em" />}
          disabled={savePending}
          onClick={onCancel}
        >
          返回标签列表
        </Button>
        <span className="tag-edit-breadcrumb-sep">/</span>
        <span className="tag-edit-breadcrumb-title">{pageTitle}</span>
        <span className="tag-edit-platform-badge">平台共享</span>
      </div>

      {/* 范围说明 */}
      <Text type="secondary" className="tag-edit-scope-hint">
        {isNew && templateTag
          ? `来源：${templateTag.label}。保存后创建新标签，不复制原标签的引用关系。`
          : readOnly
            ? '当前管理权限仅允许查看标签。'
            : isNew
              ? '创建后可供有权限的业务配置选择。'
              : '修改将应用到当前标签的各处引用。'}
      </Text>

      {saveError && (
        <Alert
          type="error"
          showIcon
          title={resultUnknown ? '保存结果待核对' : '标签保存失败'}
          description={saveError}
          action={resultUnknown && <Button onClick={onCancel}>返回目录核对</Button>}
        />
      )}

      <div className="tag-edit-layout">
        {/* 主编辑区 */}
        <div className="tag-edit-main">
          <InlineTabs
            activeKey={activeTab}
            onChange={setActiveTab}
            items={[
              { key: 'basic', label: '基本信息' },
              { key: 'i18n', label: '多语言' }
            ]}
          />
          <Form
            form={form}
            layout="vertical"
            className="tag-edit-form"
            disabled={readOnly || savePending}
            onValuesChange={() => setIsDirty(true)}
          >
            <div hidden={activeTab !== 'basic'}>
              <Form.Item
                label="标签文本"
                name="label"
                rules={[{ required: true, message: '请输入标签文本' }]}
              >
                <Input aria-label="标签文本" maxLength={200} />
              </Form.Item>

              <Form.Item label="类型" name="type">
                <Select options={tagTypeOptions} />
              </Form.Item>

              <Form.Item label="颜色" name="colorTheme">
                <Select
                  options={colorThemeOptions}
                  onChange={(value) => {
                    if (value !== 'custom') {
                      form.setFieldsValue({ colorHex: '' });
                    }
                  }}
                />
              </Form.Item>
              {watchedColorTheme === 'custom' && (
                <Form.Item
                  label="自定义颜色值"
                  name="colorHex"
                  rules={[
                    {
                      required: true,
                      pattern: /^#[0-9a-f]{6}$/i,
                      message: '请输入 #RRGGBB 格式的颜色值'
                    }
                  ]}
                >
                  <Input placeholder="#RRGGBB" maxLength={7} />
                </Form.Item>
              )}

              <Form.Item label="右上徽标" name="badgeDisplay">
                <Select
                  options={[
                    { label: '不显示', value: 'hide' },
                    { label: '显示', value: 'show' }
                  ]}
                />
              </Form.Item>
              {badgeDisplay === 'show' && (
                <Form.Item
                  label={
                    <span>
                      徽标文本
                      <Text type="secondary">·最多 8 个字符</Text>
                    </span>
                  }
                  name="badge"
                >
                  <Input placeholder="HOT / 1M" maxLength={8} />
                </Form.Item>
              )}

              <Form.Item label="描述" name="description">
                <Input.TextArea rows={2} />
              </Form.Item>

              <Form.Item label="状态" name="status">
                <Select
                  options={[
                    { label: '启用', value: 'active' },
                    { label: '停用', value: 'disabled' }
                  ]}
                />
              </Form.Item>

              {/* 使用情况（编辑时显示） */}
              {editingTag && (
                <div className="tag-edit-usage">
                  <Text type="secondary">
                    {tagUsage(editingTag.usageCount, usagePartial)}引用
                    {' · '}
                    {usagePartial ? '统计不完整' : '统计完整'}
                  </Text>
                </div>
              )}
            </div>
            {activeTab === 'i18n' && (
              <>
                <AssetFallbackLocaleField />
                {(['zh-CN', 'en'] as const).map((locale) => (
                  <div key={locale}>
                    <AssetTranslationField
                      locale={locale}
                      field="label"
                      label={`标签文本 · ${locale}`}
                    >
                      <Input maxLength={200} />
                    </AssetTranslationField>
                    <AssetTranslationField
                      locale={locale}
                      field="description"
                      label={`描述 · ${locale}`}
                    >
                      <Input.TextArea maxLength={8000} />
                    </AssetTranslationField>
                  </div>
                ))}
              </>
            )}
          </Form>
        </div>

        {/* 右侧预览侧栏 */}
        <aside className="tag-edit-sidebar">
          <div className="tag-edit-preview-card">
            <Text strong>预览</Text>
            <div>
              <GlobalTag tag={previewTag} />
            </div>
            <Text type="secondary">{i18n.language === 'zh-CN' ? '简体中文' : i18n.language}</Text>
            {editingTag && (
              <>
                <Text type="secondary">标签 ID</Text>
                {/* 完整 UUID 展示，不截断（包括窄屏 390px 内） */}
                <div className="tag-edit-uuid" aria-label="标签 ID">
                  {editingTag.id}
                </div>
                <Button
                  type="link"
                  size="small"
                  onClick={async () => {
                    const copied = await copyTextToClipboard(editingTag.id);
                    setCopyMessage(copied ? 'ID 已复制' : '请选中标签 ID 并复制');
                  }}
                >
                  复制 ID
                </Button>
                <span role="status">{copyMessage}</span>
              </>
            )}
          </div>
        </aside>
      </div>

      {/* 底部操作栏 */}
      {!readOnly && (
        <div className="tag-edit-footer">
          <Text type="secondary" className="tag-edit-footer-status">
            {isDirty ? '有未保存修改' : '没有未保存的修改'}
          </Text>
          <div className="tag-edit-footer-actions">
            <Button htmlType="button" onClick={onCancel} disabled={savePending}>
              取消
            </Button>
            <Button
              type="primary"
              htmlType="button"
              disabled={resultUnknown || (!isNew && !isDirty)}
              loading={savePending}
              onClick={() => void submitTag()}
            >
              {isNew ? '创建标签' : '保存修改'}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
