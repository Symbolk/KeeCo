import Editor, { type BeforeMount, type OnMount } from '@monaco-editor/react';
import { configureMonacoYaml } from 'monaco-yaml';
import EditorWorker from 'monaco-editor/esm/vs/editor/editor.worker?worker';
import YamlWorker from 'monaco-yaml/yaml.worker?worker';
import {
  Alert,
  App,
  Button,
  Input,
  Modal,
  Popconfirm,
  Select,
  Space,
  Tag,
  Tree,
  Typography,
  Upload
} from 'antd';
import {
  Code2,
  Eye,
  FileText,
  Folder,
  Keyboard,
  Minimize2,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Upload as UploadIcon
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { AgentSpec } from '@tlaic/shared/agent-lifecycle';
import { useResponsiveModalWidth } from '@tlaic/shared/ui';
import {
  agentLifecycleApi,
  ApiError,
  type AgentPluginView,
  type SandboxPackageManifest,
  type SandboxRuntimePackageImageFileEntry,
  type TenantSkillView
} from '@tlaic/shared/api';
import {
  applyOciConfigInjection,
  buildAgentValueDescriptors,
  defaultInjectedFilePath,
  OCI_VALUE_KEYS,
  placeholderFor,
  previewInjectedContent,
  previewValueSamples,
  readInjectedFiles,
  readModelEnvironmentNames,
  type OciInjectedFileDraft,
  type OciValueKey
} from '@tlaic/shared/authoring/agentWorkflow/model/ociConfigInjection';
import type { OciModelPickerOption } from '@tlaic/shared/authoring/agentWorkflow/model/ociStudioConfiguration';
import {
  OCI_DIRECT_EDIT_TEMPLATES,
  pathForOciDirectEditTemplate
} from '@tlaic/shared/authoring/agentWorkflow/model/ociConfigTemplates';
import { PluginConfigSection } from '@tlaic/shared/authoring/agentWorkflow/components/PluginConfigSection';
import { OciVariableInsertButton } from './OciVariableInsertButton';

const { Text } = Typography;

type ConfigSourceMode = 'direct' | 'image' | 'upload';
type CreatePhase = 'pick' | ConfigSourceMode;
type MonacoEditorInstance = Parameters<OnMount>[0];

const MAX_CONFIG_FILE_BYTES = 256 * 1024;
const ACCEPTED_CONFIG_EXTENSIONS = new Set(['json', 'yaml', 'yml', 'env', 'toml', 'ini', 'txt']);
const DEFAULT_DEPLOYMENT_FILES = [
  { target: 'docker', fileName: 'docker-compose.yaml' },
  { target: 'kubernetes', fileName: 'kubernetes.yaml' }
] as const;

let yamlLanguageConfigured = false;

interface OciConfigInjectionWorkspaceProps {
  spec: AgentSpec;
  manifest: SandboxPackageManifest;
  agentId?: string;
  tenantId: string;
  imageReference?: string;
  imageSource: 'local' | 'registry';
  disabled?: boolean;
  modelCatalogId?: string;
  modelOptions: OciModelPickerOption[];
  modelsLoading?: boolean;
  plugins: AgentPluginView[];
  skills: TenantSkillView[];
  pluginsLoading?: boolean;
  skillsLoading?: boolean;
  onChange: (manifest: SandboxPackageManifest) => void;
  onSpecChange: (spec: AgentSpec) => void;
  onModelChange: (modelCatalogId: string) => void;
  onAddVariable: (variable: { name: string; value: string }) => void;
  renderRuntimeDefinition?: (helpers: {
    available: boolean;
    compact?: boolean;
    onPickDefinition: (token: string) => void;
  }) => ReactNode;
}

export function OciConfigInjectionWorkspace({
  spec,
  manifest,
  agentId,
  tenantId,
  imageReference,
  imageSource,
  disabled,
  modelCatalogId,
  modelOptions,
  modelsLoading,
  plugins,
  skills,
  pluginsLoading,
  skillsLoading,
  onChange,
  onSpecChange,
  onModelChange,
  onAddVariable,
  renderRuntimeDefinition
}: OciConfigInjectionWorkspaceProps) {
  const { message } = App.useApp();
  const createModalWidth = useResponsiveModalWidth('50vw');
  const files = useMemo(() => readInjectedFiles(manifest), [manifest]);
  const names = useMemo(() => readModelEnvironmentNames(manifest), [manifest]);
  const [editingFile, setEditingFile] = useState<number>();
  const [immersive, setImmersive] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [createPhase, setCreatePhase] = useState<CreatePhase>();
  const [imageDirectories, setImageDirectories] = useState<
    Record<string, SandboxRuntimePackageImageFileEntry[]>
  >({});
  const [imageTreeRevision, setImageTreeRevision] = useState(0);
  const [inventoryTruncated, setInventoryTruncated] = useState(false);
  const [inventoryLoading, setInventoryLoading] = useState(false);
  const [inventoryError, setInventoryError] = useState<string>();
  const [openingImagePath, setOpeningImagePath] = useState<string>();
  const [variableModalOpen, setVariableModalOpen] = useState(false);
  const [variableName, setVariableName] = useState('');
  const [variableValue, setVariableValue] = useState('');
  const [addedVariables, setAddedVariables] = useState<Array<{ name: string; value: string }>>([]);
  const editorRef = useRef<MonacoEditorInstance | null>(null);
  const deploymentFilesAttemptRef = useRef<string | undefined>(undefined);
  const latestManifestRef = useRef(manifest);
  const onChangeRef = useRef(onChange);
  latestManifestRef.current = manifest;
  onChangeRef.current = onChange;
  const agentValues = useMemo(() => buildAgentValueDescriptors(spec, manifest), [manifest, spec]);
  const includeTools = Boolean(spec.pluginBindings.length);
  const includeToolsRef = useRef(includeTools);
  includeToolsRef.current = includeTools;
  const current = editingFile === undefined ? undefined : files[editingFile];
  const customVariables = useMemo(() => {
    const literalVariables = (manifest.spec.process.environment ?? [])
      .filter((item) => item.source === 'literal' && item.name)
      .map((item) => ({ name: item.name, value: item.value ?? '' }));
    const byName = new Map(literalVariables.map((item) => [item.name, item]));
    for (const item of addedVariables) byName.set(item.name, item);
    return [...byName.values()];
  }, [addedVariables, manifest.spec.process.environment]);
  const samples = useMemo(() => {
    const next = previewValueSamples(spec, manifest, {
      plugins: plugins.map((plugin) => ({
        id: plugin.pluginKey,
        name: `${plugin.displayName} · ${plugin.componentKey}`,
        pluginKey: plugin.pluginKey
      })),
      skills
    });
    const selected = modelOptions.find(
      (option) => option.value === modelCatalogId?.trim().toLowerCase()
    );
    if (selected?.label) next[OCI_VALUE_KEYS.modelName] = selected.label;
    for (const variable of customVariables) {
      next[`values.env.${variable.name}`] = variable.value;
    }
    return next;
  }, [customVariables, manifest, modelCatalogId, modelOptions, plugins, skills, spec]);
  const renderedPreview = current ? previewInjectedContent(current.content, samples) : '';
  const imageTree = useMemo(() => buildImageFileTree('/', imageDirectories), [imageDirectories]);
  const rootImageDirectory = imageDirectories['/'];

  useEffect(() => {
    if (editingFile !== undefined && editingFile >= files.length) setEditingFile(undefined);
  }, [editingFile, files.length]);

  useEffect(() => {
    setImageDirectories({});
    setInventoryTruncated(false);
    setInventoryError(undefined);
    setImageTreeRevision((revision) => revision + 1);
  }, [imageReference]);

  useEffect(() => {
    if (!agentId) return;
    const manifestToCompile = latestManifestRef.current;
    const currentFiles = readInjectedFiles(manifestToCompile);
    const attemptKey = `${agentId}:${manifestToCompile.spec.image.ref}`;
    const missing = DEFAULT_DEPLOYMENT_FILES.filter(
      ({ fileName }) => !currentFiles.some((file) => deploymentFileName(file.path) === fileName)
    );
    if (!missing.length || deploymentFilesAttemptRef.current === attemptKey) return;
    deploymentFilesAttemptRef.current = attemptKey;
    let cancelled = false;
    void agentLifecycleApi
      .compileRuntimePackageDraft(agentId, manifestToCompile)
      .then((compilation) => {
        if (cancelled) return;
        const latestManifest = latestManifestRef.current;
        const latestFiles = readInjectedFiles(latestManifest);
        const latestNames = readModelEnvironmentNames(latestManifest);
        const outputByTarget = new Map(
          compilation.outputs
            .filter((output) => output.valid && output.content.trim())
            .map((output) => [output.target, output.content])
        );
        const generated = missing.flatMap(({ target, fileName }) => {
          if (latestFiles.some((file) => deploymentFileName(file.path) === fileName)) return [];
          const content = outputByTarget.get(target);
          return content
            ? [
                {
                  path: defaultInjectedFilePath(latestManifest, fileName),
                  content,
                  source: 'paste' as const
                }
              ]
            : [];
        });
        if (!generated.length) return;
        onChangeRef.current(
          applyOciConfigInjection(latestManifest, {
            environmentNames: latestNames,
            files: [...latestFiles, ...generated],
            includeTools: includeToolsRef.current
          })
        );
      })
      .catch(() => {
        if (!cancelled) {
          deploymentFilesAttemptRef.current = undefined;
          void message.warning('暂时无法生成默认部署文件，请稍后重新进入配置');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [agentId, manifest.spec.image.ref, message]);

  useEffect(() => {
    if (!immersive) return;
    const previousOverflow = document.body.style.overflow;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setImmersive(false);
    };
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', closeOnEscape);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', closeOnEscape);
    };
  }, [immersive]);

  const beforeEditorMount: BeforeMount = (monaco) => {
    const monacoWindow = window as Window & {
      MonacoEnvironment?: { getWorker(_moduleId: string, label: string): Worker };
    };
    monacoWindow.MonacoEnvironment = {
      getWorker(_moduleId, label) {
        return label === 'yaml' ? new YamlWorker() : new EditorWorker();
      }
    };
    if (!yamlLanguageConfigured) {
      configureMonacoYaml(monaco, {
        enableSchemaRequest: false,
        completion: true,
        hover: true,
        validate: true,
        format: { enable: true },
        yamlVersion: '1.2'
      });
      yamlLanguageConfigured = true;
    }
  };

  function commit(nextFiles: OciInjectedFileDraft[], environmentNames = names) {
    onChange(
      applyOciConfigInjection(manifest, {
        environmentNames,
        files: nextFiles,
        includeTools
      })
    );
  }

  function addFile(
    content: string,
    source: OciInjectedFileDraft['source'],
    suggestedPath?: string
  ) {
    const path = suggestedPath?.trim() || nextDirectInputPath(manifest, files);
    const existingIndex = files.findIndex((file) => file.path === path);
    if (existingIndex >= 0) {
      commit(
        files.map((file, index) => (index === existingIndex ? { path, content, source } : file))
      );
      setEditingFile(existingIndex);
      void message.info(`已在编辑器中打开 ${path}`);
    } else {
      commit([...files, { path, content, source }]);
      setEditingFile(files.length);
    }
    setCreatePhase(undefined);
    setPreviewing(false);
    setImmersive(true);
  }

  function updateCurrentContent(content = '') {
    if (!current) return;
    commit(files.map((file, index) => (index === editingFile ? { ...file, content } : file)));
  }

  function updateCurrentPath(path: string) {
    if (!current) return;
    commit(files.map((file, index) => (index === editingFile ? { ...file, path } : file)));
  }

  function removeFile(index: number) {
    commit(files.filter((_, fileIndex) => fileIndex !== index));
    if (editingFile === index) {
      setEditingFile(undefined);
      setCreatePhase(undefined);
    } else if (editingFile !== undefined && editingFile > index) {
      setEditingFile(editingFile - 1);
    }
  }

  function placeToken(token: string) {
    if (navigator.clipboard) {
      void navigator.clipboard.writeText(token).catch(() => undefined);
    }
    const editor = editorRef.current;
    const selection = editor?.getSelection();
    if (!current || !editor || !selection) {
      void message.success(`已复制 ${token}`);
      return;
    }
    editor.executeEdits('oci-config-variable', [
      {
        range: selection,
        text: token,
        forceMoveMarkers: true
      }
    ]);
    editor.focus();
  }

  function place(key: OciValueKey) {
    placeToken(placeholderFor(key));
  }

  function addCustomVariable() {
    const name = variableName.trim().toUpperCase();
    if (!/^[A-Z_][A-Z0-9_]*$/.test(name)) {
      void message.error('变量名只能使用大写字母、数字和下划线，且不能以数字开头');
      return;
    }
    if (
      (manifest.spec.process.environment ?? []).some((item) => item.name === name) ||
      addedVariables.some((item) => item.name === name)
    ) {
      void message.error(`${name} 已存在`);
      return;
    }
    const variable = { name, value: variableValue };
    onAddVariable(variable);
    setAddedVariables((currentVariables) => [...currentVariables, variable]);
    setVariableName('');
    setVariableValue('');
    setVariableModalOpen(false);
    void message.success(`已新增变量 ${name}`);
  }

  function beginCreate() {
    setCreatePhase('pick');
  }

  function openImmersive(index?: number) {
    if (!files.length) {
      void message.warning('请先新建配置文件');
      return;
    }
    setCreatePhase(undefined);
    setEditingFile(index ?? editingFile ?? 0);
    setPreviewing(false);
    setImmersive(true);
  }

  function chooseSource(mode: ConfigSourceMode) {
    setCreatePhase(mode);
    if (mode === 'image' && !rootImageDirectory && !inventoryLoading) {
      void loadImageDirectory('/', true);
    }
  }

  function closeCreate() {
    setCreatePhase(undefined);
  }

  function backToSourcePick() {
    setCreatePhase('pick');
  }

  async function loadImageDirectory(directory: string, reset = false) {
    if (!agentId || !imageReference) {
      setInventoryError('还没有固定镜像，无法读取文件清单');
      return;
    }
    const rootRequest = directory === '/';
    if (rootRequest) {
      setInventoryLoading(true);
      setInventoryError(undefined);
    }
    try {
      const inventory = await agentLifecycleApi.listRuntimePackageImageFiles(
        agentId,
        imageReference,
        directory,
        imageSource
      );
      setImageDirectories((currentDirectories) =>
        reset
          ? { [inventory.directory]: inventory.entries }
          : { ...currentDirectories, [inventory.directory]: inventory.entries }
      );
      setInventoryTruncated((current) =>
        reset ? inventory.truncated : current || inventory.truncated
      );
    } catch (inventoryFailure) {
      const errorMessage =
        inventoryFailure instanceof ApiError ? inventoryFailure.message : '无法读取镜像目录';
      if (rootRequest) {
        setImageDirectories({});
        setInventoryError(errorMessage);
      } else {
        void message.error(errorMessage);
        throw inventoryFailure;
      }
    } finally {
      if (rootRequest) setInventoryLoading(false);
    }
  }

  async function refreshImageDirectories() {
    setImageDirectories({});
    setInventoryTruncated(false);
    setImageTreeRevision((revision) => revision + 1);
    await loadImageDirectory('/', true);
  }

  async function openImageFile(path: string) {
    if (!agentId || !imageReference) return;
    setOpeningImagePath(path);
    try {
      const matches = await agentLifecycleApi.lookupRuntimePackageImageFiles(
        agentId,
        imageReference,
        path,
        imageSource
      );
      const match = matches.find((item) => item.path === path) ?? matches[0];
      if (!match) throw new Error('image file missing');
      addFile(match.content, 'image', match.path);
      void message.success(`已从镜像打开 ${match.path}`);
    } catch (lookupError) {
      void message.error(
        lookupError instanceof ApiError ? lookupError.message : '无法读取选中的镜像文件'
      );
    } finally {
      setOpeningImagePath(undefined);
    }
  }

  async function uploadConfigFile(file: File) {
    const extension = editorExtension(file.name);
    if (!ACCEPTED_CONFIG_EXTENSIONS.has(extension)) {
      void message.error('文件格式无效，请上传 JSON、YAML、ENV、TOML、INI 或 TXT 文件');
      return;
    }
    if (file.size > MAX_CONFIG_FILE_BYTES) {
      void message.error('文件超过 256KB，无法作为运行时配置注入');
      return;
    }
    const content = await file.text();
    if (content.includes('\0')) {
      void message.error('文件包含二进制内容，只支持文本配置文件');
      return;
    }
    addFile(content, 'upload', defaultInjectedFilePath(manifest, file.name));
    void message.success('文件有效，已载入编辑器');
  }

  return (
    <div className="oci-config-injection">
      <div className="oci-config-injection-grid">
        <aside className="oci-config-injection-shelf" aria-label="运行时变量">
          <section className="oci-config-variable-block" aria-labelledby="oci-config-system-title">
            <div className="oci-config-variable-heading">
              <Text strong id="oci-config-system-title">
                系统变量
              </Text>
              <Text type="secondary">点击变量定义即可复制，并写入当前配置文件。</Text>
            </div>
            <VariableGroup
              rows={[
                {
                  key: OCI_VALUE_KEYS.modelBaseUrl,
                  value: samples[OCI_VALUE_KEYS.modelBaseUrl],
                  description: '模型 BaseURL'
                },
                {
                  key: OCI_VALUE_KEYS.modelApiKey,
                  value: '••••••••',
                  description: '模型访问凭证'
                },
                {
                  key: OCI_VALUE_KEYS.modelName,
                  value: samples[OCI_VALUE_KEYS.modelName],
                  description: '默认模型名',
                  control: (
                    <Select<string, OciModelPickerOption>
                      className="oci-config-model-select"
                      showSearch={{
                        optionFilterProp: 'label',
                        filterOption: (input, option) => {
                          const query = input.trim().toLowerCase();
                          if (!query) return true;
                          return [option?.label, option?.providerName, option?.modelId]
                            .filter(Boolean)
                            .join(' ')
                            .toLowerCase()
                            .includes(query);
                        }
                      }}
                      allowClear={false}
                      disabled={disabled}
                      loading={modelsLoading}
                      placeholder="选择要注入的模型"
                      aria-label="默认模型"
                      value={modelCatalogId?.trim().toLowerCase() || undefined}
                      options={modelOptions}
                      optionRender={(option) => (
                        <span className="oci-config-model-option">
                          <span className="oci-config-model-option-name">{option.data.label}</span>
                          {option.data.providerName ? (
                            <span className="oci-config-model-option-meta">
                              {option.data.providerName}
                            </span>
                          ) : null}
                        </span>
                      )}
                      labelRender={(item) => item.label || '选择模型'}
                      popupMatchSelectWidth={280}
                      notFoundContent={modelsLoading ? '正在加载模型…' : '当前没有已授权模型'}
                      onChange={onModelChange}
                    />
                  )
                }
              ]}
              available={Boolean(current)}
              disabled={disabled}
              onPick={place}
            />
          </section>
          <section className="oci-config-variable-block" aria-labelledby="oci-config-plugins-title">
            <Text strong id="oci-config-plugins-title">
              技能与插件
            </Text>
            <PluginConfigSection
              spec={spec}
              tenantId={tenantId}
              studioStorageKey={`oci-studio:${agentId ?? 'new'}`}
              currentAgentId={agentId}
              plugins={plugins}
              skills={skills}
              pluginsLoading={pluginsLoading}
              skillsLoading={skillsLoading}
              disabled={disabled}
              hideWorkflow
              hideHeader
              onPluginCatalogRequest={() => undefined}
              onChange={onSpecChange}
              renderVariableRows={({ actions, selected }) => (
                <VariableGroup
                  hideHeader
                  rows={[
                    {
                      key: OCI_VALUE_KEYS.plugins,
                      value: selected('plugin'),
                      description: '插件',
                      actions: actions('plugin')
                    },
                    {
                      key: OCI_VALUE_KEYS.skills,
                      value: selected('skill'),
                      description: '技能',
                      actions: actions('skill')
                    }
                  ]}
                  available={Boolean(current)}
                  disabled={disabled}
                  onPick={place}
                />
              )}
            />
          </section>
          <section className="oci-config-variable-block" aria-labelledby="oci-config-agent-title">
            <div className="oci-config-variable-heading">
              <Text strong id="oci-config-agent-title">
                运行定义
              </Text>
              <Text type="secondary">点击变量定义即可复制，并写入当前配置文件。</Text>
            </div>
            {renderRuntimeDefinition ? (
              <div className="oci-config-runtime-variables">
                {renderRuntimeDefinition({
                  available: Boolean(current),
                  onPickDefinition: placeToken
                })}
              </div>
            ) : (
              <VariableGroup
                rows={agentValues.map((item) => ({
                  key: item.key,
                  value: item.sample,
                  description: item.label
                }))}
                available={Boolean(current)}
                disabled={disabled}
                empty="运行定义里还没有可引用的参数。"
                onPick={place}
              />
            )}
          </section>
        </aside>
        <div className="oci-config-editor-column">
          <section className="oci-config-linked-files" aria-labelledby="oci-config-linked-title">
            <div className="oci-config-section-heading">
              <div>
                <Text strong id="oci-config-linked-title">
                  配置文件
                </Text>
                <Text type="secondary">选择文件后进入全屏工作台编辑。</Text>
              </div>
              <Tag>{files.length} 个</Tag>
            </div>
            <Button
              type="primary"
              block
              icon={<Plus size={16} />}
              disabled={disabled}
              onClick={beginCreate}
            >
              新建配置文件
            </Button>
            {files.length ? (
              <div className="oci-config-linked-list">
                {files.map((file, index) => (
                  <div
                    key={`${file.path}:${index}`}
                    className={
                      editingFile === index
                        ? 'oci-config-linked-file is-editing'
                        : 'oci-config-linked-file'
                    }
                  >
                    <button
                      type="button"
                      className="oci-config-linked-file-open"
                      aria-label={`编辑 ${file.path}`}
                      disabled={disabled}
                      onClick={() => openImmersive(index)}
                    >
                      <FileText size={18} aria-hidden="true" />
                      <span>
                        <Text strong ellipsis={{ tooltip: file.path }}>
                          {file.path}
                        </Text>
                        <Space size={6}>
                          <Tag>{sourceLabel(file)}</Tag>
                          <Text type="secondary">{formatFileSize(file.content)}</Text>
                        </Space>
                      </span>
                    </button>
                    <Space size={2} className="oci-config-linked-file-actions">
                      <Popconfirm
                        title="删除这个关联文件？"
                        okText="删除"
                        cancelText="取消"
                        onConfirm={() => removeFile(index)}
                      >
                        <Button
                          danger
                          type="text"
                          size="small"
                          className="oci-icon-action"
                          aria-label={`删除 ${file.path}`}
                          title={`删除 ${file.path}`}
                          icon={<Trash2 size={14} />}
                          disabled={disabled}
                        />
                      </Popconfirm>
                    </Space>
                  </div>
                ))}
              </div>
            ) : (
              <div className="oci-config-linked-empty">
                <FileText size={24} aria-hidden="true" />
                <Text type="secondary">还没有配置文件</Text>
              </div>
            )}
          </section>
          <Modal
            className="oci-config-create-modal"
            open={Boolean(createPhase)}
            title={createModalTitle(createPhase)}
            width={createModalWidth}
            footer={null}
            destroyOnHidden
            onCancel={closeCreate}
          >
            {createPhase === 'pick' ? (
              <div className="oci-config-source-cards is-stacked">
                <SourceCard
                  active={false}
                  icon={<Search size={22} />}
                  title="从镜像选择"
                  description="浏览镜像文件系统，按目录展开后选中文本配置。读取成功后才会打开编辑器。"
                  disabled={disabled}
                  onClick={() => chooseSource('image')}
                />
                <SourceCard
                  active={false}
                  icon={<UploadIcon size={22} />}
                  title="上传文件"
                  description="从本机选择 JSON、YAML、ENV、TOML、INI 或 TXT，检查格式和大小通过后才会打开编辑器。"
                  disabled={disabled}
                  onClick={() => chooseSource('upload')}
                />
                <SourceCard
                  active={false}
                  icon={<Keyboard size={22} />}
                  title="直接输入"
                  description="先选空白文件或大模型模板（.env、YAML、Kubernetes YAML、JSON），创建完成后才会打开编辑器。"
                  disabled={disabled}
                  onClick={() => chooseSource('direct')}
                />
              </div>
            ) : null}
            {createPhase === 'image' ? (
              <div className="oci-config-source-flow">
                <div className="oci-config-source-flow-heading">
                  <div>{rootImageDirectory ? <Tag>按目录加载</Tag> : null}</div>
                  <Space size={4}>
                    <Button
                      type="text"
                      size="small"
                      icon={<RefreshCw size={14} />}
                      loading={inventoryLoading}
                      disabled={!imageReference}
                      onClick={() => void refreshImageDirectories()}
                    >
                      刷新
                    </Button>
                    <Button type="link" size="small" onClick={backToSourcePick}>
                      返回
                    </Button>
                  </Space>
                </div>
                {!imageReference ? (
                  <Alert showIcon type="info" title="镜像解析完成后才能读取文件清单" />
                ) : inventoryError ? (
                  <Alert showIcon type="error" title={inventoryError} />
                ) : inventoryLoading && !rootImageDirectory ? (
                  <div className="oci-config-image-tree-state">
                    正在建立镜像目录索引，首次读取可能需要一点时间…
                  </div>
                ) : imageTree.length ? (
                  <Tree
                    key={`${imageReference}:${imageTreeRevision}`}
                    blockNode
                    showLine
                    height={360}
                    treeData={imageTree}
                    selectedKeys={openingImagePath ? [`file:${openingImagePath}`] : []}
                    loadData={async (node) => {
                      const key = String(node.key);
                      if (!key.startsWith('dir:')) return;
                      const directory = key.slice(4);
                      if (imageDirectories[directory]) return;
                      await loadImageDirectory(directory);
                    }}
                    onSelect={(keys) => {
                      const key = String(keys[0] ?? '');
                      if (key.startsWith('file:')) void openImageFile(key.slice(5));
                    }}
                  />
                ) : rootImageDirectory ? (
                  <div className="oci-config-image-tree-state">镜像文件系统为空</div>
                ) : null}
                {inventoryTruncated ? (
                  <Alert
                    showIcon
                    type="warning"
                    title="镜像文件较多，部分目录结果已按安全上限截断"
                  />
                ) : null}
              </div>
            ) : null}
            {createPhase === 'upload' ? (
              <div className="oci-config-source-flow">
                <div className="oci-config-source-flow-heading">
                  <span />
                  <Button type="link" size="small" onClick={backToSourcePick}>
                    返回
                  </Button>
                </div>
                <Upload.Dragger
                  accept=".json,.yaml,.yml,.env,.toml,.ini,.txt"
                  showUploadList={false}
                  disabled={disabled}
                  beforeUpload={async (file) => {
                    await uploadConfigFile(file);
                    return Upload.LIST_IGNORE;
                  }}
                >
                  <UploadIcon size={20} />
                  <Text strong>点击或拖入配置文件</Text>
                  <Text type="secondary">
                    支持 JSON、YAML、ENV、TOML、INI 和纯文本，最大 256KB。校验通过后才会打开编辑器。
                  </Text>
                </Upload.Dragger>
              </div>
            ) : null}
            {createPhase === 'direct' ? (
              <div className="oci-config-source-flow">
                <div className="oci-config-source-flow-heading">
                  <Text type="secondary">选择空白文件或模板，创建完成后才会打开编辑器。</Text>
                  <Button type="link" size="small" onClick={backToSourcePick}>
                    返回
                  </Button>
                </div>
                <div className="oci-config-source-cards is-stacked">
                  <SourceCard
                    active={false}
                    icon={<Keyboard size={22} />}
                    title="空白文件"
                    description="创建一个空的 YAML 配置，进入编辑器后再按需编写或套用模板。"
                    disabled={disabled}
                    onClick={() => addFile('', 'paste', nextDirectInputPath(manifest, files))}
                  />
                  {OCI_DIRECT_EDIT_TEMPLATES.map((template) => (
                    <SourceCard
                      key={template.id}
                      active={false}
                      icon={<FileText size={22} />}
                      title={template.label}
                      description={`用 ${template.fileName} 创建大模型配置，已填入 {{ .Values.model.* }}。`}
                      disabled={disabled}
                      onClick={() =>
                        addFile(
                          template.content,
                          'paste',
                          pathForOciDirectEditTemplate(
                            defaultInjectedFilePath(manifest, template.fileName),
                            template.fileName,
                            files.map((file) => file.path)
                          )
                        )
                      }
                    />
                  ))}
                </div>
              </div>
            ) : null}
          </Modal>
        </div>
      </div>
      {immersive && current ? (
        <div className="oci-config-immersive" role="dialog" aria-modal="true" aria-label="全屏编辑">
          <div className="oci-config-immersive-grid">
            <div className="oci-config-immersive-main">
              <div className="oci-config-immersive-bar">
                <div className="oci-config-immersive-title">
                  <span className="oci-config-immersive-file-icon">
                    <FileText size={18} aria-hidden="true" />
                  </span>
                  <div>
                    <Text strong>配置文件编辑器</Text>
                    <Text type="secondary">内容会随运行配置一起保存</Text>
                  </div>
                </div>
                <div className="oci-config-immersive-path">
                  <Text type="secondary">容器内写入路径</Text>
                  <Input
                    value={current.path}
                    disabled={disabled}
                    status={current.path.startsWith('/') ? undefined : 'error'}
                    aria-label="容器内写入路径"
                    onChange={(event) => updateCurrentPath(event.target.value)}
                  />
                </div>
                <Space size={8} className="oci-config-immersive-actions">
                  <Button
                    icon={previewing ? <Code2 size={15} /> : <Eye size={15} />}
                    aria-pressed={previewing}
                    onClick={() => setPreviewing((value) => !value)}
                  >
                    {previewing ? '返回编辑' : '预览'}
                  </Button>
                  <Button
                    type="primary"
                    icon={<Minimize2 size={15} />}
                    aria-label="退出全屏"
                    onClick={() => setImmersive(false)}
                  >
                    完成编辑
                  </Button>
                </Space>
              </div>
              <section className="oci-config-editor-panel oci-config-immersive-editor">
                <div className="oci-config-immersive-panel-heading">
                  <div>
                    <Text strong>{previewing ? '运行时预览' : '文件内容'}</Text>
                    <Tag variant="filled">
                      {previewing ? '变量已替换' : editorExtension(current.path).toUpperCase()}
                    </Tag>
                  </div>
                  <Text type="secondary">
                    {previewing
                      ? '仅用于检查最终内容，不会修改原文件'
                      : '支持使用右侧变量定义插入运行时值'}
                  </Text>
                </div>
                <div className="oci-config-monaco-shell">
                  <div
                    className={
                      previewing
                        ? 'oci-config-monaco-host oci-config-monaco-hidden'
                        : 'oci-config-monaco-host'
                    }
                  >
                    <Editor
                      beforeMount={beforeEditorMount}
                      onMount={(editor) => {
                        editorRef.current = editor;
                        editor.focus();
                      }}
                      height="100%"
                      language={editorLanguage(current.path)}
                      path={`oci-immersive-config-${editingFile}.${editorExtension(current.path)}`}
                      value={current.content}
                      onChange={updateCurrentContent}
                      options={{
                        automaticLayout: true,
                        ariaLabel: '运行时注入配置编辑器',
                        bracketPairColorization: { enabled: true },
                        fontSize: 14,
                        lineHeight: 22,
                        folding: true,
                        glyphMargin: false,
                        lineDecorationsWidth: 8,
                        lineNumbers: 'on',
                        lineNumbersMinChars: 3,
                        minimap: { enabled: false },
                        overviewRulerBorder: false,
                        padding: { top: 14, bottom: 14 },
                        readOnly: disabled,
                        renderLineHighlight: 'line',
                        renderValidationDecorations: 'on',
                        scrollBeyondLastLine: false,
                        stickyScroll: { enabled: false },
                        tabSize: 2,
                        wordWrap: 'on'
                      }}
                    />
                  </div>
                  {previewing ? (
                    <pre
                      className="oci-config-data-preview oci-config-immersive-preview"
                      aria-label="配置数据预览"
                    >
                      {renderedPreview}
                    </pre>
                  ) : null}
                </div>
              </section>
            </div>
            <aside className="oci-config-immersive-shelf" aria-label="可插入变量">
              <div className="oci-config-immersive-shelf-heading">
                <div>
                  <Text strong>可插入变量</Text>
                  <Text type="secondary">点击变量定义，将它写入当前光标位置。</Text>
                </div>
                <Button
                  size="small"
                  icon={<Plus size={14} />}
                  disabled={disabled}
                  onClick={() => setVariableModalOpen(true)}
                >
                  新增变量
                </Button>
              </div>
              <section className="oci-config-variable-block">
                <Text strong>系统变量</Text>
                <VariableGroup
                  insertOnly
                  rows={[
                    {
                      key: OCI_VALUE_KEYS.modelBaseUrl,
                      value: samples[OCI_VALUE_KEYS.modelBaseUrl],
                      description: '模型 BaseURL'
                    },
                    {
                      key: OCI_VALUE_KEYS.modelApiKey,
                      value: '••••••••',
                      description: '模型访问凭证'
                    },
                    {
                      key: OCI_VALUE_KEYS.modelName,
                      value: samples[OCI_VALUE_KEYS.modelName],
                      description: '默认模型名'
                    }
                  ]}
                  available
                  disabled={disabled}
                  onPick={place}
                />
              </section>
              {customVariables.length ? (
                <section className="oci-config-variable-block">
                  <Text strong>自定义变量</Text>
                  <table className="oci-config-variable-table">
                    <thead>
                      <tr>
                        <th>变量定义</th>
                        <th>变量名</th>
                      </tr>
                    </thead>
                    <tbody>
                      {customVariables.map((variable) => {
                        const token = placeholderFor(`env.${variable.name}`);
                        return (
                          <tr key={variable.name}>
                            <td>
                              <OciVariableInsertButton
                                token={token}
                                available
                                disabled={disabled}
                                onPick={placeToken}
                              />
                            </td>
                            <td>
                              <div className="oci-runtime-variable-name">{variable.name}</div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </section>
              ) : null}
              <section className="oci-config-variable-block">
                <Text strong>技能与插件</Text>
                <VariableGroup
                  insertOnly
                  rows={[
                    {
                      key: OCI_VALUE_KEYS.plugins,
                      value: '',
                      description: '插件'
                    },
                    {
                      key: OCI_VALUE_KEYS.skills,
                      value: '',
                      description: '技能'
                    }
                  ]}
                  available
                  disabled={disabled}
                  onPick={place}
                />
              </section>
              <section className="oci-config-variable-block">
                <Text strong>运行定义</Text>
                {renderRuntimeDefinition ? (
                  renderRuntimeDefinition({
                    available: true,
                    compact: true,
                    onPickDefinition: placeToken
                  })
                ) : (
                  <VariableGroup
                    insertOnly
                    rows={agentValues.map((item) => ({
                      key: item.key,
                      value: item.sample,
                      description: item.label
                    }))}
                    available
                    disabled={disabled}
                    empty="运行定义里还没有可引用的参数。"
                    onPick={place}
                  />
                )}
              </section>
            </aside>
          </div>
        </div>
      ) : null}
      <Modal
        open={variableModalOpen}
        title="新增变量"
        okText="新增并可插入"
        cancelText="取消"
        zIndex={1200}
        destroyOnHidden
        onOk={addCustomVariable}
        onCancel={() => {
          setVariableModalOpen(false);
          setVariableName('');
          setVariableValue('');
        }}
      >
        <div className="oci-config-variable-form">
          <label htmlFor="oci-config-variable-name">变量名</label>
          <Input
            id="oci-config-variable-name"
            aria-label="新增变量名称"
            autoFocus
            value={variableName}
            placeholder="例如 API_ENDPOINT"
            onChange={(event) => setVariableName(event.target.value.toUpperCase())}
            onPressEnter={addCustomVariable}
          />
          <Text type="secondary">
            新增后可通过 env.{variableName.trim().toUpperCase() || 'VARIABLE_NAME'} 引用。
          </Text>
          <label htmlFor="oci-config-variable-value">变量值</label>
          <Input.TextArea
            id="oci-config-variable-value"
            aria-label="新增变量值"
            value={variableValue}
            placeholder="输入运行时写入容器的值"
            autoSize={{ minRows: 3, maxRows: 6 }}
            onChange={(event) => setVariableValue(event.target.value)}
          />
        </div>
      </Modal>
    </div>
  );
}

function SourceCard({
  active,
  icon,
  title,
  description,
  disabled,
  onClick
}: {
  active: boolean;
  icon: ReactNode;
  title: string;
  description: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className={active ? 'oci-config-source-card is-active' : 'oci-config-source-card'}
      disabled={disabled}
      onClick={onClick}
    >
      <span className="oci-config-source-card-icon">{icon}</span>
      <span>
        <strong>{title}</strong>
        <small>{description}</small>
      </span>
    </button>
  );
}

interface ImageFileTreeNode {
  key: string;
  title: ReactNode;
  selectable?: boolean;
  disabled?: boolean;
  isLeaf?: boolean;
  children?: ImageFileTreeNode[];
}

function buildImageFileTree(
  directory: string,
  directories: Record<string, SandboxRuntimePackageImageFileEntry[]>
): ImageFileTreeNode[] {
  return (directories[directory] ?? []).map((entry) => {
    if (entry.kind === 'directory') {
      const loadedChildren = directories[entry.path];
      return {
        key: `dir:${entry.path}`,
        title: (
          <span className="oci-config-image-tree-label">
            <Folder size={14} />
            <span>{entry.name}</span>
          </span>
        ),
        selectable: false,
        isLeaf: false,
        ...(loadedChildren ? { children: buildImageFileTree(entry.path, directories) } : {})
      };
    }
    return {
      key: `file:${entry.path}`,
      disabled: !entry.editable,
      isLeaf: true,
      title: (
        <span className="oci-config-image-tree-file">
          <span className="oci-config-image-tree-label">
            <FileText size={14} />
            <span>{entry.name}</span>
          </span>
          <span>
            <Text type="secondary">{formatBytes(entry.sizeBytes)}</Text>
            {!entry.editable ? <Tag>文件过大</Tag> : null}
          </span>
        </span>
      )
    };
  });
}

function VariableGroup({
  rows,
  available,
  disabled,
  empty,
  hideHeader,
  insertOnly,
  onPick
}: {
  rows: Array<{
    key: OciValueKey;
    value: ReactNode;
    description: string;
    control?: ReactNode;
    actions?: ReactNode;
  }>;
  available: boolean;
  disabled?: boolean;
  empty?: string;
  hideHeader?: boolean;
  insertOnly?: boolean;
  onPick: (key: OciValueKey) => void;
}) {
  return (
    <div className="oci-config-variable-group">
      {rows.length ? (
        <table className="oci-config-variable-table">
          {hideHeader ? null : (
            <thead>
              <tr>
                <th>变量定义</th>
                <th>变量名</th>
                {insertOnly ? null : <th>变量值</th>}
              </tr>
            </thead>
          )}
          <tbody>
            {rows.map((row) => (
              <tr key={row.key}>
                <td>
                  <OciVariableInsertButton
                    token={placeholderFor(row.key)}
                    available={available}
                    disabled={disabled}
                    onPick={() => onPick(row.key)}
                  />
                </td>
                {hideHeader && !insertOnly ? null : (
                  <td>
                    <div className="oci-runtime-variable-label">
                      <div className="oci-runtime-variable-name">{row.description}</div>
                    </div>
                  </td>
                )}
                {insertOnly ? null : (
                  <td>
                    {row.control ? (
                      <div
                        className="oci-config-variable-control"
                        onClick={(event) => event.stopPropagation()}
                        onKeyDown={(event) => event.stopPropagation()}
                      >
                        {row.control}
                      </div>
                    ) : typeof row.value === 'string' ? (
                      <code>{row.value}</code>
                    ) : (
                      row.value
                    )}
                  </td>
                )}
                {hideHeader && !insertOnly ? (
                  <td className="oci-config-variable-actions">{row.actions}</td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <Text type="secondary">{empty}</Text>
      )}
    </div>
  );
}

function deploymentFileName(path: string) {
  return path.split('/').at(-1) ?? '';
}

function sourceLabel(file: OciInjectedFileDraft) {
  if (DEFAULT_DEPLOYMENT_FILES.some(({ fileName }) => fileName === deploymentFileName(file.path))) {
    return '自动生成';
  }
  if (file.source === 'image') return '镜像文件';
  if (file.source === 'upload') return '上传文件';
  return '直接输入';
}

function createModalTitle(phase?: CreatePhase) {
  if (phase === 'image') return '从镜像选择';
  if (phase === 'upload') return '上传文件';
  if (phase === 'direct') return '直接输入';
  return '新建配置文件';
}

function nextDirectInputPath(
  manifest: SandboxPackageManifest,
  files: OciInjectedFileDraft[]
): string {
  const first = defaultInjectedFilePath(manifest);
  if (!files.some((file) => file.path === first)) return first;
  const extensionIndex = first.lastIndexOf('.');
  const stem = extensionIndex > first.lastIndexOf('/') ? first.slice(0, extensionIndex) : first;
  const extension = extensionIndex > first.lastIndexOf('/') ? first.slice(extensionIndex) : '';
  let sequence = 2;
  while (files.some((file) => file.path === `${stem}-${sequence}${extension}`)) sequence += 1;
  return `${stem}-${sequence}${extension}`;
}

function formatFileSize(content: string): string {
  const bytes = new TextEncoder().encode(content).length;
  return formatBytes(bytes);
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function editorLanguage(path?: string) {
  const extension = editorExtension(path);
  if (extension === 'json') return 'json';
  if (extension === 'yaml' || extension === 'yml') return 'yaml';
  if (extension === 'ini') return 'ini';
  return 'plaintext';
}

function editorExtension(path?: string) {
  const fileName = path?.split('/').pop() ?? '';
  const extension = fileName.includes('.') ? fileName.split('.').pop()?.toLowerCase() : undefined;
  return extension || 'txt';
}
