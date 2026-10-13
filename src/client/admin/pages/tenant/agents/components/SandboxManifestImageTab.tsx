import type {
  SandboxPackageManifest,
  SandboxRuntimePackageImageInspection
} from '@keeco/shared/api';
import {
  validatePlatformVersion,
  validateSemver
} from '@keeco/shared/authoring/agentWorkflow/model/sandboxManifestFormat';
import {
  composeImageRef,
  parseImageRef,
  validateImageDigest,
  validateImageRepository
} from '@keeco/shared/authoring/agentWorkflow/model/sandboxManifestImage';
import {
  buildProbeReference,
  readManifestImageDigest,
  readManifestImageRepository,
  summarizeInspection
} from '@keeco/shared/authoring/agentWorkflow/model/sandboxManifestImageSuggestions';
import { ConfirmActionButton } from '@keeco/components/basic/ConfirmActionButton';
import {
  Alert,
  Button,
  Col,
  Form,
  FieldActions,
  Input,
  Row,
  Select,
  Space,
  Switch,
  Typography
} from '@keeco/components/basic';
import { Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { SandboxLockedControl } from './SandboxLockedControl';
import {
  ARCHITECTURE_OPTIONS,
  CGROUP_MODE_OPTIONS,
  FILESYSTEM_FEATURE_OPTIONS,
  HINT_ARCHITECTURE,
  HINT_CATALOG_COPY,
  HINT_CGROUP_MODE,
  HINT_DATA_SCHEMA_VERSION,
  HINT_ENVIRONMENT_KEY,
  HINT_FILESYSTEM_FEATURES,
  HINT_IMAGE_DIGEST,
  HINT_IMAGE_REPOSITORY,
  HINT_LOCALE,
  HINT_MAX_PLATFORM_VERSION,
  HINT_MIN_PLATFORM_VERSION,
  HINT_PACKAGE_VERSION,
  HINT_RUNTIME_API,
  LOCALE_OPTIONS,
  LOCK_REASON_OS_LINUX,
  LOCK_REASON_PACKAGE_KEY
} from './sandboxManifestConstants';

const { Text } = Typography;

export type SandboxManifestImageSuggestionKind =
  'image' | 'process' | 'services' | 'architecture' | 'all';

export interface SandboxManifestImageTabProps {
  manifest: SandboxPackageManifest;
  disabled?: boolean;
  agentId?: string;
  inspection?: SandboxRuntimePackageImageInspection;
  inspectionLoading?: boolean;
  inspectionError?: string;
  onChange: (manifest: SandboxPackageManifest) => void;
  onProbeImage?: (imageReference: string) => void;
  onClearInspection?: () => void;
  onApplySuggestion?: (kind: SandboxManifestImageSuggestionKind) => void;
}

function patchSpec(
  manifest: SandboxPackageManifest,
  patch: Partial<SandboxPackageManifest['spec']>
): SandboxPackageManifest {
  return { ...manifest, spec: { ...manifest.spec, ...patch } };
}

export function SandboxManifestImageTab({
  manifest,
  disabled,
  agentId,
  inspection,
  inspectionLoading,
  inspectionError,
  onChange,
  onProbeImage,
  onClearInspection,
  onApplySuggestion
}: SandboxManifestImageTabProps) {
  const [probeTag, setProbeTag] = useState('');
  const parsed = parseImageRef(manifest.spec.image.ref);
  const repository = readManifestImageRepository(manifest);
  const digest = readManifestImageDigest(manifest);
  const repoError = validateImageRepository(parsed.repository);
  const digestError = validateImageDigest(parsed.digest);
  const versionError = validateSemver(manifest.metadata.version);
  const minPlatformError = validatePlatformVersion(manifest.spec.compatibility.minPlatformVersion);
  const maxPlatformError = manifest.spec.compatibility.maxPlatformVersion
    ? validatePlatformVersion(manifest.spec.compatibility.maxPlatformVersion)
    : undefined;

  function updateImage(repository: string, digest: string) {
    onChange(
      patchSpec(manifest, {
        image: { ref: composeImageRef(repository, digest) }
      })
    );
  }

  const probeDisabled =
    disabled || !repository.trim() || !agentId || !onProbeImage || inspectionLoading;
  const inspectionSummary = inspection ? summarizeInspection(inspection) : undefined;
  const entrypointSummary = inspection
    ? [...(inspection.config.entrypoint ?? []), ...(inspection.config.cmd ?? [])].join(' ')
    : '';

  return (
    <Form
      layout="vertical"
      size="middle"
      disabled={disabled}
      className="agent-sandbox-manifest-tab"
    >
      <Row gutter={[16, 0]}>
        <Col xs={24} md={12}>
          <SandboxLockedControl
            label="包标识"
            reason={LOCK_REASON_PACKAGE_KEY}
            field="metadata.key"
          >
            <Input value={manifest.metadata.key} disabled aria-label="包标识" />
          </SandboxLockedControl>
        </Col>
        <Col xs={24} md={12}>
          <Form.Item
            label="包版本"
            required
            validateStatus={versionError ? 'error' : undefined}
            help={versionError || HINT_PACKAGE_VERSION}
            data-field="metadata.version"
          >
            <Input
              aria-label="包版本"
              value={manifest.metadata.version}
              onChange={(event) =>
                onChange({
                  ...manifest,
                  metadata: { ...manifest.metadata, version: event.target.value }
                })
              }
            />
          </Form.Item>
        </Col>
        <Col xs={24} md={12}>
          <Form.Item label="显示名称" help={HINT_CATALOG_COPY} data-field="metadata.displayName">
            <Input
              aria-label="显示名称"
              value={manifest.metadata.displayName ?? ''}
              onChange={(event) =>
                onChange({
                  ...manifest,
                  metadata: { ...manifest.metadata, displayName: event.target.value }
                })
              }
            />
          </Form.Item>
        </Col>
        <Col xs={24} md={12}>
          <Form.Item label="描述" data-field="metadata.description">
            <Input
              aria-label="描述"
              value={manifest.metadata.description ?? ''}
              onChange={(event) =>
                onChange({
                  ...manifest,
                  metadata: { ...manifest.metadata, description: event.target.value }
                })
              }
            />
          </Form.Item>
        </Col>
        <Col xs={24} md={12}>
          <Form.Item
            label="镜像仓库"
            required
            validateStatus={repoError ? 'error' : undefined}
            help={repoError || HINT_IMAGE_REPOSITORY}
            data-field="spec.image.ref"
          >
            <Input
              aria-label="镜像仓库"
              value={parsed.repository}
              placeholder="registry.example.com/sandbox/package"
              onChange={(event) => updateImage(event.target.value, parsed.digest)}
            />
          </Form.Item>
        </Col>
        <Col xs={24} md={12}>
          <Form.Item
            label="镜像摘要"
            required
            validateStatus={digestError ? 'error' : undefined}
            help={digestError || HINT_IMAGE_DIGEST}
            data-field="spec.image.ref"
          >
            <Input
              aria-label="镜像摘要"
              value={parsed.digest}
              placeholder="sha256 的 64 位十六进制"
              onChange={(event) => updateImage(parsed.repository, event.target.value)}
            />
          </Form.Item>
        </Col>
        <Col xs={24} md={12}>
          <Form.Item
            label="探测用标签"
            help="摘要为空时用仓库:标签探测；有有效摘要时直接探测当前摘要引用"
          >
            <FieldActions
              field={
                <Input
                  aria-label="探测用标签"
                  value={probeTag}
                  placeholder="latest"
                  disabled={disabled || inspectionLoading}
                  onChange={(event) => setProbeTag(event.target.value)}
                />
              }
              actions={
                <Button
                  aria-label="探测镜像"
                  disabled={probeDisabled}
                  loading={inspectionLoading}
                  onClick={() => onProbeImage?.(buildProbeReference(repository, digest, probeTag))}
                >
                  探测镜像
                </Button>
              }
            />
          </Form.Item>
        </Col>
        {inspectionError ? (
          <Col xs={24}>
            <Alert type="error" showIcon title="镜像探测失败" description={inspectionError} />
          </Col>
        ) : null}
        {inspection ? (
          <Col xs={24}>
            <Alert
              type="info"
              showIcon
              title="镜像探测结果"
              description={
                <Space orientation="vertical" size={12} className="agent-sandbox-list-stack">
                  <Text type="secondary">探测结果仅为建议，不会自动写入清单</Text>
                  <div>
                    <Text strong>解析引用：</Text>{' '}
                    <Text code ellipsis style={{ maxWidth: '100%' }}>
                      {inspection.resolvedImageRef}
                    </Text>
                  </div>
                  <div>
                    <Text>
                      架构 {inspection.architecture || '—'} / {inspection.os || '—'}
                    </Text>
                    {inspectionSummary ? (
                      <Text type="secondary">
                        {' '}
                        · {inspectionSummary.portCount} 个暴露端口
                        {inspectionSummary.hasEntrypoint ? ' · 含入口命令' : ''}
                      </Text>
                    ) : null}
                  </div>
                  {inspection.config.exposedPorts?.length ? (
                    <div>
                      <Text strong>暴露端口：</Text>{' '}
                      <Text>{inspection.config.exposedPorts.join('、')}</Text>
                    </div>
                  ) : null}
                  {entrypointSummary ? (
                    <div>
                      <Text strong>入口 / 命令：</Text> <Text code>{entrypointSummary}</Text>
                    </div>
                  ) : null}
                  <Space wrap>
                    <Button
                      size="small"
                      disabled={disabled}
                      onClick={() => onApplySuggestion?.('image')}
                    >
                      填入摘要
                    </Button>
                    <Button
                      size="small"
                      disabled={disabled}
                      onClick={() => onApplySuggestion?.('process')}
                    >
                      应用入口与工作目录
                    </Button>
                    <Button
                      size="small"
                      disabled={disabled}
                      onClick={() => onApplySuggestion?.('services')}
                    >
                      合并服务端口
                    </Button>
                    <Button
                      size="small"
                      disabled={disabled}
                      onClick={() => onApplySuggestion?.('architecture')}
                    >
                      应用架构
                    </Button>
                    <Button
                      size="small"
                      disabled={disabled}
                      onClick={() => onApplySuggestion?.('all')}
                    >
                      全部应用（不含环境变量）
                    </Button>
                    <Button size="small" type="link" onClick={() => onClearInspection?.()}>
                      清除
                    </Button>
                  </Space>
                </Space>
              }
            />
          </Col>
        ) : null}
        <Col xs={24} md={8}>
          <Form.Item
            label="最低平台版本"
            required
            validateStatus={minPlatformError ? 'error' : undefined}
            help={minPlatformError || HINT_MIN_PLATFORM_VERSION}
            data-field="spec.compatibility"
          >
            <Input
              aria-label="最低平台版本"
              value={manifest.spec.compatibility.minPlatformVersion}
              onChange={(event) =>
                onChange(
                  patchSpec(manifest, {
                    compatibility: {
                      ...manifest.spec.compatibility,
                      minPlatformVersion: event.target.value
                    }
                  })
                )
              }
            />
          </Form.Item>
        </Col>
        <Col xs={24} md={8}>
          <Form.Item
            label="最高平台版本"
            validateStatus={maxPlatformError ? 'error' : undefined}
            help={maxPlatformError || HINT_MAX_PLATFORM_VERSION}
            data-field="spec.compatibility"
          >
            <Input
              aria-label="最高平台版本"
              value={manifest.spec.compatibility.maxPlatformVersion ?? ''}
              onChange={(event) =>
                onChange(
                  patchSpec(manifest, {
                    compatibility: {
                      ...manifest.spec.compatibility,
                      maxPlatformVersion: event.target.value || undefined
                    }
                  })
                )
              }
            />
          </Form.Item>
        </Col>
        <Col xs={24} md={8}>
          <Form.Item
            label="数据格式版本"
            help={HINT_DATA_SCHEMA_VERSION}
            data-field="spec.compatibility"
          >
            <Input
              aria-label="数据格式版本"
              value={manifest.spec.compatibility.dataSchemaVersion}
              onChange={(event) =>
                onChange(
                  patchSpec(manifest, {
                    compatibility: {
                      ...manifest.spec.compatibility,
                      dataSchemaVersion: event.target.value
                    }
                  })
                )
              }
            />
          </Form.Item>
        </Col>
      </Row>

      <Form.Item label="运行环境" data-field="spec.environments">
        <Space orientation="vertical" size={12} className="agent-sandbox-list-stack">
          {manifest.spec.environments.map((env, index) => (
            <div key={env.key || index} className="agent-sandbox-list-card">
              <Row gutter={[12, 0]}>
                <Col xs={24} md={8}>
                  <Form.Item label="环境标识" required help={HINT_ENVIRONMENT_KEY}>
                    <Input
                      aria-label={`环境标识 ${index + 1}`}
                      value={env.key}
                      onChange={(event) => {
                        const environments = [...manifest.spec.environments];
                        environments[index] = { ...env, key: event.target.value };
                        onChange(patchSpec(manifest, { environments }));
                      }}
                    />
                  </Form.Item>
                </Col>
                <Col xs={24} md={8}>
                  <SandboxLockedControl label="操作系统" reason={LOCK_REASON_OS_LINUX}>
                    <Select
                      value="linux"
                      disabled
                      options={[{ value: 'linux', label: 'linux' }]}
                      aria-label={`操作系统 ${index + 1}`}
                    />
                  </SandboxLockedControl>
                </Col>
                <Col xs={24} md={8}>
                  <Form.Item label="架构" required help={HINT_ARCHITECTURE}>
                    <Select
                      aria-label={`架构 ${index + 1}`}
                      value={env.architecture}
                      options={ARCHITECTURE_OPTIONS}
                      onChange={(architecture) => {
                        const environments = [...manifest.spec.environments];
                        environments[index] = { ...env, architecture };
                        onChange(patchSpec(manifest, { environments }));
                      }}
                    />
                  </Form.Item>
                </Col>
                <Col xs={24} md={8}>
                  <Form.Item label="cgroup 模式" required help={HINT_CGROUP_MODE}>
                    <Select
                      aria-label={`cgroup 模式 ${index + 1}`}
                      value={env.cgroupMode}
                      options={CGROUP_MODE_OPTIONS}
                      onChange={(cgroupMode) => {
                        const environments = [...manifest.spec.environments];
                        environments[index] = { ...env, cgroupMode };
                        onChange(patchSpec(manifest, { environments }));
                      }}
                    />
                  </Form.Item>
                </Col>
                <Col xs={24} md={8}>
                  <Form.Item label="区域设置" help={HINT_LOCALE}>
                    <Select
                      allowClear
                      aria-label={`区域设置 ${index + 1}`}
                      value={env.locale}
                      options={LOCALE_OPTIONS}
                      onChange={(locale) => {
                        const environments = [...manifest.spec.environments];
                        environments[index] = { ...env, locale };
                        onChange(patchSpec(manifest, { environments }));
                      }}
                    />
                  </Form.Item>
                </Col>
                <Col xs={24} md={8}>
                  <Form.Item label="运行时 API 要求" required help={HINT_RUNTIME_API}>
                    <Input
                      aria-label={`运行时 API 要求 ${index + 1}`}
                      placeholder="docker>=1.44"
                      value={env.runtimeAPI}
                      onChange={(event) => {
                        const environments = [...manifest.spec.environments];
                        environments[index] = { ...env, runtimeAPI: event.target.value };
                        onChange(patchSpec(manifest, { environments }));
                      }}
                    />
                  </Form.Item>
                </Col>
                <Col xs={24} md={8}>
                  <Form.Item label="需要 DNS">
                    <Switch
                      aria-label={`需要 DNS ${index + 1}`}
                      checked={Boolean(env.dnsRequired)}
                      checkedChildren="开"
                      unCheckedChildren="关"
                      onChange={(dnsRequired) => {
                        const environments = [...manifest.spec.environments];
                        environments[index] = { ...env, dnsRequired };
                        onChange(patchSpec(manifest, { environments }));
                      }}
                    />
                  </Form.Item>
                </Col>
                <Col xs={24} md={16}>
                  <Form.Item label="文件系统特性" help={HINT_FILESYSTEM_FEATURES}>
                    <Select
                      mode="multiple"
                      aria-label={`文件系统特性 ${index + 1}`}
                      value={env.filesystemFeatures ?? []}
                      options={FILESYSTEM_FEATURE_OPTIONS}
                      onChange={(filesystemFeatures) => {
                        const environments = [...manifest.spec.environments];
                        environments[index] = { ...env, filesystemFeatures };
                        onChange(patchSpec(manifest, { environments }));
                      }}
                    />
                  </Form.Item>
                </Col>
              </Row>
              <ConfirmActionButton
                type="link"
                icon={<Trash2 size={14} />}
                disabled={disabled || manifest.spec.environments.length <= 1}
                onConfirm={() => {
                  const environments = manifest.spec.environments.filter((_, i) => i !== index);
                  onChange(patchSpec(manifest, { environments }));
                }}
              >
                删除环境
              </ConfirmActionButton>
            </div>
          ))}
          <Button
            type="dashed"
            icon={<Plus size={14} />}
            disabled={disabled}
            onClick={() => {
              onChange(
                patchSpec(manifest, {
                  environments: [
                    ...manifest.spec.environments,
                    {
                      key: `linux-amd64-${manifest.spec.environments.length + 1}`,
                      os: 'linux',
                      architecture: 'amd64',
                      runtimeAPI: 'docker>=1.44',
                      cgroupMode: 'any',
                      dnsRequired: true,
                      filesystemFeatures: ['atomic-rename', 'posix-owner-mode', 'read-only-rootfs']
                    }
                  ]
                })
              );
            }}
          >
            添加环境
          </Button>
        </Space>
      </Form.Item>
    </Form>
  );
}
