import { localizedAsset } from '@keeco/contracts';
import { ConfirmActionButton } from '@keeco/components/basic/ConfirmActionButton';
import { SaveButton } from '@keeco/components/basic/Controls';
import Ajv, { type ErrorObject } from 'ajv';
import {
  Alert,
  Button,
  Input,
  InputNumber,
  Select,
  Space,
  Switch,
  Typography
} from '@keeco/components/basic';
import { Code2, Plus, Save, Trash2 } from 'lucide-react';
import {
  Fragment,
  forwardRef,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type ReactNode
} from 'react';
import type {
  SandboxPackageManifest,
  SandboxRuntimePackageDraft,
  SandboxRuntimePackageImageInspection
} from '@keeco/shared/api';
import { placeholderFor } from '@keeco/shared/authoring/agentWorkflow/model/ociConfigInjection';
import { OciVariableInsertButton } from './OciVariableInsertButton';
import {
  applyRuntimeDefinition,
  normalizeResourceProfileChange,
  runtimeDefinitionFromManifest,
  runtimeDefinitionSchema,
  type RuntimeDefinitionValues,
  type RuntimeEnvironmentEntry,
  type RuntimeOperatorConfigEntry
} from '@keeco/shared/authoring/agentWorkflow/model/runtimeDefinition';
import {
  type OciDeploymentConfiguration,
  type OciDeploymentTarget,
  type OciSandboxProvider
} from '@keeco/shared/authoring/agentWorkflow/model/ociStudioConfiguration';
import { RUNTIME_RESOURCE_PROFILES } from '@keeco/shared/authoring/agentWorkflow/model/runtimeRequirementProfiles';
import { OciStudioStepLayout } from './OciStudioStepLayout';

const DEFAULT_DEPLOYMENT: OciDeploymentConfiguration = {
  deploymentTarget: 'docker',
  sandboxProvider: 'docker'
};

export interface OciRuntimeDefinitionEditorHandle {
  submit: () => Promise<void>;
  addEnvironmentVariable: (variable: RuntimeEnvironmentEntry) => void;
}

interface OciRuntimeDefinitionEditorProps {
  draft: SandboxRuntimePackageDraft;
  inspection?: SandboxRuntimePackageImageInspection;
  deployment?: Partial<OciDeploymentConfiguration>;
  embedded?: boolean;
  pending?: boolean;
  error?: string;
  pickAvailable?: boolean;
  hideValues?: boolean;
  onBack?: () => void;
  onChange?: (
    manifest: SandboxPackageManifest,
    deployment: OciDeploymentConfiguration,
    dirty: boolean
  ) => void;
  onPickDefinition?: (token: string) => void;
  onSave?: (
    manifest: SandboxPackageManifest,
    deployment: OciDeploymentConfiguration
  ) => Promise<void>;
}

interface DefinitionRow {
  key: string;
  definition: string;
  name: ReactNode;
  control: ReactNode;
  description: ReactNode;
  hidden?: boolean;
}

interface DefinitionGroup {
  title: string;
  rows: DefinitionRow[];
  footer?: ReactNode;
}

const enumLabels: Record<string, string> = {
  http: 'HTTP',
  tcp: 'TCP',
  none: '不持久化',
  persistent: '持久化',
  lightweight: '轻量型',
  standard: '标准型',
  compute: '计算型',
  custom: '自定义',
  strong: '强隔离',
  compatible: '兼容模式',
  string: '文本',
  number: '数字',
  bool: '布尔值'
};

function agentPlaceholder(path: string) {
  return placeholderFor(`agent.${path}`);
}

