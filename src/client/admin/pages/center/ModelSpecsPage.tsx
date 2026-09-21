import {
  App,
  Button,
  Col,
  Form,
  Grid,
  Input,
  InputNumber,
  Modal,
  Row,
  Select,
  Space,
  Tag,
  Tooltip,
  Typography
} from 'antd';
import type { ProColumns, ProFormInstance } from '@ant-design/pro-components';
import { ExternalLink, Plus, Search, Trash2 } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import {
  type ModelSource,
  type ModelSpecView,
  type UpsertModelSpecRequest
} from '@tlaic/shared/api';
import {
  useCreatePlatformModelSpec,
  useDeletePlatformModelSpec,
  usePlatformModelSpecs,
  useUpdatePlatformModelSpec
} from '@tlaic/shared/hooks';
import { CopyableText, TableActionGroup, useResponsiveModalWidth } from '@tlaic/shared/ui';
import { ProPageContainer } from '@tlaic/shared/ui';
import { DataProTable } from '@tlaic/shared/ui';

import { ModelNativeCapabilitiesFields } from '../../components/ModelNativeCapabilitiesFields';

const { Paragraph, Text } = Typography;

interface ModelSpecFilters {
  keyword: string;
  status: ModelSpecView['status'] | 'all';
  modelSource: ModelSource | 'all';
}

const initialFilters: ModelSpecFilters = {
  keyword: '',
  status: 'all',
  modelSource: 'all'
};

const statusOptions = [
  { label: '稳定', value: 'stable' },
  { label: '预览', value: 'preview' },
  { label: '已弃用', value: 'deprecated' }
];

const modelSourceOptions = [
  { label: '开源', value: 'open' },
  { label: '闭源', value: 'closed' },
  { label: '未知', value: 'unknown' }
];

export function buildModelSpecPayload(
  values: UpsertModelSpecRequest | ModelSpecView
): UpsertModelSpecRequest {
  return {
    id: values.id.trim(),
    vendor: values.vendor.trim(),
    publisher: values.publisher.trim(),
    officialName: values.officialName.trim(),
    baseModelName: values.baseModelName.trim(),
    modelTypes: cleanValues(values.modelTypes),
    modelFeatures: cleanValues(values.modelFeatures),
    protocolCapabilities: values.protocolCapabilities ?? {},
    modalities: cleanValues(values.modalities),
    contextWindow: values.contextWindow,
    maxOutputTokens: values.maxOutputTokens,
    modelSource: values.modelSource,
    description: values.description.trim(),
    openDocUrl: values.openDocUrl.trim(),
    releaseDate: values.releaseDate?.trim() || null,
    status: values.status
  };
}

export function filterModelSpecs(
  items: ModelSpecView[],
  filters: ModelSpecFilters
): ModelSpecView[] {
  const keyword = filters.keyword.trim().toLocaleLowerCase();
  return items.filter((item) => {
    if (filters.status !== 'all' && item.status !== filters.status) return false;
    if (filters.modelSource !== 'all' && item.modelSource !== filters.modelSource) return false;
    if (!keyword) return true;
    const searchable = [
      item.id,
      item.vendor,
      item.publisher,
      item.officialName,
      item.baseModelName,
      item.description,
      item.openDocUrl,
      ...item.modelTypes,
      ...item.modelFeatures,
      ...item.modalities
    ]
      .join(' ')
      .toLocaleLowerCase();
    return searchable.includes(keyword);
  });
}

export function formatOfficialTokenLimit(value: number): string {
  return value > 0 ? value.toLocaleString('zh-CN') : '未公布';
}

