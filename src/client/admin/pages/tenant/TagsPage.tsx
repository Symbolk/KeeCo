import { localizedAssetField } from '@keeco/contracts';
import { interfaceLocale } from '@keeco/shared/interfaceLocale';
import { assetLocalization } from '@keeco/contracts';
import { i18n } from '@keeco/shared/i18n';
import { LocalizedTextInput } from '@keeco/components/advanced/LocalizedTextInput';
import {
  Alert,
  App,
  Button,
  ColorPicker,
  CopyableText,
  Form,
  GlobalTag,
  Grid,
  Input,
  Modal,
  Select,
  Space,
  Switch,
  Typography
} from '@keeco/components/basic';
import { type ProColumns, type ProFormInstance } from '@keeco/components/advanced/ProControls';
import { Copy, Plus, Search, Trash2 } from 'lucide-react';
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

const { Text } = Typography;

interface TagQueryForm {
  keyword?: string;
  type: GlobalTagType | 'all';
  status: GlobalTagStatus | 'all';
}

type TagFormValues = CreateGlobalTagRequest & {
  badgeEnabled?: boolean;
  statusEnabled?: boolean;
};

const DEFAULT_TAG_FILTERS: TagQueryForm = {
  keyword: '',
  type: 'all',
  status: 'all'
};