function formatAjvError(error: ErrorObject) {
  const fieldKey = error.instancePath.split('/').filter(Boolean).at(-1) ?? '';
  const fieldLabels: Record<string, string> = {
    arguments: '启动参数',
    capacityMB: '容量',
    containerPort: '服务端口',
    cpuUnits: 'CPU',
    entrypoint: 'Entrypoint',
    ephemeralStorageMB: '临时存储',
    memoryMB: '内存',
    mountPath: '数据目录',
    pidsLimit: '进程数上限',
    readinessPath: '探测路径',
    shmSizeMB: '共享内存',
    startupGraceSeconds: '启动宽限',
    stopDeadlineSeconds: '停止宽限',
    webSocketPath: 'WebSocket 路径',
    workingDirectory: '工作目录'
  };
  const field = fieldLabels[fieldKey] ?? '运行定义';
  const limit = error.params.limit;
  const messages: Record<string, string> = {
    additionalProperties: '包含未知字段',
    enum: '选项无效',
    maximum: `不得大于 ${String(limit)}`,
    minimum: `不得小于 ${String(limit)}`,
    pattern: '格式不正确',
    required: '必填',
    type: '类型不正确'
  };
  return `${field}：${messages[error.keyword] ?? '配置不正确'}`;
}

export const OciRuntimeDefinitionEditor = forwardRef<
  OciRuntimeDefinitionEditorHandle,
  OciRuntimeDefinitionEditorProps
