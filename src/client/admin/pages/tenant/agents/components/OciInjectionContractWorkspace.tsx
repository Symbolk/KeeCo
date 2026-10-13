import { copyTextToClipboard } from '@keeco/components/basic';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { FloatingControls } from '@keeco/components/advanced/FloatingControls';
import { ProCard } from '@keeco/components/advanced/ProControls';
import type { AgentSpec } from '@keeco/shared/agent-lifecycle';
import type {
  AgentPluginView,
  AuthorizedModelAuthoringView,
  SandboxPackageManifest,
  TenantSkillView
} from '@keeco/shared/api';
import { PluginConfigSection } from '@keeco/shared/authoring/agentWorkflow/components/PluginConfigSection';
import { buildOciInjectionReceivers } from '@keeco/shared/authoring/agentWorkflow/model/ociInjectionContractPresentation';
import { ociRuntimeInjectionIssues } from '@keeco/shared/authoring/agentWorkflow/model/ociStudioConfiguration';
import {
  Alert,
  App,
  Button,
  Checkbox,
  Empty,
  Form,
  Input,
  Modal,
  Segmented,
  Select,
  Space,
  Tag,
  Typography
} from '@keeco/components/basic';
import { ConfirmActionButton } from '@keeco/components/basic/ConfirmActionButton';
import {
  CheckCircle2,
  Copy,
  FileJson2,
  Package,
  Plus,
  Settings2,
  TerminalSquare
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';

const { Text } = Typography;

interface OciInjectionContractWorkspaceProps {
  agentId?: string;
  tenantId: string;
  manifest: SandboxPackageManifest;
  spec: AgentSpec;
  models: AuthorizedModelAuthoringView[];
  modelsLoading?: boolean;
  plugins: AgentPluginView[];
  pluginsLoading?: boolean;
  skills: TenantSkillView[];
  skillsLoading?: boolean;
  disabled?: boolean;
  onPluginChange: (spec: AgentSpec) => void;
  onManifestChange: (manifest: SandboxPackageManifest) => void;
  onPreview: () => void;
}

type ContractContentType = 'environment' | 'mcp' | 'plugin' | 'skill' | 'hook';

interface ContractFileValues {
  name: string;
  directory: string;
  fileName: string;
  contentTypes: ContractContentType[];
  modelCatalogId?: string;
  modelBaseUrlPointer: string;
  modelApiKeyPointer: string;
  modelDefaultPointer: string;
  pluginPointer: string;
}

const CONTENT_TYPE_OPTIONS: Array<{
  label: string;
  value: ContractContentType;
  disabled?: boolean;
}> = [
  { label: '环境配置', value: 'environment' },
  { label: 'MCP', value: 'mcp' },
  { label: '插件', value: 'plugin' },
  { label: '技能', value: 'skill' },
  { label: '钩子（暂未支持）', value: 'hook', disabled: true }
];

function joinContainerPath(directory: string, fileName: string) {
  return `${directory.trim().replace(/\/$/, '')}/${fileName.trim()}`;
}

function splitContainerPath(targetPath: string) {
  const segments = targetPath.split('/');
  return {
    fileName: segments.pop() || 'settings.json',
    directory: segments.join('/') || '/'
  };
}

function mappingPointer(
  mappings: NonNullable<SandboxPackageManifest['spec']['configProjection']>[number]['mappings'],
  source: string,
  fallback: string
) {
  return mappings.find((mapping) => mapping.source === source)?.pointer ?? fallback;
}

function receiverIcon(kind: 'config-file' | 'environment') {
  return kind === 'config-file' ? <FileJson2 size={18} /> : <TerminalSquare size={18} />;
}

export function OciInjectionContractWorkspace({
  agentId,
  tenantId,
  manifest,
  spec,
  models,
  modelsLoading,
  plugins,
  pluginsLoading,
  skills,
  skillsLoading,
  disabled,
  onPluginChange,
  onManifestChange,
  onPreview
}: OciInjectionContractWorkspaceProps) {
  const { message } = App.useApp();

  const parentForm = Form.useFormInstance();
  const [fileForm] = Form.useForm<ContractFileValues>();
  const [fileEditor, setFileEditor] = useState<{ index?: number }>();
  const [draftSpec, setDraftSpec] = useState(spec);
  const selectedContentTypes = Form.useWatch('contentTypes', fileForm) ?? [];
  const selectedDirectory = Form.useWatch('directory', fileForm) ?? '';
  const selectedFileName = Form.useWatch('fileName', fileForm) ?? '';
  const [previewMode, setPreviewMode] = useState<'result' | 'source'>('result');
  const receivers = useMemo(() => buildOciInjectionReceivers(manifest), [manifest]);
  const [activeReceiverId, setActiveReceiverId] = useState(receivers[0]?.id);

  useEffect(() => {
    if (!receivers.some(({ id }) => id === activeReceiverId)) {
      setActiveReceiverId(receivers[0]?.id);
    }
  }, [activeReceiverId, receivers]);

  const activeReceiver = receivers.find(({ id }) => id === activeReceiverId) ?? receivers[0];
  const contractIssues = ociRuntimeInjectionIssues(manifest, spec.pluginBindings.length > 0);
  const mappingCount = receivers.reduce((total, receiver) => total + receiver.mappings.length, 0);
  const configFileCount = receivers.filter(({ kind }) => kind === 'config-file').length;
  const environmentCount =
    receivers.find(({ kind }) => kind === 'environment')?.mappings.length ?? 0;
  const previewText = activeReceiver
    ? previewMode === 'result'
      ? JSON.stringify(activeReceiver.preview, null, 2)
      : JSON.stringify(
          activeReceiver.mappings.map(({ source, target, assembly }) => ({
            platformSource: source,
            imageTarget: target,
            assembly
          })),
          null,
          2
        )
    : '';

  async function copyPreview() {
    if (!previewText) return;
    if (await copyTextToClipboard(previewText)) void message.success('脱敏预览已复制');
    else void message.error('复制失败，请手动选择后复制');
  }

  function openFileEditor(index?: number) {
    const target = index === undefined ? undefined : manifest.spec.configProjection?.[index];
    const path = splitContainerPath(target?.targetPath ?? '/workspace/agent/settings.json');
    setDraftSpec(structuredClone(spec));
    fileForm.setFieldsValue({
      name: target?.name || '',
      directory: path.directory,
      fileName: path.fileName,
      contentTypes: target?.contentTypes ?? [],
      modelCatalogId: parentForm.getFieldValue('modelCatalogId'),
      modelBaseUrlPointer: mappingPointer(
        target?.mappings ?? [],
        'exchange.gatewayBaseUrl',
        '/models/provider/baseUrl'
      ),
      modelApiKeyPointer: mappingPointer(
        target?.mappings ?? [],
        'exchange.modelGatewayToken',
        '/models/provider/apiKey'
      ),
      modelDefaultPointer: mappingPointer(
        target?.mappings ?? [],
        'exchange.defaultModel',
        '/agents/defaultModel'
      ),
      pluginPointer: mappingPointer(
        target?.mappings ?? [],
        'systemService.pluginEgressURL',
        '/mcpServers/tlaic/url'
      )
    });
    setFileEditor({ index });
  }

  function closeFileEditor() {
    setFileEditor(undefined);
    fileForm.resetFields();
  }

  function duplicateTargetPath(targetPath: string) {
    return (manifest.spec.configProjection ?? []).some(
      (target, index) => index !== fileEditor?.index && target.targetPath === targetPath
    );
  }

  async function saveContractFile() {
    const values = await fileForm.validateFields();
    const targetPath = joinContainerPath(values.directory, values.fileName);
    if (duplicateTargetPath(targetPath)) {
      fileForm.setFields([{ name: 'fileName', errors: ['该容器路径已存在配置文件'] }]);
      return;
    }
    const mappings = [];
    if (values.contentTypes.includes('environment')) {
      mappings.push(
        {
          source: 'exchange.gatewayBaseUrl',
          pointer: values.modelBaseUrlPointer,
          merge: 'replace' as const
        },
        {
          source: 'exchange.modelGatewayToken',
          pointer: values.modelApiKeyPointer,
          merge: 'replace' as const
        },
        {
          source: 'exchange.defaultModel',
          pointer: values.modelDefaultPointer,
          merge: 'replace' as const
        }
      );
    }
    if (values.contentTypes.some((type) => ['mcp', 'plugin', 'skill'].includes(type))) {
      mappings.push({
        source: 'systemService.pluginEgressURL',
        pointer: values.pluginPointer,
        merge: 'replace' as const
      });
    }
    const targets = [...(manifest.spec.configProjection ?? [])];
    const target = {
      name: values.name.trim(),
      contentTypes: values.contentTypes,
      targetPath,
      format: 'json' as const,
      strategy: 'merge' as const,
      mappings
    };
    if (fileEditor?.index === undefined) targets.push(target);
    else targets[fileEditor.index] = target;
    parentForm.setFieldValue('modelCatalogId', values.modelCatalogId);
    onPluginChange(draftSpec);
    onManifestChange({
      ...manifest,
      spec: { ...manifest.spec, configProjection: targets }
    });
    setActiveReceiverId(`file:${targetPath}`);
    closeFileEditor();
  }

  function removeContractFile() {
    if (fileEditor?.index === undefined) return;
    const targets = (manifest.spec.configProjection ?? []).filter(
      (_, index) => index !== fileEditor.index
    );
    onManifestChange({
      ...manifest,
      spec: { ...manifest.spec, configProjection: targets }
    });
    closeFileEditor();
  }

  return (
    <ProCard
      className="oci-injection-contract"
      variant="outlined"
      title={
        <Space size={12} wrap>
          <span>镜像注入契约</span>
          <Text type="secondary">
            {configFileCount} 个配置文件 · {mappingCount} 个写入点 · {environmentCount} 个环境变量
          </Text>
          <Tag color={contractIssues.length ? 'warning' : 'success'}>
            {contractIssues.length ? '需要处理' : '映射完整'}
          </Tag>
        </Space>
      }
      extra={
        <Space>
          <Button icon={<Plus size={16} />} onClick={() => openFileEditor()}>
            添加配置文件
          </Button>
          <Button icon={<Settings2 size={16} />} onClick={onPreview}>
            查看 YAML
          </Button>
        </Space>
      }
    >
      {receivers.length ? (
        <div className="oci-injection-contract-grid">
          <div className="oci-contract-receivers">
            <div className="oci-contract-column-title">接收位置</div>
            <div className="oci-contract-receiver-list">
              {receivers.map((receiver) => {
                const targetIndex = (manifest.spec.configProjection ?? []).findIndex(
                  (target) => `file:${target.targetPath}` === receiver.id
                );
                return (
                  <ControlButton
                    htmlType="button"
                    key={receiver.id}
                    className={
                      receiver.id === activeReceiver?.id
                        ? 'oci-contract-receiver is-active'
                        : 'oci-contract-receiver'
                    }
                    onClick={() => setActiveReceiverId(receiver.id)}
                    onDoubleClick={() => targetIndex >= 0 && openFileEditor(targetIndex)}
                  >
                    <span className="oci-contract-icon-tile">{receiverIcon(receiver.kind)}</span>
                    <span className="oci-contract-receiver-copy">
                      <strong>{receiver.label}</strong>
                      <span title={receiver.location}>{receiver.location}</span>
                      {receiver.contentTypes.length ? (
                        <span className="oci-contract-receiver-types">
                          {receiver.contentTypes
                            .map(
                              (type) =>
                                CONTENT_TYPE_OPTIONS.find((option) => option.value === type)?.label
                            )
                            .join(' · ')}
                        </span>
                      ) : null}
                      <small>{receiver.mappings.length} 个映射</small>
                    </span>
                    <CheckCircle2 size={16} className="oci-contract-receiver-check" />
                  </ControlButton>
                );
              })}
            </div>
            <Button
              className="oci-contract-add-target"
              type="text"
              icon={<Plus size={15} />}
              onClick={() => openFileEditor()}
            >
              添加配置文件
            </Button>
            <div className="oci-contract-owned-hint">
              <Package size={15} />
              接收位置由镜像契约声明
            </div>
          </div>

          <div className="oci-contract-mappings">
            <div className="oci-contract-column-title">
              <span>当前文件映射</span>
              <Button
                type="link"
                size="small"
                icon={<Plus size={14} />}
                onClick={() => {
                  const index = (manifest.spec.configProjection ?? []).findIndex(
                    (target) => `file:${target.targetPath}` === activeReceiver?.id
                  );
                  if (index >= 0) openFileEditor(index);
                  else openFileEditor();
                }}
              >
                添加映射
              </Button>
            </div>
            <div className="oci-contract-mapping-table" role="table">
              <div className="oci-contract-mapping-head" role="row">
                <span>平台数据</span>
                <span>镜像接收位置</span>
                <span>组装方式</span>
                <span>状态</span>
              </div>
              {activeReceiver?.mappings.map((mapping) => (
                <div
                  className="oci-contract-mapping-row"
                  role="row"
                  key={`${mapping.source}:${mapping.target}`}
                >
                  <span>
                    <strong>{mapping.label}</strong>
                    <small>{mapping.source}</small>
                  </span>
                  <code title={mapping.target}>{mapping.target}</code>
                  <span>{mapping.assembly}</span>
                  <span className="oci-contract-mapped-status">
                    <CheckCircle2 size={15} /> 已映射
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="oci-contract-preview">
            <div className="oci-contract-column-title">
              <span>脱敏结果预览</span>
              <Segmented
                size="small"
                value={previewMode}
                onChange={(value) => setPreviewMode(value as 'result' | 'source')}
                options={[
                  { label: '结果', value: 'result' },
                  { label: '映射', value: 'source' }
                ]}
              />
            </div>
            <div className="oci-contract-code-preview">
              <FloatingControls label="预览操作" placement="top-end" surface={false}>
                <Button
                  type="text"
                  size="small"
                  aria-label="复制脱敏预览"
                  icon={<Copy size={15} />}
                  onClick={() => void copyPreview()}
                />
              </FloatingControls>
              <pre>{previewText}</pre>
            </div>
            <div className="oci-contract-schema-status">
              <CheckCircle2 size={16} />
              {activeReceiver?.kind === 'config-file' ? 'JSON 结构可生成' : '环境变量结构可生成'}
            </div>
          </div>
        </div>
      ) : (
        <Empty
          className="oci-contract-empty"
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description="该镜像尚未声明模型或插件接收位置"
        />
      )}

      <Alert
        className="oci-contract-runtime-alert"
        type="info"
        showIcon
        title="保存的是数据映射，不保存真实凭证；运行时只向已声明的数据槽位填充值。"
      />
      {contractIssues.length ? (
        <Alert
          className="oci-contract-issues"
          type="warning"
          showIcon
          title="镜像注入契约尚未就绪"
          description={contractIssues.join('；')}
        />
      ) : null}
      <Modal
        title={fileEditor?.index === undefined ? '添加配置文件' : '编辑配置文件'}
        overlaySize="standard"
        open={Boolean(fileEditor)}
        onCancel={closeFileEditor}
        onOk={() => void saveContractFile()}
        okText="保存配置文件"
        cancelText="取消"
        footer={(_, { OkBtn, CancelBtn }) => (
          <Space style={{ width: '100%', justifyContent: 'space-between' }}>
            <span>
              {fileEditor?.index !== undefined ? (
                <ConfirmActionButton onConfirm={removeContractFile}>
                  删除配置文件
                </ConfirmActionButton>
              ) : null}
            </span>
            <Space>
              <CancelBtn />
              <OkBtn />
            </Space>
          </Space>
        )}
      >
        <Form form={fileForm} layout="vertical" className="oci-contract-file-form">
          <div className="oci-contract-file-basics">
            <Form.Item
              name="name"
              label="配置名称"
              rules={[{ required: true, message: '请输入配置名称' }, { max: 80 }]}
            >
              <Input placeholder="例如：智能体主配置" />
            </Form.Item>
            <Form.Item
              name="fileName"
              label="文件名称"
              rules={[
                { required: true, message: '请输入文件名称' },
                { pattern: /^[^/]+\.json$/, message: '请输入 .json 文件名称' }
              ]}
            >
              <Input placeholder="settings.json" />
            </Form.Item>
          </div>
          <Form.Item
            name="directory"
            label="容器内文件路径"
            rules={[
              { required: true, message: '请输入容器内绝对路径' },
              { pattern: /^\/(?!$)/, message: '请输入不含文件名的绝对路径' }
            ]}
          >
            <Input placeholder="/workspace/agent" />
          </Form.Item>
          <Form.Item
            name="contentTypes"
            label="写入内容"
            rules={[{ required: true, message: '至少选择一种写入内容' }]}
          >
            <Checkbox.Group options={CONTENT_TYPE_OPTIONS} />
          </Form.Item>
          <Text type="secondary" className="oci-contract-file-preview-path">
            最终路径：{joinContainerPath(selectedDirectory, selectedFileName)}
          </Text>
          {selectedContentTypes.includes('environment') ? (
            <>
              <Form.Item
                name="modelCatalogId"
                label="模型"
                rules={[{ required: true, message: '请选择模型' }]}
              >
                <Select
                  showSearch={{ optionFilterProp: 'label' }}
                  loading={modelsLoading}
                  placeholder="选择要注入智能体的模型"
                  options={models.map((model) => ({
                    value: model.modelCatalogId,
                    label: `${model.displayName || model.modelId} · ${model.providerName}`
                  }))}
                />
              </Form.Item>
              <div className="oci-contract-file-pointers">
                <Form.Item
                  name="modelBaseUrlPointer"
                  label="BaseURL 位置"
                  rules={[{ required: true }]}
                >
                  <Input />
                </Form.Item>
                <Form.Item
                  name="modelApiKeyPointer"
                  label="API Key 位置"
                  rules={[{ required: true }]}
                >
                  <Input />
                </Form.Item>
                <Form.Item
                  name="modelDefaultPointer"
                  label="Default Model 位置"
                  rules={[{ required: true }]}
                >
                  <Input />
                </Form.Item>
              </div>
            </>
          ) : null}
          {selectedContentTypes.some((type) => ['mcp', 'plugin', 'skill'].includes(type)) ? (
            <Form.Item name="pluginPointer" label="MCP 服务写入位置" rules={[{ required: true }]}>
              <Input placeholder="/mcpServers/tlaic/url" />
            </Form.Item>
          ) : null}
          {selectedContentTypes.includes('plugin') || selectedContentTypes.includes('skill') ? (
            <PluginConfigSection
              spec={draftSpec}
              tenantId={tenantId}
              studioStorageKey={`oci:${agentId ?? 'new'}`}
              plugins={plugins}
              skills={skills}
              pluginsLoading={pluginsLoading}
              skillsLoading={skillsLoading}
              hideWorkflow
              hideHeader
              sources={selectedContentTypes.filter(
                (type): type is 'plugin' | 'skill' => type === 'plugin' || type === 'skill'
              )}
              disabled={disabled}
              onPluginCatalogRequest={() => undefined}
              onChange={setDraftSpec}
            />
          ) : null}
        </Form>
      </Modal>
    </ProCard>
  );
}