const tagTypeOptions = [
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

const defaultTagColor = '#7c3aed';
const systemPrimaryColor = 'var(--admin-color-primary, #3264d6)';

const tagThemeHex: Record<string, string> = {
  system: defaultTagColor,
  primary: defaultTagColor,
  blue: '#7c3aed',
  red: '#f5222d',
  orange: '#fa8c16',
  green: '#22c55e',
  cyan: '#13c2c2',
  purple: '#722ed1',
  geekblue: '#2f54eb',
  gray: '#8c8c8c'
};

export default function TagsPage() {
  const screens = Grid.useBreakpoint();
  const { message } = App.useApp();

  const queryFormRef = useRef<ProFormInstance<TagQueryForm> | undefined>(undefined);
  const [tableState, setTableState] = useRemoteTableState({ defaultPageSize: 10 });
  const [searchParams, setSearchParams] = useSearchParams();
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
  const [form] = Form.useForm<TagFormValues>();
  const [modalOpen, setModalOpen] = useState(false);
  const [saveError, setSaveError] = useState('');
  const submitting = useRef(false);
  const [editing, setEditing] = useState<GlobalTagView | null>(null);
  const [templateTag, setTemplateTag] = useState<GlobalTagView | null>(null);
  const watchedColorHex = Form.useWatch('colorHex', form) || '';
  const watchedColorTheme = Form.useWatch('colorTheme', form) || 'system';
  const watchedLabel = Form.useWatch('label', form) || '';
  const watchedType = Form.useWatch('type', form) || 'custom';
  const watchedBadge = Form.useWatch('badge', form) || '';
  const badgeEnabled = Form.useWatch('badgeEnabled', form) ?? false;
  const statusEnabled = Form.useWatch('statusEnabled', form) ?? true;
  const pickerColor = watchedColorHex || tagThemeHex[watchedColorTheme] || defaultTagColor;

  const tableParams = useMemo(
    () => ({
      ...tableState,
      search: filters.keyword?.trim() || undefined,
      type: filters.type === 'all' ? undefined : filters.type,
      status: filters.status === 'all' ? undefined : filters.status
    }),
    [filters.keyword, filters.status, filters.type, tableState]
  );
  const tagsQuery = useGlobalTagsTable(tableParams);
  const createTag = useCreateGlobalTag();
  const updateTag = useUpdateGlobalTag();
  const deleteTag = useDeleteGlobalTag();
  const rows = tagsQuery.error ? [] : (tagsQuery.data?.data ?? []);
  const total = tagsQuery.data?.pagination?.total ?? rows.length;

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
    setEditing(null);
    setTemplateTag(null);
    form.setFieldsValue({
      label: '',
      i18n: { defaultLocale: 'zh-CN', translations: {} },
      type: 'custom',
      status: 'active',
      colorTheme: 'system',
      colorHex: '',
      sortOrder: 100,
      badge: '',
      badgeEnabled: false,
      description: '',
      statusEnabled: true
    });
    setSaveError('');
    setModalOpen(true);
  }

  function openEdit(record: GlobalTagView) {
    setEditing(record);
    setTemplateTag(null);
    form.setFieldsValue({
      ...record,
      i18n: assetLocalization(record).i18n,
      label: assetLocalization(record).label ?? '',
      description: assetLocalization(record).description ?? '',
      colorTheme: record.colorHex ? 'custom' : record.colorTheme || 'system',
      colorHex: record.colorHex || '',
      badgeEnabled: Boolean(record.badge),
      statusEnabled: record.status === 'active'
    });
    setSaveError('');
    setModalOpen(true);
  }

  function openCreateSimilar(record: GlobalTagView) {
    setEditing(null);
    setTemplateTag(record);
    form.setFieldsValue({
      label: nextSimilarLabel(
        record.label,
        rows.map((tag) => tag.label)
      ),
      type: record.type || 'custom',
      status: record.status || 'active',
      colorTheme: record.colorHex ? 'custom' : record.colorTheme || 'system',
      colorHex: record.colorHex || '',
      sortOrder: record.sortOrder || 100,
      badge: record.badge || '',
      badgeEnabled: Boolean(record.badge),
      description: assetLocalization(record).description ?? '',
      statusEnabled: record.status !== 'disabled'
    });
    setSaveError('');
    setModalOpen(true);
  }

  async function submitTag() {
    if (submitting.current) return;
    submitting.current = true;
    setSaveError('');
    try {
      await form.validateFields();
      const values = form.getFieldsValue(true);
      const visualSource = editing ?? templateTag;
      const colorHex = String(values.colorHex ?? '').trim();
      const payload: CreateGlobalTagRequest = {
        label: values.label,
        i18n: values.i18n,
        iconKey: visualSource?.iconKey ?? '',
        avatarUrl: visualSource?.avatarUrl ?? '',
        badge: values.badgeEnabled ? values.badge?.trim() || '' : '',
        colorTheme: colorHex ? 'custom' : values.colorTheme || 'system',
        colorHex: colorHex,
        type: values.type || 'custom',
        description: values.description ?? '',
        status: values.statusEnabled === false ? 'disabled' : 'active',
        sortOrder: visualSource?.sortOrder ?? values.sortOrder ?? 100
      };
      if (editing) {
        await updateTag.mutateAsync({ id: editing.id, body: payload });
        message.success('标签已更新');
      } else {
        await createTag.mutateAsync(payload);
        message.success('标签已创建');
      }
      setModalOpen(false);
      setEditing(null);
      setTemplateTag(null);
      form.resetFields();
      void tagsQuery.refetch();
    } catch (error) {
      // Validation already marks the corresponding fields.
      if (!(error && typeof error === 'object' && 'errorFields' in error)) {
        setSaveError(error instanceof Error ? error.message : '保存失败，请重试');
      }
    } finally {
      submitting.current = false;
    }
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
        prefix: <Search size={14} aria-hidden />,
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
      render: (_dom, record) => <GlobalTag tag={record} showFallbackMark />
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
      title: '徽标',
      dataIndex: 'badge',
      key: 'badge',
      search: false,
      width: 90,
      render: (_dom, record) => record.badge || <Text type="secondary">无</Text>
    },
    {
      title: '主题',
      dataIndex: 'colorTheme',
      key: 'colorTheme',
      search: false,
      width: 120,
      render: (_dom, record) => (
        <Space>
          <span
            style={{
              display: 'inline-block',
              width: 12,
              height: 12,
              background: tagAccent(record),
              borderRadius: 4
            }}
          />
          <Text>{tagThemeLabel(record)}</Text>
        </Space>
      )
    },
    {
      title: '使用',
      dataIndex: 'usageCount',
      key: 'usageCount',
      search: false,
      width: 90,
      sorter: true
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
          { label: '禁用', value: 'disabled' }
        ],
        allowClear: false
      },
      render: (_dom, record) => (record.status === 'active' ? '启用' : '禁用')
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
      width: 210,
      fixed: 'right',
      render: (_dom, record) => (
        <TableActionGroup
          actions={[
            { key: 'edit', label: '编辑', onClick: () => openEdit(record) },
            {
              key: 'copy',
              label: '复制',
              icon: <Copy size={13} />,
              onClick: () => openCreateSimilar(record)
            },
            {
              key: 'delete',
              label: '删除',
              icon: <Trash2 size={13} />,
              danger: true,
              type: 'primary',
              loading: deleteTag.isPending,
              confirm: {
                title: '删除标签',
                okText: '确认删除',
                subject: (
                  <Space size={6}>
                    <Text strong>{record.label}</Text>
                    <CopyableText value={record.id} type="secondary" />
                  </Space>
                ),
                impact: [
                  '标签会从全局标签库移除，后续无法继续被模型、智能体或运营配置选择。',
                  record.usageCount > 0
                    ? `当前已有 ${record.usageCount.toLocaleString(interfaceLocale())} 处引用，相关业务数据会回退为默认文本标签展示。`
                    : '当前引用数为 0，不会影响现有业务对象的标签展示。'
                ],
                recoverability: '删除后不可恢复，需要重新创建标签并重新配置展示样式。',
                auditNote: '删除动作会写入租户审计记录。',
                tone: 'danger'
              },
              onClick: async () => {
                await deleteTag.mutateAsync(record.id);
                message.success('标签已删除');
                void tagsQuery.refetch();
              }
            }
          ]}
          maxVisible={3}
        />
      )
    }
  ];

  const visualSource = editing ?? templateTag;
  const previewTag: GlobalTagView = {
    id: editing?.id ?? 'preview',
    label:
      localizedAssetField(
        { label: watchedLabel, i18n: Form.useWatch('i18n', form) },
        'label',
        i18n.language
      ) || '标签文本',
    iconKey: visualSource?.iconKey ?? '',
    avatarUrl: visualSource?.avatarUrl ?? '',
    badge: badgeEnabled ? watchedBadge.trim() : '',
    colorTheme: watchedColorHex ? 'custom' : watchedColorTheme,
    colorHex: watchedColorHex,
    type: watchedType,
    description: '',
    status: statusEnabled ? 'active' : 'disabled',
    sortOrder: editing?.sortOrder ?? 100,
    usageCount: editing?.usageCount ?? 0
  };

  return (
    <ProPageContainer surface="admin" className="tenant-tags-page">
      <DataProTable<GlobalTagView, TagQueryForm>
        rowKey="id"
        className="tenant-tags-table"
        columns={columns}
        dataSource={rows}
        loading={tagsQuery.isLoading}
        listTitle="全局标签"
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
        toolBarRender={() => [
          <Button
            key="create"
            type="primary"
            aria-label="新增标签"
            icon={<Plus size={14} aria-hidden />}
            onClick={openCreate}
          >
            {screens.sm ? '新增标签' : null}
          </Button>
        ]}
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

      <Modal
        title={editing ? '编辑标签' : templateTag ? '复制标签' : '新增标签'}
        open={modalOpen}
        onCancel={() => {
          if (submitting.current) return;
          setModalOpen(false);
          setEditing(null);
          setTemplateTag(null);
          form.resetFields();
        }}
        onOk={submitTag}
        confirmLoading={createTag.isPending || updateTag.isPending}
        okText="保存"
        cancelText="取消"
        overlaySize="standard"
      >
        {saveError && <Alert type="error" showIcon title="标签保存失败" description={saveError} />}
        <Form
          form={form}
          layout="vertical"
          className="tag-editor-form"
          disabled={createTag.isPending || updateTag.isPending}
        >
          <div className="tag-editor-primary">
            <Form.Item className="tag-editor-label-field" label="标签文本" required>
              <div className="tag-editor-composer">
                <Form.Item name="colorTheme" hidden>
                  <Input />
                </Form.Item>
                <Form.Item name="colorHex" hidden>
                  <Input />
                </Form.Item>
                <ColorPicker
                  value={pickerColor}
                  showText={false}
                  onChange={(_, hex) =>
                    form.setFieldsValue({ colorTheme: 'custom', colorHex: hex })
                  }
                  presets={[
                    {
                      label: '常用',
                      colors: [
                        '#7c3aed',
                        '#f5222d',
                        '#fa8c16',
                        '#fadb14',
                        '#22c55e',
                        '#13c2c2',
                        '#2f54eb',
                        '#722ed1',
                        '#eb2f96',
                        '#8c8c8c'
                      ]
                    }
                  ]}
                />
                <Button
                  className="tag-editor-theme-reset"
                  size="small"
                  type={watchedColorHex ? 'default' : 'text'}
                  htmlType="button"
                  onClick={() => form.setFieldsValue({ colorTheme: 'system', colorHex: '' })}
                >
                  主题色
                </Button>
                <Form.Item
                  name="label"
                  noStyle
                  rules={[{ required: true, message: '请输入标签文本' }]}
                >
                  <LocalizedTextInput field="label" label="标签文本" maxLength={200} />
                </Form.Item>
                <div className="tag-editor-composer-preview">
                  <GlobalTag tag={previewTag} size="small" />
                </div>
              </div>
            </Form.Item>
          </div>

          <div className="tag-editor-config">
            <Form.Item label="类型" name="type">
              <Select options={tagTypeOptions} />
            </Form.Item>

            <div className="tag-editor-switch-row">
              <Form.Item label="右上徽标" name="badgeEnabled" valuePropName="checked">
                <Switch checkedChildren="开启" unCheckedChildren="关闭" />
              </Form.Item>
              {badgeEnabled ? (
                <Form.Item label="徽标文本" name="badge" className="tag-editor-badge-field">
                  <Input placeholder="HOT / 1M" maxLength={8} />
                </Form.Item>
              ) : null}
            </div>

            <Form.Item label="描述" name="description">
              <LocalizedTextInput field="description" label="描述" multiline />
            </Form.Item>

            <Form.Item label="启用状态" name="statusEnabled" valuePropName="checked">
              <Switch checkedChildren="启用" unCheckedChildren="停用" />
            </Form.Item>
          </div>
        </Form>
      </Modal>
    </ProPageContainer>
  );
}

function nextSimilarLabel(label: string, existingLabels: string[]) {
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

function tagAccent(tag: GlobalTagView) {
  return tag.colorHex || tagThemeHex[tag.colorTheme] || systemPrimaryColor;
}

function tagThemeLabel(tag: GlobalTagView) {
  if (tag.colorHex) return '自定义色';
  if (!tag.colorTheme || tag.colorTheme === 'system' || tag.colorTheme === 'primary') {
    return '系统主色';
  }
  return tag.colorTheme;
}