>(function OciRuntimeDefinitionEditor(
  {
    deployment: deploymentProp,
    draft,
    embedded,
    error,
    hideValues,
    inspection,
    onBack,
    onChange,
    onPickDefinition,
    onSave,
    pending,
    pickAvailable = true
  },
  ref
) {
  const ajv = useMemo(() => new Ajv({ allErrors: true, strict: false }), []);
  const validate = useMemo(() => ajv.compile(runtimeDefinitionSchema), [ajv]);
  const baselineValues = useMemo(
    () => runtimeDefinitionFromManifest(draft.manifest),
    [draft.digest, draft.manifest]
  );
  const baselineDeployment = useMemo<OciDeploymentConfiguration>(
    () => ({
      deploymentTarget: deploymentProp?.deploymentTarget ?? DEFAULT_DEPLOYMENT.deploymentTarget,
      sandboxProvider: deploymentProp?.sandboxProvider ?? DEFAULT_DEPLOYMENT.sandboxProvider
    }),
    [deploymentProp?.deploymentTarget, deploymentProp?.sandboxProvider]
  );
  const baselineFingerprint = useMemo(
    () => JSON.stringify({ values: baselineValues, deployment: baselineDeployment }),
    [baselineDeployment, baselineValues]
  );
  const [values, setValues] = useState<RuntimeDefinitionValues>(baselineValues);
  const [deployment, setDeployment] = useState<OciDeploymentConfiguration>(baselineDeployment);
  const [errors, setErrors] = useState<ErrorObject[]>([]);
  const [dirty, setDirty] = useState(false);
  const agentName =
    localizedAsset(draft.manifest.metadata, 'zh-CN').name.trim() || draft.packageKey;
  const persistent = values.storage.persistence === 'persistent';

  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  useEffect(() => {
    setValues(baselineValues);
    setDeployment(baselineDeployment);
    setErrors([]);
    setDirty(false);
    onChangeRef.current?.(
      applyRuntimeDefinition(draft.manifest, baselineValues),
      baselineDeployment,
      false
    );
  }, [baselineDeployment, baselineValues, draft.manifest]);

  function isDirty(
    nextValues: RuntimeDefinitionValues,
    nextDeployment: OciDeploymentConfiguration
  ) {
    return (
      JSON.stringify({ values: nextValues, deployment: nextDeployment }) !== baselineFingerprint
    );
  }

  function emit(
    nextValues: RuntimeDefinitionValues,
    nextDeployment: OciDeploymentConfiguration,
    nextDirty: boolean
  ) {
    onChangeRef.current?.(
      applyRuntimeDefinition(draft.manifest, nextValues),
      nextDeployment,
      nextDirty
    );
  }

  function markDirty(
    nextValues: RuntimeDefinitionValues,
    nextDeployment: OciDeploymentConfiguration
  ) {
    const nextDirty = isDirty(nextValues, nextDeployment);
    setDirty(nextDirty);
    emit(nextValues, nextDeployment, nextDirty);
  }

  function commit(next: RuntimeDefinitionValues) {
    const normalized = normalizeResourceProfileChange(values, next);
    setValues(normalized);
    setErrors([]);
    markDirty(normalized, deployment);
  }

  function commitDeployment(next: OciDeploymentConfiguration) {
    setDeployment(next);
    setErrors([]);
    markDirty(values, next);
  }

  const submit = async () => {
    if (!validate(values)) {
      setErrors(validate.errors ?? []);
      return;
    }
    if (!onSave) return;
    await onSave(applyRuntimeDefinition(draft.manifest, values), deployment);
    setDirty(false);
    emit(values, deployment, false);
  };

  useImperativeHandle(ref, () => ({
    submit,
    addEnvironmentVariable(variable) {
      commit({
        ...values,
        environment: [...values.environment, variable]
      });
    }
  }));

  const groups: DefinitionGroup[] = [
    {
      title: '镜像',
      rows: [
        {
          key: 'image',
          definition: agentPlaceholder('image'),
          name: '固定镜像',
          control: (
            <Typography.Text copyable ellipsis>
              {draft.manifest.spec.image.ref}
            </Typography.Text>
          ),
          description: '选择镜像步骤已固定的摘要'
        },
        {
          key: 'image-entrypoint',
          definition: agentPlaceholder('imageEntrypoint'),
          name: '镜像 Entrypoint',
          control: <code>{inspection?.config.entrypoint.join(' ') || '未声明'}</code>,
          description: '镜像自带的启动命令'
        },
        {
          key: 'image-cmd',
          definition: agentPlaceholder('imageCmd'),
          name: '镜像 Cmd',
          control: <code>{inspection?.config.cmd.join(' ') || '未声明'}</code>,
          description: '镜像自带的默认参数'
        }
      ]
    },
    {
      title: '基础参数',
      rows: [
        {
          key: 'agent-port',
          definition: agentPlaceholder('port'),
          name: '服务端口',
          control: (
            <InputNumber
              aria-label="服务端口"
              className="oci-runtime-definition-number"
              min={1}
              max={65535}
              precision={0}
              value={values.service.containerPort}
              onChange={(value) =>
                commit({
                  ...values,
                  service: { ...values.service, containerPort: Number(value) || 1 }
                })
              }
            />
          ),
          description: '配置步骤可引用的服务端口'
        },
        {
          key: 'agent-workdir',
          definition: agentPlaceholder('workDir'),
          name: '工作目录',
          control: (
            <Input
              aria-label="工作目录"
              value={values.process.workingDirectory}
              placeholder="/workspace"
              onChange={(event) =>
                commit({
                  ...values,
                  process: { ...values.process, workingDirectory: event.target.value }
                })
              }
            />
          ),
          description: '配置步骤可引用的工作目录'
        },
        {
          key: 'agent-datadir',
          definition: agentPlaceholder('dataDir'),
          name: '数据目录',
          control: (
            <Input
              aria-label="数据目录"
              value={values.storage.mountPath}
              disabled={!persistent}
              placeholder="/data"
              onChange={(event) =>
                commit({
                  ...values,
                  storage: { ...values.storage, mountPath: event.target.value }
                })
              }
            />
          ),
          description: persistent ? '配置步骤可引用的数据目录' : '开启持久化后才会注入'
        },
        {
          key: 'agent-name',
          definition: agentPlaceholder('name'),
          name: '智能体名称',
          control: <code>{agentName}</code>,
          description: '来自选择镜像步骤'
        }
      ]
    },
    {
      title: '启动方式',
      rows: [
        {
          key: 'use-image-defaults',
          definition: agentPlaceholder('useImageDefaults'),
          name: '使用镜像默认启动方式',
          control: (
            <Switch
              aria-label="使用镜像默认启动方式"
              checked={values.process.useImageDefaults}
              checkedChildren="开启"
              unCheckedChildren="关闭"
              onChange={(useImageDefaults) =>
                commit({
                  ...values,
                  process: { ...values.process, useImageDefaults }
                })
              }
            />
          ),
          description: '优先使用镜像声明的 Entrypoint 和 Cmd'
        },
        {
          key: 'entrypoint',
          definition: agentPlaceholder('entrypoint'),
          name: 'Entrypoint',
          hidden: values.process.useImageDefaults,
          control: (
            <Input.TextArea
              aria-label="Entrypoint"
              rows={3}
              value={values.process.entrypoint}
              placeholder="每行一个参数"
              onChange={(event) =>
                commit({
                  ...values,
                  process: { ...values.process, entrypoint: event.target.value }
                })
              }
            />
          ),
          description: '覆盖镜像 Entrypoint'
        },
        {
          key: 'arguments',
          definition: agentPlaceholder('arguments'),
          name: '启动参数',
          hidden: values.process.useImageDefaults,
          control: (
            <Input.TextArea
              aria-label="启动参数"
              rows={3}
              value={values.process.arguments}
              placeholder="每行一个参数"
              onChange={(event) =>
                commit({
                  ...values,
                  process: { ...values.process, arguments: event.target.value }
                })
              }
            />
          ),
          description: '覆盖镜像 Cmd'
        }
      ]
    },
    {
      title: '服务入口',
      rows: [
        {
          key: 'protocol',
          definition: agentPlaceholder('protocol'),
          name: '服务协议',
          control: (
            <Select
              aria-label="服务协议"
              className="oci-runtime-definition-select"
              value={values.service.protocol}
              options={['http', 'tcp'].map((value) => ({
                value,
                label: enumLabels[value]
              }))}
              onChange={(protocol) =>
                commit({ ...values, service: { ...values.service, protocol } })
              }
            />
          ),
          description: '容器对外协议'
        },
        {
          key: 'websocket',
          definition: agentPlaceholder('webSocket'),
          name: '支持 WebSocket',
          control: (
            <Switch
              aria-label="支持 WebSocket"
              checked={values.service.webSocket}
              checkedChildren="开启"
              unCheckedChildren="关闭"
              onChange={(webSocket) =>
                commit({ ...values, service: { ...values.service, webSocket } })
              }
            />
          ),
          description: '是否暴露 WebSocket 通道'
        },
        {
          key: 'websocket-path',
          definition: agentPlaceholder('webSocketPath'),
          name: 'WebSocket 路径',
          hidden: !values.service.webSocket,
          control: (
            <Input
              aria-label="WebSocket 路径"
              value={values.service.webSocketPath}
              onChange={(event) =>
                commit({
                  ...values,
                  service: { ...values.service, webSocketPath: event.target.value }
                })
              }
            />
          ),
          description: 'WebSocket 入口路径'
        },
        {
          key: 'readiness-kind',
          definition: agentPlaceholder('readinessKind'),
          name: '就绪探测',
          control: (
            <Select
              aria-label="就绪探测"
              className="oci-runtime-definition-select"
              value={values.service.readinessKind}
              options={['http', 'tcp'].map((value) => ({
                value,
                label: enumLabels[value]
              }))}
              onChange={(readinessKind) =>
                commit({ ...values, service: { ...values.service, readinessKind } })
              }
            />
          ),
          description: '判断容器是否可接流量'
        },
        {
          key: 'readiness-path',
          definition: agentPlaceholder('readinessPath'),
          name: '探测路径',
          hidden: values.service.readinessKind !== 'http',
          control: (
            <Input
              aria-label="探测路径"
              value={values.service.readinessPath}
              onChange={(event) =>
                commit({
                  ...values,
                  service: { ...values.service, readinessPath: event.target.value }
                })
              }
            />
          ),
          description: 'HTTP 就绪检查路径'
        }
      ]
    },
    {
      title: '数据目录',
      rows: [
        {
          key: 'persistence',
          definition: agentPlaceholder('persistence'),
          name: '数据策略',
          control: (
            <Select
              aria-label="数据策略"
              className="oci-runtime-definition-select"
              value={values.storage.persistence}
              options={['none', 'persistent'].map((value) => ({
                value,
                label: enumLabels[value]
              }))}
              onChange={(persistence) =>
                commit({ ...values, storage: { ...values.storage, persistence } })
              }
            />
          ),
          description: '是否保留可写数据卷'
        },
        {
          key: 'capacity',
          definition: agentPlaceholder('capacityMB'),
          name: '容量（MB）',
          hidden: !persistent,
          control: (
            <InputNumber
              aria-label="容量"
              className="oci-runtime-definition-number"
              min={128}
              max={1048576}
              precision={0}
              value={values.storage.capacityMB}
              onChange={(value) =>
                commit({
                  ...values,
                  storage: { ...values.storage, capacityMB: Number(value) || 128 }
                })
              }
            />
          ),
          description: '持久卷大小'
        },
        {
          key: 'initial-directories',
          definition: agentPlaceholder('initialDirectories'),
          name: '初始化目录',
          hidden: !persistent,
          control: (
            <Input.TextArea
              aria-label="初始化目录"
              rows={3}
              value={values.storage.initialDirectories.join('\n')}
              placeholder="每行一个绝对路径"
              onChange={(event) =>
                commit({
                  ...values,
                  storage: {
                    ...values.storage,
                    initialDirectories: event.target.value.split(/\r?\n/)
                  }
                })
              }
            />
          ),
          description: '启动时确保存在的子目录'
        }
      ]
    },
    {
      title: '资源与安全',
      rows: [
        {
          key: 'resource-profile',
          definition: agentPlaceholder('resourceProfile'),
          name: '资源规格',
          control: (
            <Select
              aria-label="资源规格"
              className="oci-runtime-definition-select"
              value={values.resources.profile}
              options={[
                ...RUNTIME_RESOURCE_PROFILES.map((profile) => ({
                  value: profile.key,
                  label: profile.label
                })),
                { value: 'custom', label: enumLabels.custom }
              ]}
              onChange={(profile) =>
                commit({ ...values, resources: { ...values.resources, profile } })
              }
            />
          ),
          description: '预设会改写 CPU、内存等限额'
        },
        {
          key: 'cpu',
          definition: agentPlaceholder('cpuUnits'),
          name: 'CPU',
          control: (
            <InputNumber
              aria-label="CPU"
              className="oci-runtime-definition-number"
              min={1}
              max={64}
              precision={0}
              value={values.resources.cpuUnits}
              onChange={(value) =>
                commit({
                  ...values,
                  resources: { ...values.resources, cpuUnits: Number(value) || 1 }
                })
              }
            />
          ),
          description: 'CPU 份额'
        },
        {
          key: 'memory',
          definition: agentPlaceholder('memoryMB'),
          name: '内存（MB）',
          control: (
            <InputNumber
              aria-label="内存"
              className="oci-runtime-definition-number"
              min={128}
              max={524288}
              precision={0}
              value={values.resources.memoryMB}
              onChange={(value) =>
                commit({
                  ...values,
                  resources: { ...values.resources, memoryMB: Number(value) || 128 }
                })
              }
            />
          ),
          description: '内存上限'
        },
        {
          key: 'pids',
          definition: agentPlaceholder('pidsLimit'),
          name: '进程数上限',
          control: (
            <InputNumber
              aria-label="进程数上限"
              className="oci-runtime-definition-number"
              min={16}
              max={1048576}
              precision={0}
              value={values.resources.pidsLimit}
              onChange={(value) =>
                commit({
                  ...values,
                  resources: { ...values.resources, pidsLimit: Number(value) || 16 }
                })
              }
            />
          ),
          description: '容器内进程数'
        },
        {
          key: 'ephemeral',
          definition: agentPlaceholder('ephemeralStorageMB'),
          name: '临时存储（MB）',
          control: (
            <InputNumber
              aria-label="临时存储"
              className="oci-runtime-definition-number"
              min={128}
              max={1048576}
              precision={0}
              value={values.resources.ephemeralStorageMB}
              onChange={(value) =>
                commit({
                  ...values,
                  resources: { ...values.resources, ephemeralStorageMB: Number(value) || 128 }
                })
              }
            />
          ),
          description: '临时磁盘'
        },
        {
          key: 'shm',
          definition: agentPlaceholder('shmSizeMB'),
          name: '共享内存（MB）',
          control: (
            <InputNumber
              aria-label="共享内存"
              className="oci-runtime-definition-number"
              min={0}
              max={262144}
              precision={0}
              value={values.resources.shmSizeMB}
              onChange={(value) =>
                commit({
                  ...values,
                  resources: { ...values.resources, shmSizeMB: Number(value) || 0 }
                })
              }
            />
          ),
          description: '可选 /dev/shm 大小'
        },
        {
          key: 'isolation',
          definition: agentPlaceholder('isolation'),
          name: '安全模板',
          control: (
            <Select
              aria-label="安全模板"
              className="oci-runtime-definition-select"
              value={values.isolation.profile}
              options={['standard', 'strong', 'compatible'].map((value) => ({
                value,
                label: enumLabels[value]
              }))}
              onChange={(profile) => commit({ ...values, isolation: { profile } })}
            />
          ),
          description: '隔离强度'
        }
      ]
    },
    {
      title: '部署',
      rows: [
        {
          key: 'deployment-target',
          definition: agentPlaceholder('deploymentTarget'),
          name: '部署环境',
          control: (
            <Select<OciDeploymentTarget>
              aria-label="部署环境"
              className="oci-runtime-definition-select"
              value={deployment.deploymentTarget}
              options={[
                { value: 'docker', label: 'Docker' },
                { value: 'kubernetes', label: 'Kubernetes' }
              ]}
              onChange={(deploymentTarget) => commitDeployment({ ...deployment, deploymentTarget })}
            />
          ),
          description: '镜像落地的运行环境'
        },
        {
          key: 'sandbox-provider',
          definition: agentPlaceholder('sandboxProvider'),
          name: '沙箱环境',
          control: (
            <Select<OciSandboxProvider>
              aria-label="沙箱环境"
              className="oci-runtime-definition-select"
              value={deployment.sandboxProvider}
              options={[
                { value: 'docker', label: 'Docker 沙箱' },
                { value: 'opensandbox', label: 'OpenSandbox' }
              ]}
              onChange={(sandboxProvider) => commitDeployment({ ...deployment, sandboxProvider })}
            />
          ),
          description: '容器隔离方式'
        }
      ]
    },
    {
      title: '生命周期',
      rows: [
        {
          key: 'startup',
          definition: agentPlaceholder('startupGraceSeconds'),
          name: '最长启动时间（秒）',
          control: (
            <InputNumber
              aria-label="最长启动时间"
              className="oci-runtime-definition-number"
              min={1}
              max={3600}
              precision={0}
              value={values.lifecycle.startupGraceSeconds}
              onChange={(value) =>
                commit({
                  ...values,
                  lifecycle: { ...values.lifecycle, startupGraceSeconds: Number(value) || 1 }
                })
              }
            />
          ),
          description: '启动宽限'
        },
        {
          key: 'stop',
          definition: agentPlaceholder('stopDeadlineSeconds'),
          name: '停止等待时间（秒）',
          control: (
            <InputNumber
              aria-label="停止等待时间"
              className="oci-runtime-definition-number"
              min={1}
              max={3600}
              precision={0}
              value={values.lifecycle.stopDeadlineSeconds}
              onChange={(value) =>
                commit({
                  ...values,
                  lifecycle: { ...values.lifecycle, stopDeadlineSeconds: Number(value) || 1 }
                })
              }
            />
          ),
          description: '停止宽限'
        },
        {
          key: 'preserve',
          definition: agentPlaceholder('preserveData'),
          name: '保留数据',
          control: (
            <Switch
              aria-label="保留数据"
              checked={values.lifecycle.preserveData}
              checkedChildren="开启"
              unCheckedChildren="关闭"
              onChange={(preserveData) =>
                commit({ ...values, lifecycle: { ...values.lifecycle, preserveData } })
              }
            />
          ),
          description: '升级、替换和回滚时保留数据'
        }
      ]
    },
    {
      title: '环境变量',
      rows: values.environment.map((entry, index) => ({
        key: `env-${index}`,
        definition: placeholderFor(entry.name ? `env.${entry.name}` : 'env.NAME'),
        name: (
          <Input
            aria-label={`环境变量 ${index + 1} 名称`}
            value={entry.name}
            placeholder="VARIABLE_NAME"
            onChange={(event) =>
              commit({
                ...values,
                environment: values.environment.map((item, itemIndex) =>
                  itemIndex === index ? { ...item, name: event.target.value.toUpperCase() } : item
                )
              })
            }
          />
        ),
        control: (
          <Space.Compact className="oci-runtime-variable-pair">
            <Input
              aria-label={`环境变量 ${index + 1} 值`}
              value={entry.value}
              placeholder="变量值"
              onChange={(event) =>
                commit({
                  ...values,
                  environment: values.environment.map((item, itemIndex) =>
                    itemIndex === index ? { ...item, value: event.target.value } : item
                  )
                })
              }
            />
            <ConfirmActionButton
              type="text"
              aria-label={`删除环境变量 ${index + 1}`}
              icon={<Trash2 size={15} />}
              onConfirm={() =>
                commit({
                  ...values,
                  environment: values.environment.filter((_, itemIndex) => itemIndex !== index)
                })
              }
            />
          </Space.Compact>
        ),
        description: '写入容器环境变量'
      })),
      footer: (
        <Button
          type="dashed"
          icon={<Plus size={15} />}
          onClick={() =>
            commit({
              ...values,
              environment: [...values.environment, { name: '', value: '' }]
            })
          }
        >
          添加环境变量
        </Button>
      )
    },
    {
      title: '安装参数',
      rows: values.operatorConfig.map((entry, index) => ({
        key: `op-${index}`,
        definition: placeholderFor(entry.name ? `config.${entry.name}` : 'config.NAME'),
        name: (
          <Input
            aria-label={`安装参数 ${index + 1} 名称`}
            value={entry.name}
            placeholder="CONFIG_NAME"
            onChange={(event) =>
              commit({
                ...values,
                operatorConfig: patchOperator(values.operatorConfig, index, {
                  name: event.target.value.toUpperCase()
                })
              })
            }
          />
        ),
        control: (
          <Space wrap size={8} className="oci-runtime-variable-cluster">
            <Select
              aria-label={`安装参数 ${index + 1} 类型`}
              className="oci-runtime-definition-select"
              value={entry.type}
              options={['string', 'number', 'bool'].map((value) => ({
                value,
                label: enumLabels[value]
              }))}
              onChange={(type) =>
                commit({
                  ...values,
                  operatorConfig: patchOperator(values.operatorConfig, index, { type })
                })
              }
            />
            <Input
              aria-label={`安装参数 ${index + 1} 默认值`}
              value={entry.default ?? ''}
              disabled={entry.sensitive}
              placeholder={entry.sensitive ? 'Secret 不保存默认值' : '默认值（可选）'}
              onChange={(event) =>
                commit({
                  ...values,
                  operatorConfig: patchOperator(values.operatorConfig, index, {
                    default: event.target.value
                  })
                })
              }
            />
            <Space>
              必填
              <Switch
                size="small"
                aria-label={`安装参数 ${index + 1} 必填`}
                checked={entry.required}
                onChange={(required) =>
                  commit({
                    ...values,
                    operatorConfig: patchOperator(values.operatorConfig, index, { required })
                  })
                }
              />
            </Space>
            <Space>
              Secret
              <Switch
                size="small"
                aria-label={`安装参数 ${index + 1} Secret`}
                checked={entry.sensitive}
                onChange={(sensitive) =>
                  commit({
                    ...values,
                    operatorConfig: patchOperator(values.operatorConfig, index, {
                      sensitive,
                      ...(sensitive ? { default: '' } : {})
                    })
                  })
                }
              />
            </Space>
            <ConfirmActionButton
              type="text"
              aria-label={`删除安装参数 ${index + 1}`}
              icon={<Trash2 size={15} />}
              onConfirm={() =>
                commit({
                  ...values,
                  operatorConfig: values.operatorConfig.filter(
                    (_, itemIndex) => itemIndex !== index
                  )
                })
              }
            />
          </Space>
        ),
        description: '安装时注入；Secret 不保存默认值'
      })),
      footer: (
        <Button
          type="dashed"
          icon={<Plus size={15} />}
          onClick={() =>
            commit({
              ...values,
              operatorConfig: [
                ...values.operatorConfig,
                { name: '', type: 'string', required: false, default: '', sensitive: false }
              ]
            })
          }
        >
          添加安装参数或 Secret
        </Button>
      )
    }
  ];

  const table = (
    <>
      <GroupedDefinitionTable
        groups={hideValues ? groups.map((group) => ({ ...group, footer: undefined })) : groups}
        hideValues={hideValues}
        onPickDefinition={onPickDefinition}
        pending={pending}
        pickAvailable={pickAvailable && !pending}
      />
      {hideValues ? null : errors.length > 0 ? (
        <Alert
          showIcon
          type="error"
          title="请检查运行定义"
          description={errors.slice(0, 5).map(formatAjvError).join('；')}
          style={{ marginTop: 12 }}
        />
      ) : null}
      {error && !embedded ? (
        <Alert showIcon type="error" title={error} style={{ marginTop: 12 }} />
      ) : null}
    </>
  );

  if (embedded) return table;

  return (
    <OciStudioStepLayout
      footer={
        <div className="agent-import-studio-actions agent-import-studio-section-actions">
          <Button onClick={onBack}>上一步</Button>
          <SaveButton
            icon={dirty ? <Save size={16} /> : <Code2 size={16} />}
            loading={pending}
            onClick={() => void submit()}
          >
            {dirty ? '保存并继续' : '进入发布'}
          </SaveButton>
        </div>
      }
    >
      {table}
    </OciStudioStepLayout>
  );
});

