import {
  App,
  Alert,
  Button,
  Drawer,
  Empty,
  Form,
  Input,
  Select,
  Space,
  Spin,
  Tag,
  Typography,
  Upload,
  type UploadFile
} from 'antd';
import { ProCard } from '@ant-design/pro-components';
import {
  Box,
  Clock3,
  Cpu,
  Database,
  FileArchive,
  FileCode2,
  Folder,
  Globe,
  HardDriveDownload,
  KeyRound,
  Layers3,
  Network,
  Package,
  ScanSearch,
  ShieldCheck,
  Tags,
  TerminalSquare,
  UserRound,
  type LucideIcon
} from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { agentLifecycleApi, type SandboxRuntimePackageImageInspection } from '@tlaic/shared/api';
import { useResponsiveDrawerWidth } from '@tlaic/shared/ui';
import {
  isRegistryOciImageSource,
  OCI_IMAGE_SOURCES,
  ociImageSourceOption,
  type OciImageSourceKind
} from '@tlaic/shared/authoring/agentWorkflow/model/ociImageSource';
import { parseImageRef } from '@tlaic/shared/authoring/agentWorkflow/model/sandboxManifestImage';
import { OciStudioStepLayout } from './OciStudioStepLayout';

export interface OciImageSelectionValues {
  name: string;
  description?: string;
  imageRepository: string;
  imageVersion?: string;
  registryUsername?: string;
  registryPassword?: string;
  localImageRef?: string;
}

interface OciImageSelectionStepProps {
  initialValues?: Partial<OciImageSelectionValues>;
  initialSource: OciImageSourceKind;
  savedInputReference?: string;
  savedReference?: string;
  inspection?: SandboxRuntimePackageImageInspection;
  pending?: boolean;
  error?: string;
  agentExists?: boolean;
  onBack: () => void;
  onContinue?: () => void;
  onSubmit: (
    values: OciImageSelectionValues,
    source: OciImageSourceKind,
    archive?: File
  ) => Promise<void>;
}

const sourceIcons: Record<OciImageSourceKind, LucideIcon> = {
  public_registry: Globe,
  private_registry: KeyRound,
  docker_archive: FileArchive,
  local_image: ScanSearch
};

function formatByteSize(bytes: number) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / 1024 ** index;
  return `${value >= 10 || index === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[index]}`;
}

function formatImageDate(value: string) {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('zh-CN');
}