export default function ModelSpecsPage() {
  const screens = Grid.useBreakpoint();
  const editorModalWidth = useResponsiveModalWidth('64vw');
  const { message } = App.useApp();
  const queryFormRef = useRef<ProFormInstance<ModelSpecFilters> | undefined>(undefined);
  const [editorForm] = Form.useForm<UpsertModelSpecRequest>();
  const [filters, setFilters] = useState<ModelSpecFilters>(initialFilters);
  const [editing, setEditing] = useState<ModelSpecView | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const query = usePlatformModelSpecs();
  const createModelSpec = useCreatePlatformModelSpec();
  const updateModelSpec = useUpdatePlatformModelSpec();
  const deleteModelSpec = useDeletePlatformModelSpec();
  const rows = useMemo(() => filterModelSpecs(query.data ?? [], filters), [filters, query.data]);

  function handleQuery(values: ModelSpecFilters) {
    setFilters({
      keyword: values.keyword?.trim() ?? '',
      status: values.status ?? 'all',
      modelSource: values.modelSource ?? 'all'
    });
  }

  function resetQuery() {
    queryFormRef.current?.setFieldsValue(initialFilters);
    setFilters(initialFilters);
  }

  function openCreate() {
    setEditing(null);
    editorForm.setFieldsValue(emptyModelSpec());
    setModalOpen(true);
  }

  function openEdit(item: ModelSpecView) {
    setEditing(item);
    editorForm.setFieldsValue(buildModelSpecPayload(item));
    setModalOpen(true);
  }

  function closeEditor() {
    setModalOpen(false);
    setEditing(null);
    editorForm.resetFields();
  }

  async function submitModelSpec() {
    const values = await editorForm.validateFields();
    const protocolCapabilities = { ...editing?.protocolCapabilities };
    for (const [protocol, capability] of Object.entries(values.protocolCapabilities ?? {})) {
      const key = protocol as keyof typeof protocolCapabilities;
      protocolCapabilities[key] = { ...protocolCapabilities[key], ...capability };
    }
    const payload = buildModelSpecPayload({ ...values, protocolCapabilities });
    if (editing) {
      await updateModelSpec.mutateAsync({ id: editing.id, body: payload });
      message.success('标准模型资产已更新');
    } else {
      await createModelSpec.mutateAsync(payload);
      message.success('标准模型资产已创建');
    }
    closeEditor();
    void query.refetch();
  }

  const columns: ProColumns<ModelSpecView>[] = [
    {
      title: '搜索',
      dataIndex: 'keyword',
      key: 'keyword',
      hideInTable: true,
      order: 3,
      fieldProps: {
        allowClear: true,
        prefix: <Search size={14} aria-hidden />,
        placeholder: '模型名称、ID、厂商、能力或描述'
      }
    },
    {
      title: '标准模型',
      dataIndex: 'baseModelName',
      key: 'model',
      search: false,
      sorter: (left, right) => left.baseModelName.localeCompare(right.baseModelName),
      render: (_dom, item) => (
        <Space orientation="vertical" size={2} style={{ minWidth: 0 }}>
          <Text strong>{item.baseModelName}</Text>
          <CopyableText value={item.id} type="secondary" ellipsis />
          <Paragraph
            type="secondary"
            ellipsis={{ rows: 2, tooltip: item.description || '暂无描述' }}
            style={{ margin: 0 }}
          >
            {item.description || '暂无描述'}
          </Paragraph>
        </Space>
      )
    },
    {
      title: '厂商 / 发布方',
      key: 'vendor',
      search: false,
      render: (_dom, item) => (
        <Space orientation="vertical" size={2}>
          <Text>{item.vendor}</Text>
          <Text type="secondary">{item.publisher || '未填写'}</Text>
          <Tag variant="filled">{item.builtin ? '平台内置' : '平台扩展'}</Tag>
        </Space>
      )
    },
    {
      title: '发布日期',
      dataIndex: 'releaseDate',
      key: 'releaseDate',
      search: false,
      defaultSortOrder: 'descend',
      sorter: (left, right) => (left.releaseDate ?? '').localeCompare(right.releaseDate ?? ''),
      render: (_dom, item) => item.releaseDate || <Text type="secondary">未公布</Text>
    },
    {
      title: '能力与模态',
      key: 'modelFeatures',
      search: false,
      render: (_dom, item) => (
        <Space orientation="vertical" size={4}>
          <Space size={[4, 4]} wrap>
            {item.modalities.map((value) => (
              <Tag color="blue" key={value}>
                {value}
              </Tag>
            ))}
          </Space>
          <Space size={[4, 4]} wrap>
            {item.modelFeatures.slice(0, 4).map((value) => (
              <Tag key={value}>{value}</Tag>
            ))}
            {item.modelFeatures.length > 4 ? (
              <Tooltip title={item.modelFeatures.slice(4).join('、')}>
                <Tag>+{item.modelFeatures.length - 4}</Tag>
              </Tooltip>
            ) : null}
          </Space>
        </Space>
      )
    },
    {
      title: '限制',
      key: 'limits',
      search: false,
      render: (_dom, item) => (
        <Space orientation="vertical" size={2}>
          <Text>上下文 {formatOfficialTokenLimit(item.contextWindow)}</Text>
          <Text type="secondary">最大输出 {formatOfficialTokenLimit(item.maxOutputTokens)}</Text>
        </Space>
      )
    },
    {
      title: '生命周期',
      dataIndex: 'status',
      key: 'status',
      valueType: 'select',
      order: 2,
      fieldProps: {
        options: [{ label: '全部状态', value: 'all' }, ...statusOptions],
        allowClear: false,
        popupMatchSelectWidth: false
      },
      render: (_dom, item) => (
        <Space orientation="vertical" size={4}>
          <Tag color={statusColor(item.status)}>{statusLabel(item.status)}</Tag>
          <Text type="secondary">{modelSourceLabel(item.modelSource)}</Text>
        </Space>
      )
    },
    {
      title: '模型来源',
      dataIndex: 'modelSource',
      key: 'modelSource',
      valueType: 'select',
      hideInTable: true,
      order: 1,
      fieldProps: {
        options: [{ label: '全部来源', value: 'all' }, ...modelSourceOptions],
        allowClear: false,
        popupMatchSelectWidth: false
      }
    },
    {
      title: '开放文档',
      dataIndex: 'openDocUrl',
      key: 'openDocUrl',
      search: false,
      render: (_dom, item) =>
        item.openDocUrl ? (
          <a href={item.openDocUrl} target="_blank" rel="noreferrer">
            <Space size={4}>
              查看文档
              <ExternalLink size={13} aria-hidden />
            </Space>
          </a>
        ) : (
          <Text type="secondary">未配置</Text>
        )
    },
    {
      title: '操作',
      key: 'actions',
      valueType: 'option',
      search: false,
      fixed: 'right',
      render: (_dom, item) => (
        <TableActionGroup
          actions={[
            {
              key: 'edit',
              label: '编辑',
              onClick: () => openEdit(item)
            },
            {
              key: 'delete',
              label: '删除',
              icon: <Trash2 size={13} />,
              danger: true,
              loading: deleteModelSpec.isPending,
              confirm: {
                title: '删除标准模型资产',
                okText: '确认删除',
                subject: item.id,
                impact: '删除后无法再创建或编辑绑定该标准资产的渠道模型。',
                recoverability: '不可自动恢复；如需恢复必须重新创建资产。',
                auditNote: '平台会记录本次删除操作。',
                tone: 'danger'
              },
              onClick: async () => {
                await deleteModelSpec.mutateAsync(item.id);
                message.success('标准模型资产已删除');
                void query.refetch();
              }
            }
          ]}
        />
      )
    }
  ];

  return (
    <ProPageContainer surface="admin" className="center-model-specs-page">
      <DataProTable<ModelSpecView, ModelSpecFilters>
        rowKey="id"
        className="center-model-specs-table"
        columns={columns}
        dataSource={rows}
        loading={query.isLoading}
        listTitle="标准模型资产"
        total={rows.length}
        totalUnit="个"
        columnsStateKey="center-model-specs-protable-v1"
        loadError={
          query.error
            ? {
                message: '标准模型资产加载失败',
                onRetry: () => {
                  void query.refetch();
                }
              }
            : null
        }
        formRef={queryFormRef}
        form={{ initialValues: initialFilters }}
        onSubmit={handleQuery}
        onReset={resetQuery}
        options={{
          reload: () => {
            void query.refetch();
          }
        }}
        toolBarRender={() => [
          <Button
            key="create"
            type="primary"
            aria-label="新增模型资产"
            icon={<Plus size={14} aria-hidden />}
            onClick={openCreate}
          >
            {screens.sm ? '新增模型资产' : null}
          </Button>
        ]}
        pagination={{ pageSize: 10, showSizeChanger: true }}
        locale={{
          emptyText: '暂无符合条件的标准模型资产'
        }}
      />

      <Modal
        title={editing ? '编辑标准模型资产' : '新增标准模型资产'}
        open={modalOpen}
        width={editorModalWidth}
        okText="保存"
        cancelText="取消"
        confirmLoading={createModelSpec.isPending || updateModelSpec.isPending}
        onCancel={closeEditor}
        onOk={submitModelSpec}
        destroyOnHidden
      >
        <Form form={editorForm} layout="vertical">
          <Row gutter={16}>
            <Col xs={24} md={12}>
              <Form.Item
                label="资产 ID"
                name="id"
                extra="采用 vendor/model 格式，创建后不可修改"
                rules={[
                  { required: true, message: '请输入资产 ID' },
                  {
                    pattern: /^[a-z0-9][a-z0-9._-]{0,63}\/[^/\s]{1,128}$/,
                    message: '请输入 vendor/model 格式的资产 ID'
                  }
                ]}
              >
                <Input disabled={Boolean(editing)} placeholder="例如 zai/glm-5.2" />
              </Form.Item>
            </Col>
            <Col xs={24} md={12}>
              <Form.Item
                label="厂商标识"
                name="vendor"
                rules={[{ required: true, message: '请输入厂商标识' }]}
              >
                <Input placeholder="例如 zai" />
              </Form.Item>
            </Col>
            <Col xs={24} md={12}>
              <Form.Item
                label="官方名称"
                name="officialName"
                rules={[{ required: true, message: '请输入官方名称' }]}
              >
                <Input placeholder="例如 GLM-5.2" />
              </Form.Item>
            </Col>
            <Col xs={24} md={12}>
              <Form.Item
                label="基础模型名称"
                name="baseModelName"
                rules={[{ required: true, message: '请输入基础模型名称' }]}
              >
                <Input placeholder="用于平台统一展示" />
              </Form.Item>
            </Col>
            <Col xs={24} md={12}>
              <Form.Item label="发布方" name="publisher">
                <Input placeholder="例如 Z.AI" />
              </Form.Item>
            </Col>
            <Col xs={24} md={12}>
              <Form.Item
                label="发布日期"
                name="releaseDate"
                rules={[
                  {
                    pattern: /^\d{4}-\d{2}-\d{2}$/,
                    message: '发布日期必须使用 YYYY-MM-DD 格式'
                  }
                ]}
                extra="仅填写有厂商官网、官方模型卡或官方 Hugging Face 明确证据的日期；未公布则留空"
              >
                <Input type="date" />
              </Form.Item>
            </Col>
            <Col xs={24} md={12}>
              <Form.Item
                label="模型类型"
                name="modelTypes"
                rules={[{ required: true, message: '至少配置一个模型类型' }]}
              >
                <Select mode="tags" tokenSeparators={[',']} placeholder="例如 推理模型、代码模型" />
              </Form.Item>
            </Col>
            <Col xs={24} md={12}>
              <Form.Item label="模型特性" name="modelFeatures" extra="官网未明确列出时可留空">
                <Select mode="tags" tokenSeparators={[',']} placeholder="例如 Reasoning、Tools" />
              </Form.Item>
            </Col>
            <Col xs={24} md={12}>
              <Form.Item
                label="模态"
                name="modalities"
                rules={[{ required: true, message: '至少配置一种模态' }]}
              >
                <Select
                  mode="tags"
                  options={['text', 'image', 'audio', 'video'].map((value) => ({
                    label: value,
                    value
                  }))}
                />
              </Form.Item>
            </Col>
            <Col xs={24} md={12}>
              <Form.Item
                label="模型来源"
                name="modelSource"
                rules={[{ required: true, message: '请选择模型来源' }]}
              >
                <Select options={modelSourceOptions} />
              </Form.Item>
            </Col>
            <Col xs={24} md={12}>
              <Form.Item
                label="上下文窗口"
                name="contextWindow"
                rules={[{ required: true, message: '请输入上下文窗口' }]}
                extra="官网未公布时填写 0"
              >
                <InputNumber min={0} precision={0} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
            <Col xs={24} md={12}>
              <Form.Item
                label="最大输出 Token"
                name="maxOutputTokens"
                rules={[{ required: true, message: '请输入最大输出 Token' }]}
                extra="官网未公布时填写 0"
              >
                <InputNumber min={0} precision={0} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
            <Col xs={24} md={12}>
              <Form.Item
                label="生命周期"
                name="status"
                rules={[{ required: true, message: '请选择生命周期' }]}
              >
                <Select options={statusOptions} />
              </Form.Item>
            </Col>
            <Col xs={24} md={12}>
              <Form.Item
                label="开放文档地址"
                name="openDocUrl"
                rules={[
                  { type: 'url', message: '请输入有效的 HTTP(S) 地址' },
                  {
                    pattern: /^$|^https?:\/\//,
                    message: '开放文档地址仅支持 HTTP(S)'
                  }
                ]}
              >
                <Input placeholder="https://..." />
              </Form.Item>
            </Col>
            <Col span={24}>
              <Form.Item label="描述信息" name="description">
                <Input.TextArea
                  rows={4}
                  maxLength={2000}
                  showCount
                  placeholder="说明模型定位、典型能力和适用场景"
                />
              </Form.Item>
            </Col>
          </Row>
          <ModelNativeCapabilitiesFields />
        </Form>
      </Modal>
    </ProPageContainer>
  );
}

function cleanValues<T extends string>(values: T[]): T[] {
  return Array.from(new Set(values.map((value) => value.trim()).filter(Boolean) as T[]));
}

function emptyModelSpec(): UpsertModelSpecRequest {
  return {
    id: '',
    vendor: '',
    publisher: '',
    officialName: '',
    baseModelName: '',
    modelTypes: [],
    modelFeatures: [],
    modalities: ['text'],
    contextWindow: 0,
    maxOutputTokens: 0,
    modelSource: 'unknown',
    description: '',
    openDocUrl: '',
    releaseDate: '',
    status: 'stable'
  };
}

function statusLabel(status: ModelSpecView['status']) {
  return statusOptions.find((item) => item.value === status)?.label ?? status;
}

function statusColor(status: ModelSpecView['status']) {
  if (status === 'stable') return 'green';
  if (status === 'preview') return 'gold';
  return 'default';
}

function modelSourceLabel(source: ModelSource) {
  return modelSourceOptions.find((item) => item.value === source)?.label ?? source;
}