function patchOperator(
  entries: RuntimeOperatorConfigEntry[],
  index: number,
  patch: Partial<RuntimeOperatorConfigEntry>
) {
  return entries.map((item, itemIndex) => (itemIndex === index ? { ...item, ...patch } : item));
}

function GroupedDefinitionTable({
  groups,
  hideValues,
  onPickDefinition,
  pending,
  pickAvailable
}: {
  groups: DefinitionGroup[];
  hideValues?: boolean;
  onPickDefinition?: (token: string) => void;
  pending?: boolean;
  pickAvailable?: boolean;
}) {
  const visibleGroups = groups
    .map((group) => {
      const rows = group.rows.filter((row) => !row.hidden);
      return { group, rows, span: rows.length + (group.footer ? 1 : 0) };
    })
    .filter((item) => item.span > 0);

  return (
    <table
      className={
        hideValues
          ? 'oci-config-variable-table oci-runtime-variable-table is-compact'
          : 'oci-config-variable-table oci-runtime-variable-table'
      }
    >
      <colgroup>
        <col className="oci-runtime-variable-category-column" />
        <col className="oci-runtime-variable-definition-column" />
        <col className="oci-runtime-variable-name-column" />
        {hideValues ? null : <col className="oci-runtime-variable-value-column" />}
      </colgroup>
      <thead>
        <tr>
          <th>分类</th>
          <th>变量定义</th>
          <th>变量名</th>
          {hideValues ? null : <th>变量值</th>}
        </tr>
      </thead>
      <tbody>
        {visibleGroups.map(({ group, rows, span }, groupIndex) => {
          const stripe = groupIndex % 2 === 1 ? 'oci-runtime-variable-stripe' : undefined;
          return (
            <Fragment key={group.title}>
              {rows.map((row, index) => (
                <tr key={row.key} className={stripe}>
                  {index === 0 ? (
                    <th className="oci-runtime-variable-group" rowSpan={span} scope="row">
                      {group.title}
                    </th>
                  ) : null}
                  <td>
                    <OciVariableInsertButton
                      token={row.definition}
                      available={pickAvailable}
                      disabled={pending}
                      onPick={onPickDefinition}
                    />
                  </td>
                  <td>
                    <div className="oci-runtime-variable-label">
                      <div className="oci-runtime-variable-name">
                        {typeof row.name === 'string' ? (
                          row.name
                        ) : (
                          <div className="oci-config-variable-control">{row.name}</div>
                        )}
                      </div>
                      {hideValues || !row.description ? null : (
                        <div className="oci-runtime-variable-hint">{row.description}</div>
                      )}
                    </div>
                  </td>
                  {hideValues ? null : (
                    <td>
                      <div className="oci-config-variable-control">{row.control}</div>
                    </td>
                  )}
                </tr>
              ))}
              {group.footer ? (
                <tr className={stripe}>
                  {rows.length === 0 ? (
                    <th className="oci-runtime-variable-group" rowSpan={1} scope="row">
                      {group.title}
                    </th>
                  ) : null}
                  <td className="oci-runtime-variable-footer" colSpan={hideValues ? 2 : 3}>
                    {group.footer}
                  </td>
                </tr>
              ) : null}
            </Fragment>
          );
        })}
      </tbody>
    </table>
  );
}