function compactMediaType(value: string) {
  return value
    .replace(/^application\//, '')
    .replace(/^vnd\./, '')
    .replace(/\+json$/, '')
    .replace(/^oci\.image\./, '');
}

function OciMetricCard({
  detail,
  icon,
  title,
  value
}: {
  detail?: ReactNode;
  icon: ReactNode;
  title: string;
  value: ReactNode;
}) {
  return (
    <article className="agent-import-studio-metric-card">
      <span className="agent-import-studio-metric-icon" aria-hidden>
        {icon}
      </span>
      <div className="agent-import-studio-metric-copy">
        <span className="agent-import-studio-metric-label">{title}</span>
        <strong className="agent-import-studio-metric-value">{value}</strong>
        {detail ? <span className="agent-import-studio-metric-detail">{detail}</span> : null}
      </div>
    </article>
  );
}

function OciImageInspectionDetails({
  inspection
}: {
  inspection: SandboxRuntimePackageImageInspection;
}) {
  const metadata = inspection.metadata;
  const config = inspection.config;
  const layers = Array.isArray(metadata?.layers) ? metadata.layers : [];
  const entrypoint = Array.isArray(config?.entrypoint) ? config.entrypoint : [];
  const command = Array.isArray(config?.cmd) ? config.cmd : [];
  const exposedPorts = Array.isArray(config?.exposedPorts) ? config.exposedPorts : [];
  const volumes = Array.isArray(config?.volumes) ? config.volumes : [];
  const environment = Array.isArray(config?.env) ? config.env : [];
  const platformDetail = metadata
    ? [metadata.osVersion, metadata.variant].filter(Boolean).join(' · ')
    : '';
  const metrics: Array<{
    detail?: string;
    icon: ReactNode;
    title: string;
    value: string;
  }> = [
    {
      icon: <Cpu size={18} />,
      title: '目标平台',
      value: `${inspection.os || '—'}/${inspection.architecture || '—'}`,
      detail: platformDetail || undefined
    },
    {
      icon: <Package size={18} />,
      title: '制品类型',
      value: metadata.artifactType || 'OCI Image'
    },
    {
      icon: <HardDriveDownload size={18} />,
      title: '压缩层体积',
      value: formatByteSize(metadata.compressedLayerSizeBytes)
    },
    {
      icon: <Layers3 size={18} />,
      title: '镜像构成',
      value: `${layers.length} 层`
    }
  ];
  if (entrypoint.length) {
    metrics.push({
      icon: <FileCode2 size={18} />,
      title: 'Entrypoint',
      value: entrypoint.join(' ')
    });
  }
  if (command.length) {
    metrics.push({
      icon: <TerminalSquare size={18} />,
      title: 'Cmd',
      value: command.join(' ')
    });
  }
  if (config?.workingDir) {
    metrics.push({
      icon: <Folder size={18} />,
      title: '工作目录',
      value: config.workingDir
    });
  }
  if (config?.user) {
    metrics.push({
      icon: <ShieldCheck size={18} />,
      title: '运行用户',
      value: config.user
    });
  }
  if (exposedPorts.length) {
    metrics.push({
      icon: <Network size={18} />,
      title: '暴露端口',
      value: exposedPorts.join(' · ')
    });
  }
  if (config?.stopSignal) {
    metrics.push({
      icon: <Clock3 size={18} />,
      title: '停止信号',
      value: config.stopSignal
    });
  }
  if (volumes.length) {
    metrics.push({
      icon: <Database size={18} />,
      title: '数据卷',
      value: volumes.join(' · ')
    });
  }
  if (metadata.createdAt) {
    metrics.push({
      icon: <Clock3 size={18} />,
      title: '创建时间',
      value: formatImageDate(metadata.createdAt)
    });
  }
  if (metadata.author) {
    metrics.push({
      icon: <UserRound size={18} />,
      title: '作者',
      value: metadata.author
    });
  }

  return (
    <div className="agent-import-studio-metadata">
      <ProCard variant="outlined" className="agent-import-studio-metadata-card" title="解析概览">
        <div className="oci-image-inspection-grid">
          {metrics.map((metric) => (
            <OciMetricCard
              key={metric.title}
              detail={metric.detail}
              icon={metric.icon}
              title={metric.title}
              value={metric.value}
            />
          ))}
        </div>
      </ProCard>
      <div className="oci-image-inspection-grid">
        <ProCard
          variant="outlined"
          className="agent-import-studio-detail-card"
          title={
            <Space>
              <Tags size={18} />
              基础环境变量
            </Space>
          }
        >
          {environment.length ? (
            <Space size={[8, 8]} wrap>
              {environment.map((entry) => (
                <Tag key={entry}>{entry}</Tag>
              ))}
            </Space>
          ) : (
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="镜像未声明基础环境变量" />
          )}
        </ProCard>
        <ProCard
          variant="outlined"
          className="agent-import-studio-detail-card agent-import-studio-identity-card"
          title={
            <Space>
              <Box size={18} />
              身份标识
            </Space>
          }
        >
          <Space orientation="vertical" className="agent-import-studio-stack">
            <Typography.Text copyable>{inspection.resolvedImageRef}</Typography.Text>
            <Typography.Text type="secondary" copyable>
              {inspection.digest}
            </Typography.Text>
            <Typography.Text type="secondary">
              {compactMediaType(metadata.manifestMediaType || '')}
            </Typography.Text>
          </Space>
        </ProCard>
      </div>
    </div>
  );
}

export function OciImageSelectionStep({
  agentExists,
  error,
  initialSource,
  initialValues,
  inspection,
  onBack,
  onContinue,
  onSubmit,
  pending,
  savedInputReference,
  savedReference
}: OciImageSelectionStepProps) {
  const { message } = App.useApp();
  const [form] = Form.useForm<OciImageSelectionValues>();
  const [source, setSource] = useState<OciImageSourceKind>(initialSource);
  const [detailOpen, setDetailOpen] = useState(false);
  const [archiveFiles, setArchiveFiles] = useState<UploadFile[]>([]);
  const drawerWidth = useResponsiveDrawerWidth('56vw');
  const [localImages, setLocalImages] = useState<
    Array<{ reference: string; imageId: string; sizeBytes: number; createdAt: string }>
  >([]);
  const [localPending, setLocalPending] = useState(false);
  const selectedSource = ociImageSourceOption(source);

  useEffect(() => {
    form.setFieldsValue(initialValues ?? {});
  }, [form, initialValues]);

  useEffect(() => {
    if (source !== 'local_image') return;
    let cancelled = false;
    setLocalPending(true);
    void agentLifecycleApi
      .listRuntimePackageLocalImages()
      .then((items) => {
        if (!cancelled) setLocalImages(items);
      })
      .catch((loadError: unknown) => {
        if (!cancelled)
          void message.error(loadError instanceof Error ? loadError.message : '本地镜像读取失败');
      })
      .finally(() => {
        if (!cancelled) setLocalPending(false);
      });
    return () => {
      cancelled = true;
    };
  }, [message, source]);

  const localOptions = localImages.map((image) => ({
    value: image.reference,
    label: `${image.reference} · ${formatByteSize(image.sizeBytes)}`
  }));
  if (
    savedInputReference &&
    source === 'local_image' &&
    !localOptions.some((option) => option.value === savedInputReference)
  ) {
    localOptions.unshift({ value: savedInputReference, label: `${savedInputReference} · 已保存` });
  }

  const hasInspection = Boolean(inspection?.metadata);

  return (
    <OciStudioStepLayout
      className="agent-import-studio-parse"
      footer={
        <div className="agent-import-studio-actions agent-import-studio-parse-actions">
          <Button onClick={onBack}>返回</Button>
          {hasInspection ? <Button onClick={() => setDetailOpen(true)}>解析详情</Button> : null}
          {agentExists && onContinue ? <Button onClick={onContinue}>下一步：配置</Button> : null}
          <Button
            type="primary"
            loading={pending}
            disabled={!selectedSource.available}
            onClick={() => void form.submit()}
          >
            {agentExists ? '保存并重新解析' : '连接并解析镜像'}
          </Button>
        </div>
      }
    >
      <ProCard variant="outlined" className="agent-import-studio-stage-card">
        <Form
          form={form}
          className="agent-import-studio-form"
          layout="horizontal"
          labelCol={{ xs: 24, sm: 4 }}
          wrapperCol={{ xs: 24, sm: 20 }}
          colon={false}
          autoComplete="off"
          onFinish={(values) => void onSubmit(values, source, archiveFiles[0]?.originFileObj)}
        >
          <Form.Item label="镜像来源" required>
            <div
              className="agent-import-studio-source-grid"
              role="radiogroup"
              aria-label="镜像来源"
            >
              {OCI_IMAGE_SOURCES.map((option) => {
                const SourceIcon = sourceIcons[option.kind];
                const selected = source === option.kind;
                return (
                  <div key={option.kind}>
                    <button
                      type="button"
                      role="radio"
                      className={
                        selected
                          ? 'agent-import-studio-source-card agent-import-studio-source-card-selected'
                          : 'agent-import-studio-source-card'
                      }
                      aria-checked={selected}
                      onClick={() => {
                        setSource(option.kind);
                        setArchiveFiles([]);
                      }}
                    >
                      <span className="agent-import-studio-source-card-icon" aria-hidden>
                        <SourceIcon size={18} />
                      </span>
                      <span className="agent-import-studio-source-card-main">
                        <strong>{option.title}</strong>
                        <Typography.Text type="secondary">{option.support}</Typography.Text>
                      </span>
                    </button>
                  </div>
                );
              })}
            </div>
          </Form.Item>

          {isRegistryOciImageSource(source) ? (
            <>
              <Form.Item
                name="imageRepository"
                label="镜像地址"
                rules={[{ required: true, whitespace: true, message: '请输入镜像地址' }]}
              >
                <Input placeholder="registry.example.com/team/agent" />
              </Form.Item>
              <Form.Item name="imageVersion" label="版本（Tag）">
                <Input placeholder={agentExists ? '留空保持当前摘要' : 'latest'} />
              </Form.Item>
              {agentExists && parseImageRef(savedReference).digest ? (
                <Form.Item label="已固定摘要">
                  <Typography.Text copyable>
                    sha256:{parseImageRef(savedReference).digest}
                  </Typography.Text>
                </Form.Item>
              ) : null}
            </>
          ) : null}

          {source === 'private_registry' ? (
            <>
              <Form.Item
                name="registryUsername"
                label="用户名"
                extra={agentExists ? '凭据不会持久化；更换镜像时需要重新输入。' : undefined}
                rules={[{ required: !agentExists, whitespace: true, message: '请输入仓库用户名' }]}
              >
                <Input autoComplete="username" placeholder="registry 用户名" />
              </Form.Item>
              <Form.Item
                name="registryPassword"
                label="访问令牌"
                rules={[{ required: !agentExists, message: '请输入访问令牌或密码' }]}
              >
                <Input.Password autoComplete="current-password" placeholder="密码或 Token" />
              </Form.Item>
            </>
          ) : null}

          {source === 'docker_archive' ? (
            <Form.Item label={agentExists ? '替换镜像包' : '镜像包'} required={!agentExists}>
              <Upload.Dragger
                accept=".tar.gz,.tgz"
                maxCount={1}
                fileList={archiveFiles}
                beforeUpload={(file) => {
                  const name = file.name.toLowerCase();
                  const valid = name.endsWith('.tar.gz') || name.endsWith('.tgz');
                  if (!valid) void message.error('仅支持 .tar.gz 或 .tgz 镜像包');
                  return valid ? false : Upload.LIST_IGNORE;
                }}
                onChange={({ fileList }) => setArchiveFiles(fileList)}
              >
                <p className="ant-upload-text">选择或拖入 docker load 可用的 .tar.gz</p>
                <p className="ant-upload-hint">
                  {agentExists
                    ? '不选择文件将继续使用已保存的不可变镜像'
                    : '上传后自动读取 OCI 配置'}
                </p>
              </Upload.Dragger>
            </Form.Item>
          ) : null}

          {source === 'local_image' ? (
            <Form.Item
              name="localImageRef"
              label="本地镜像"
              rules={[{ required: true, message: '请选择本地镜像' }]}
            >
              <Select
                showSearch={{ optionFilterProp: 'label' }}
                loading={localPending}
                placeholder="选择服务器本地镜像"
                options={localOptions}
                notFoundContent={localPending ? <Spin size="small" /> : '服务器没有可用镜像'}
              />
            </Form.Item>
          ) : null}

          <Form.Item
            name="name"
            label="智能体名称"
            rules={[{ required: true, whitespace: true, message: '请输入智能体名称' }]}
          >
            <Input maxLength={100} showCount autoComplete="off" placeholder="请输入名称" />
          </Form.Item>
          <Form.Item name="description" label="描述">
            <Input.TextArea
              maxLength={200}
              showCount
              autoComplete="off"
              rows={4}
              placeholder="简要说明智能体用途（选填）"
            />
          </Form.Item>
        </Form>
      </ProCard>

      {pending && !agentExists ? (
        <div className="agent-import-studio-pending" role="status" aria-live="polite">
          <Spin size="small" />
          <span>正在连接镜像仓库并读取 OCI 元数据</span>
        </div>
      ) : null}

      {error ? (
        <Alert className="agent-import-studio-status-alert" type="error" showIcon title={error} />
      ) : null}

      <Drawer
        title="解析详情"
        placement="right"
        open={detailOpen}
        size={drawerWidth}
        className="oci-image-inspection-drawer"
        onClose={() => setDetailOpen(false)}
      >
        {inspection?.metadata ? <OciImageInspectionDetails inspection={inspection} /> : null}
      </Drawer>
    </OciStudioStepLayout>
  );
}
