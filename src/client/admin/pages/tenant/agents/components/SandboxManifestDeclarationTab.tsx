import type {
  SandboxPackageConfigProjectionTarget,
  SandboxPackageInitializationAction,
  SandboxPackageManifest,
  SandboxPackageProbe,
  SandboxPackageServiceSpec,
  SandboxPackageStorageSlotSpec,
  SandboxPackageStorageWriter
} from '@keeco/shared/api';
import {
  formatOctalMode,
  parseOctalMode,
  validateAbsolutePath,
  validateJsonPointer
} from '@keeco/shared/authoring/agentWorkflow/model/sandboxManifestFormat';
import { ConfirmActionButton } from '@keeco/components/basic/ConfirmActionButton';
import {
  Button,
  Col,
  Form,
  Input,
  InputNumber,
  Radio,
  Row,
  Select,
  Space,
  Switch
} from '@keeco/components/basic';
import { Plus, Trash2 } from 'lucide-react';
import { SandboxLockedControl } from './SandboxLockedControl';
import {
  CONFIG_IMPACT_OPTIONS,
  CONFIG_STRATEGY_OPTIONS,
  INITIALIZATION_KIND_OPTIONS,
  LOCK_REASON_ATOMIC_WRITE,
  LOCK_REASON_CONFIG_FORMAT_JSON,
  LOCK_REASON_PRESERVE_DATA,
  MODEL_EGRESS_BINDING_OPTIONS,
  MODEL_EGRESS_PROTOCOL_OPTIONS,
  PROBE_KIND_OPTIONS,
  SERVICE_PROTOCOL_OPTIONS,
  STOP_SIGNAL_OPTIONS,
  STORAGE_CLASS_OPTIONS,
  STORAGE_WRITER_OPTIONS
} from './sandboxManifestConstants';
import { SandboxUnitInputNumber } from './SandboxUnitInputNumber';

export interface SandboxManifestDeclarationTabProps {
  manifest: SandboxPackageManifest;
  disabled?: boolean;
  onChange: (manifest: SandboxPackageManifest) => void;
}

function patchSpec(
  manifest: SandboxPackageManifest,
  patch: Partial<SandboxPackageManifest['spec']>
): SandboxPackageManifest {
  return { ...manifest, spec: { ...manifest.spec, ...patch } };
}

function emptyProbe(): SandboxPackageProbe {
  return { kind: 'http', path: '/healthz', timeoutSeconds: 2 };
}

function ProbeFields({
  label,
  value,
  disabled,
  onChange
}: {
  label: string;
  value?: SandboxPackageProbe;
  disabled?: boolean;
  onChange: (probe: SandboxPackageProbe | undefined) => void;
}) {
  const probe = value ?? {};
  return (
    <Form.Item label={label}>
      <Row gutter={[8, 0]}>
        <Col xs={24} md={8}>
          <Select
            allowClear
            disabled={disabled}
            placeholder="探针类型"
            value={probe.kind}
            options={PROBE_KIND_OPTIONS}
            onChange={(kind) => onChange(kind ? { ...probe, kind } : undefined)}
          />
        </Col>
        <Col xs={24} md={10}>
          <Input
            disabled={disabled || !probe.kind}
            placeholder="路径"
            value={probe.path ?? ''}
            onChange={(event) => onChange({ ...probe, path: event.target.value })}
          />
        </Col>
        <Col xs={24} md={6}>
          <InputNumber
            disabled={disabled || !probe.kind}
            min={1}
            className="agent-sandbox-full-width"
            placeholder="超时秒"
            value={probe.timeoutSeconds}
            onChange={(timeoutSeconds) =>
              onChange({
                ...probe,
                timeoutSeconds: typeof timeoutSeconds === 'number' ? timeoutSeconds : undefined
              })
            }
          />
        </Col>
      </Row>
    </Form.Item>
  );
}

export function SandboxManifestDeclarationTab({
  manifest,
  disabled,
  onChange
}: SandboxManifestDeclarationTabProps) {
  const process = manifest.spec.process;
  const workingDirError = validateAbsolutePath(process.workingDirectory ?? '');
  const services = manifest.spec.services;
  const storage = manifest.spec.storage ?? [];
  const initialization = manifest.spec.initialization ?? [];
  const projections = manifest.spec.configProjection ?? [];
  const modelEgress = manifest.spec.modelEgress ?? {};
  const recommendedModels = modelEgress.recommendedModels ?? [];

  function setPrimary(index: number) {
    onChange(
      patchSpec(manifest, {
        services: services.map((service, i) => ({
          ...service,
          primary: i === index
        }))
      })
    );
  }

  return (
    <Form
      layout="vertical"
      size="middle"
      disabled={disabled}
      className="agent-sandbox-manifest-tab"
    >
      <Row gutter={[16, 0]}>
        <Col xs={24} md={8}>
          <Form.Item label="使用镜像默认入口" data-field="spec.process.useImageDefaults">
            <Switch
              aria-label="使用镜像默认入口"
              checked={process.useImageDefaults}
              checkedChildren="开"
              unCheckedChildren="关"
              onChange={(useImageDefaults) =>
                onChange(
                  patchSpec(manifest, {
                    process: {
                      ...process,
                      useImageDefaults,
                      entrypoint: useImageDefaults ? undefined : (process.entrypoint ?? [])
                    }
                  })
                )
              }
            />
          </Form.Item>
        </Col>
        <Col xs={24} md={16}>
          <Form.Item
            label="工作目录"
            validateStatus={workingDirError ? 'error' : undefined}
            help={workingDirError}
            data-field="spec.process.workingDirectory"
          >
            <Input
              aria-label="工作目录"
              value={process.workingDirectory ?? ''}
              onChange={(event) =>
                onChange(
                  patchSpec(manifest, {
                    process: { ...process, workingDirectory: event.target.value || undefined }
                  })
                )
              }
            />
          </Form.Item>
        </Col>
        <Col xs={24} md={12}>
          <Form.Item
            label="入口命令"
            required={!process.useImageDefaults}
            data-field="spec.process.entrypoint"
          >
            <Select
              mode="tags"
              aria-label="入口命令"
              disabled={disabled || process.useImageDefaults}
              value={process.entrypoint ?? []}
              tokenSeparators={[' ']}
              placeholder={process.useImageDefaults ? '使用镜像默认' : '输入入口命令'}
              onChange={(entrypoint) =>
                onChange(
                  patchSpec(manifest, {
                    process: { ...process, entrypoint }
                  })
                )
              }
            />
          </Form.Item>
        </Col>
        <Col xs={24} md={12}>
          <Form.Item label="参数">
            <Select
              mode="tags"
              aria-label="进程参数"
              disabled={disabled || process.useImageDefaults}
              value={process.arguments ?? []}
              tokenSeparators={[' ']}
              onChange={(arguments_) =>
                onChange(
                  patchSpec(manifest, {
                    process: { ...process, arguments: arguments_ }
                  })
                )
              }
            />
          </Form.Item>
        </Col>
      </Row>

      <Form.Item label="服务" required data-field="spec.services">
        <Radio.Group
          className="agent-sandbox-list-stack"
          value={services.findIndex((service) => service.primary)}
          onChange={(event) => setPrimary(Number(event.target.value))}
        >
          <Space orientation="vertical" size={12} className="agent-sandbox-list-stack">
            {services.map((service, index) => (
              <div key={`${service.name}-${index}`} className="agent-sandbox-list-card">
                <Row gutter={[12, 0]}>
                  <Col xs={24} md={6}>
                    <Form.Item label="名称" required>
                      <Input
                        aria-label={`服务名称 ${index + 1}`}
                        value={service.name}
                        onChange={(event) => {
                          const next = [...services];
                          next[index] = { ...service, name: event.target.value };
                          onChange(patchSpec(manifest, { services: next }));
                        }}
                      />
                    </Form.Item>
                  </Col>
                  <Col xs={24} md={4}>
                    <Form.Item label="协议" required>
                      <Select
                        aria-label={`服务协议 ${index + 1}`}
                        value={service.protocol}
                        options={SERVICE_PROTOCOL_OPTIONS}
                        onChange={(protocol) => {
                          const next = [...services];
                          next[index] = { ...service, protocol };
                          onChange(patchSpec(manifest, { services: next }));
                        }}
                      />
                    </Form.Item>
                  </Col>
                  <Col xs={24} md={4}>
                    <Form.Item label="端口" required>
                      <InputNumber
                        aria-label={`服务端口 ${index + 1}`}
                        min={1}
                        max={65535}
                        className="agent-sandbox-full-width"
                        value={service.containerPort}
                        onChange={(containerPort) => {
                          if (typeof containerPort !== 'number') return;
                          const next = [...services];
                          next[index] = { ...service, containerPort };
                          onChange(patchSpec(manifest, { services: next }));
                        }}
                      />
                    </Form.Item>
                  </Col>
                  <Col xs={24} md={4}>
                    <Form.Item label="主服务">
                      <Radio value={index} aria-label={`设为主服务 ${index + 1}`}>
                        主
                      </Radio>
                    </Form.Item>
                  </Col>
                  <Col xs={24} md={3}>
                    <Form.Item label="必需">
                      <Switch
                        aria-label={`服务必需 ${index + 1}`}
                        checked={service.required}
                        onChange={(required) => {
                          const next = [...services];
                          next[index] = { ...service, required };
                          onChange(patchSpec(manifest, { services: next }));
                        }}
                      />
                    </Form.Item>
                  </Col>
                  <Col xs={24} md={3}>
                    <Form.Item label="WebSocket">
                      <Switch
                        aria-label={`服务 WebSocket ${index + 1}`}
                        checked={service.webSocket}
                        onChange={(webSocket) => {
                          const next = [...services];
                          next[index] = { ...service, webSocket };
                          onChange(patchSpec(manifest, { services: next }));
                        }}
                      />
                    </Form.Item>
                  </Col>
                </Row>
                <ProbeFields
                  label="就绪探针"
                  value={service.readiness}
                  disabled={disabled}
                  onChange={(readiness) => {
                    const next = [...services];
                    next[index] = { ...service, readiness };
                    onChange(patchSpec(manifest, { services: next }));
                  }}
                />
                <ProbeFields
                  label="存活探针"
                  value={service.liveness}
                  disabled={disabled}
                  onChange={(liveness) => {
                    const next = [...services];
                    next[index] = { ...service, liveness };
                    onChange(patchSpec(manifest, { services: next }));
                  }}
                />
                <ProbeFields
                  label="传输探针"
                  value={service.transport}
                  disabled={disabled}
                  onChange={(transport) => {
                    const next = [...services];
                    next[index] = { ...service, transport };
                    onChange(patchSpec(manifest, { services: next }));
                  }}
                />
                <ConfirmActionButton
                  type="link"
                  icon={<Trash2 size={14} />}
                  disabled={disabled || services.length <= 1}
                  onConfirm={() => {
                    const next = services.filter((_, i) => i !== index);
                    if (!next.some((item) => item.primary) && next[0]) {
                      next[0] = { ...next[0], primary: true };
                    }
                    onChange(patchSpec(manifest, { services: next }));
                  }}
                >
                  删除服务
                </ConfirmActionButton>
              </div>
            ))}
            <Button
              type="dashed"
              icon={<Plus size={14} />}
              disabled={disabled}
              onClick={() => {
                const next: SandboxPackageServiceSpec[] = [
                  ...services,
                  {
                    name: `svc-${services.length + 1}`,
                    protocol: 'http',
                    containerPort: 8080,
                    primary: services.length === 0,
                    required: true,
                    webSocket: false,
                    readiness: emptyProbe()
                  }
                ];
                onChange(patchSpec(manifest, { services: next }));
              }}
            >
              添加服务
            </Button>
          </Space>
        </Radio.Group>
      </Form.Item>

      <Form.Item label="存储" data-field="spec.storage">
        <Space orientation="vertical" size={12} className="agent-sandbox-list-stack">
          {storage.map((slot, index) => (
            <div key={`${slot.slot}-${index}`} className="agent-sandbox-list-card">
              <Row gutter={[12, 0]}>
                <Col xs={24} md={6}>
                  <Form.Item label="槽位" required>
                    <Input
                      aria-label={`存储槽位 ${index + 1}`}
                      value={slot.slot}
                      onChange={(event) => {
                        const next = [...storage];
                        next[index] = { ...slot, slot: event.target.value };
                        onChange(patchSpec(manifest, { storage: next }));
                      }}
                    />
                  </Form.Item>
                </Col>
                <Col xs={24} md={6}>
                  <Form.Item label="类型" required>
                    <Select
                      aria-label={`存储类型 ${index + 1}`}
                      value={slot.class}
                      options={STORAGE_CLASS_OPTIONS}
                      onChange={(class_) => {
                        const next = [...storage];
                        next[index] = { ...slot, class: class_ };
                        onChange(patchSpec(manifest, { storage: next }));
                      }}
                    />
                  </Form.Item>
                </Col>
                <Col xs={24} md={6}>
                  <Form.Item label="挂载路径" required>
                    <Input
                      aria-label={`挂载路径 ${index + 1}`}
                      value={slot.mountPath}
                      onChange={(event) => {
                        const next = [...storage];
                        next[index] = { ...slot, mountPath: event.target.value };
                        onChange(patchSpec(manifest, { storage: next }));
                      }}
                    />
                  </Form.Item>
                </Col>
                <Col xs={24} md={6}>
                  <Form.Item label="写入方" required>
                    <Select
                      aria-label={`存储写入方 ${index + 1}`}
                      value={slot.writer as string}
                      options={STORAGE_WRITER_OPTIONS}
                      onChange={(writer) => {
                        const next = [...storage];
                        next[index] = {
                          ...slot,
                          writer: writer as SandboxPackageStorageWriter
                        };
                        onChange(patchSpec(manifest, { storage: next }));
                      }}
                    />
                  </Form.Item>
                </Col>
                <Col xs={24} md={4}>
                  <Form.Item label="UID" required>
                    <InputNumber
                      aria-label={`存储 UID ${index + 1}`}
                      min={0}
                      className="agent-sandbox-full-width"
                      value={slot.owner.uid}
                      onChange={(uid) => {
                        if (typeof uid !== 'number') return;
                        const next = [...storage];
                        next[index] = { ...slot, owner: { ...slot.owner, uid } };
                        onChange(patchSpec(manifest, { storage: next }));
                      }}
                    />
                  </Form.Item>
                </Col>
                <Col xs={24} md={4}>
                  <Form.Item label="GID" required>
                    <InputNumber
                      aria-label={`存储 GID ${index + 1}`}
                      min={0}
                      className="agent-sandbox-full-width"
                      value={slot.owner.gid}
                      onChange={(gid) => {
                        if (typeof gid !== 'number') return;
                        const next = [...storage];
                        next[index] = { ...slot, owner: { ...slot.owner, gid } };
                        onChange(patchSpec(manifest, { storage: next }));
                      }}
                    />
                  </Form.Item>
                </Col>
                <Col xs={24} md={4}>
                  <Form.Item label="模式(八进制)" required>
                    <Input
                      aria-label={`存储模式 ${index + 1}`}
                      value={formatOctalMode(slot.mode)}
                      onChange={(event) => {
                        const mode = parseOctalMode(event.target.value);
                        if (mode === undefined) return;
                        const next = [...storage];
                        next[index] = { ...slot, mode };
                        onChange(patchSpec(manifest, { storage: next }));
                      }}
                    />
                  </Form.Item>
                </Col>
                <Col xs={24} md={4}>
                  <Form.Item label="容量">
                    <SandboxUnitInputNumber
                      aria-label={`存储容量 ${index + 1}`}
                      min={1}
                      className="agent-sandbox-full-width"
                      value={slot.capacityMB}
                      onChange={(capacityMB) => {
                        const next = [...storage];
                        next[index] = {
                          ...slot,
                          capacityMB: typeof capacityMB === 'number' ? capacityMB : undefined
                        };
                        onChange(patchSpec(manifest, { storage: next }));
                      }}
                      unit="MB"
                    />
                  </Form.Item>
                </Col>
                <Col xs={24} md={4}>
                  <Form.Item label="只读">
                    <Switch
                      checked={Boolean(slot.readOnly)}
                      onChange={(readOnly) => {
                        const next = [...storage];
                        next[index] = { ...slot, readOnly };
                        onChange(patchSpec(manifest, { storage: next }));
                      }}
                    />
                  </Form.Item>
                </Col>
                <Col xs={24} md={4}>
                  <Form.Item label="原子写">
                    <Switch
                      checked={Boolean(slot.atomicWriteRequired)}
                      onChange={(atomicWriteRequired) => {
                        const next = [...storage];
                        next[index] = { ...slot, atomicWriteRequired };
                        onChange(patchSpec(manifest, { storage: next }));
                      }}
                    />
                  </Form.Item>
                </Col>
              </Row>
              <ConfirmActionButton
                type="link"
                icon={<Trash2 size={14} />}
                disabled={disabled}
                onConfirm={() =>
                  onChange(
                    patchSpec(manifest, {
                      storage: storage.filter((_, i) => i !== index)
                    })
                  )
                }
              >
                删除存储
              </ConfirmActionButton>
            </div>
          ))}
          <Button
            type="dashed"
            icon={<Plus size={14} />}
            disabled={disabled}
            onClick={() => {
              const next: SandboxPackageStorageSlotSpec[] = [
                ...storage,
                {
                  slot: `slot-${storage.length + 1}`,
                  class: 'persistent',
                  mountPath: `/data/slot-${storage.length + 1}`,
                  owner: { uid: 10001, gid: 10001 },
                  mode: 0o750,
                  writer: 'workload' as SandboxPackageStorageWriter,
                  capacityMB: 64,
                  atomicWriteRequired: true
                }
              ];
              onChange(patchSpec(manifest, { storage: next }));
            }}
          >
            添加存储
          </Button>
        </Space>
      </Form.Item>

      <Form.Item label="初始化" data-field="spec.initialization">
        <Space orientation="vertical" size={12} className="agent-sandbox-list-stack">
          {initialization.map((action, index) => (
            <div key={`${action.id}-${index}`} className="agent-sandbox-list-card">
              <Row gutter={[12, 0]}>
                <Col xs={24} md={6}>
                  <Form.Item label="标识" required>
                    <Input
                      aria-label={`初始化标识 ${index + 1}`}
                      value={action.id}
                      onChange={(event) => {
                        const next = [...initialization];
                        next[index] = { ...action, id: event.target.value };
                        onChange(patchSpec(manifest, { initialization: next }));
                      }}
                    />
                  </Form.Item>
                </Col>
                <Col xs={24} md={6}>
                  <Form.Item label="类型" required>
                    <Select
                      aria-label={`初始化类型 ${index + 1}`}
                      value={action.kind}
                      options={INITIALIZATION_KIND_OPTIONS}
                      onChange={(kind) => {
                        const next = [...initialization];
                        next[index] = { ...action, kind };
                        onChange(patchSpec(manifest, { initialization: next }));
                      }}
                    />
                  </Form.Item>
                </Col>
                <Col xs={24} md={6}>
                  <Form.Item label="修订" required>
                    <Input
                      aria-label={`初始化修订 ${index + 1}`}
                      value={action.revision}
                      onChange={(event) => {
                        const next = [...initialization];
                        next[index] = { ...action, revision: event.target.value };
                        onChange(patchSpec(manifest, { initialization: next }));
                      }}
                    />
                  </Form.Item>
                </Col>
                <Col xs={24} md={6}>
                  <Form.Item label="源路径">
                    <Input
                      aria-label={`初始化源路径 ${index + 1}`}
                      value={action.sourcePath ?? ''}
                      onChange={(event) => {
                        const next = [...initialization];
                        next[index] = {
                          ...action,
                          sourcePath: event.target.value || undefined
                        };
                        onChange(patchSpec(manifest, { initialization: next }));
                      }}
                    />
                  </Form.Item>
                </Col>
                <Col xs={24}>
                  <Form.Item label="目标路径" required>
                    <Select
                      mode="tags"
                      aria-label={`初始化目标路径 ${index + 1}`}
                      value={action.targetPaths}
                      onChange={(targetPaths) => {
                        const next = [...initialization];
                        next[index] = { ...action, targetPaths };
                        onChange(patchSpec(manifest, { initialization: next }));
                      }}
                    />
                  </Form.Item>
                </Col>
              </Row>
              <ConfirmActionButton
                type="link"
                icon={<Trash2 size={14} />}
                disabled={disabled}
                onConfirm={() =>
                  onChange(
                    patchSpec(manifest, {
                      initialization: initialization.filter((_, i) => i !== index)
                    })
                  )
                }
              >
                删除初始化
              </ConfirmActionButton>
            </div>
          ))}
          <Button
            type="dashed"
            icon={<Plus size={14} />}
            disabled={disabled}
            onClick={() => {
              const next: SandboxPackageInitializationAction[] = [
                ...initialization,
                {
                  id: `init-${initialization.length + 1}`,
                  kind: 'ensureDirectories',
                  targetPaths: ['/workspace'],
                  revision: '1'
                }
              ];
              onChange(patchSpec(manifest, { initialization: next }));
            }}
          >
            添加初始化
          </Button>
        </Space>
      </Form.Item>

      <Form.Item label="配置投影" data-field="spec.configProjection">
        <Form
          component={false}
          disabled={disabled}
          initialValues={{ projections }}
          key={projections.length}
        >
          <Form.List name="projections" initialValue={projections}>
            {(fields, { add, remove }) => (
              <Space orientation="vertical" size={12} className="agent-sandbox-list-stack">
                {fields.map((field, index) => {
                  const target = projections[index];
                  if (!target) return null;
                  return (
                    <div key={field.key} className="agent-sandbox-list-card">
                      <Row gutter={[12, 0]}>
                        <Col xs={24} md={8}>
                          <Form.Item label="目标路径" required>
                            <Input
                              aria-label={`投影目标路径 ${index + 1}`}
                              value={target.targetPath}
                              onChange={(event) => {
                                const next = [...projections];
                                next[index] = { ...target, targetPath: event.target.value };
                                onChange(patchSpec(manifest, { configProjection: next }));
                              }}
                            />
                          </Form.Item>
                        </Col>
                        <Col xs={24} md={8}>
                          <SandboxLockedControl
                            label="格式"
                            reason={LOCK_REASON_CONFIG_FORMAT_JSON}
                          >
                            <Select
                              value="json"
                              disabled
                              options={[{ value: 'json', label: 'json' }]}
                              aria-label={`投影格式 ${index + 1}`}
                            />
                          </SandboxLockedControl>
                        </Col>
                        <Col xs={24} md={8}>
                          <Form.Item label="策略" required>
                            <Select
                              aria-label={`投影策略 ${index + 1}`}
                              value={target.strategy}
                              options={CONFIG_STRATEGY_OPTIONS}
                              onChange={(strategy) => {
                                const next = [...projections];
                                next[index] = { ...target, strategy };
                                onChange(patchSpec(manifest, { configProjection: next }));
                              }}
                            />
                          </Form.Item>
                        </Col>
                      </Row>
                      <Form.List name={[field.name, 'mappings']}>
                        {(mappingFields, mappingOps) => (
                          <Space
                            orientation="vertical"
                            size={8}
                            className="agent-sandbox-list-stack"
                          >
                            {mappingFields.map((mappingField, mappingIndex) => {
                              const mapping = target.mappings[mappingIndex];
                              if (!mapping) return null;
                              const pointerError = validateJsonPointer(mapping.pointer);
                              return (
                                <Row gutter={[8, 0]} key={mappingField.key}>
                                  <Col xs={24} md={7}>
                                    <Input
                                      aria-label={`投影源 ${index + 1}-${mappingIndex + 1}`}
                                      placeholder="源"
                                      value={mapping.source}
                                      onChange={(event) => {
                                        const next = [...projections];
                                        const mappings = [...target.mappings];
                                        mappings[mappingIndex] = {
                                          ...mapping,
                                          source: event.target.value
                                        };
                                        next[index] = { ...target, mappings };
                                        onChange(patchSpec(manifest, { configProjection: next }));
                                      }}
                                    />
                                  </Col>
                                  <Col xs={24} md={9}>
                                    <Form.Item
                                      validateStatus={pointerError ? 'error' : undefined}
                                      help={pointerError}
                                      style={{ marginBottom: 0 }}
                                    >
                                      <Input
                                        aria-label={`投影指针 ${index + 1}-${mappingIndex + 1}`}
                                        placeholder="JSON Pointer"
                                        value={mapping.pointer}
                                        onChange={(event) => {
                                          const next = [...projections];
                                          const mappings = [...target.mappings];
                                          mappings[mappingIndex] = {
                                            ...mapping,
                                            pointer: event.target.value
                                          };
                                          next[index] = { ...target, mappings };
                                          onChange(patchSpec(manifest, { configProjection: next }));
                                        }}
                                      />
                                    </Form.Item>
                                  </Col>
                                  <Col xs={24} md={6}>
                                    <Select
                                      allowClear
                                      aria-label={`投影合并 ${index + 1}-${mappingIndex + 1}`}
                                      placeholder="合并"
                                      value={mapping.merge || undefined}
                                      options={[
                                        { value: 'replace', label: 'replace' },
                                        { value: 'append-by-key', label: 'append-by-key' }
                                      ]}
                                      onChange={(merge) => {
                                        const next = [...projections];
                                        const mappings = [...target.mappings];
                                        mappings[mappingIndex] = {
                                          ...mapping,
                                          merge: (merge as '' | 'replace' | 'append-by-key') || ''
                                        };
                                        next[index] = { ...target, mappings };
                                        onChange(patchSpec(manifest, { configProjection: next }));
                                      }}
                                    />
                                  </Col>
                                  <Col xs={24} md={2}>
                                    <ConfirmActionButton
                                      type="text"
                                      icon={<Trash2 size={14} />}
                                      onConfirm={() => {
                                        mappingOps.remove(mappingIndex);
                                        const next = [...projections];
                                        next[index] = {
                                          ...target,
                                          mappings: target.mappings.filter(
                                            (_, i) => i !== mappingIndex
                                          )
                                        };
                                        onChange(patchSpec(manifest, { configProjection: next }));
                                      }}
                                    />
                                  </Col>
                                </Row>
                              );
                            })}
                            <Button
                              type="dashed"
                              size="small"
                              icon={<Plus size={12} />}
                              onClick={() => {
                                mappingOps.add();
                                const next = [...projections];
                                next[index] = {
                                  ...target,
                                  mappings: [
                                    ...target.mappings,
                                    { source: '', pointer: '/', merge: '' }
                                  ]
                                };
                                onChange(patchSpec(manifest, { configProjection: next }));
                              }}
                            >
                              添加映射
                            </Button>
                          </Space>
                        )}
                      </Form.List>
                      <ConfirmActionButton
                        type="link"
                        icon={<Trash2 size={14} />}
                        onConfirm={() => {
                          remove(index);
                          onChange(
                            patchSpec(manifest, {
                              configProjection: projections.filter((_, i) => i !== index)
                            })
                          );
                        }}
                      >
                        删除投影
                      </ConfirmActionButton>
                    </div>
                  );
                })}
                <Button
                  type="dashed"
                  icon={<Plus size={14} />}
                  onClick={() => {
                    add();
                    const next: SandboxPackageConfigProjectionTarget[] = [
                      ...projections,
                      {
                        targetPath: '/config/app.json',
                        format: 'json',
                        strategy: 'merge',
                        mappings: [{ source: 'config', pointer: '/', merge: 'replace' }]
                      }
                    ];
                    onChange(patchSpec(manifest, { configProjection: next }));
                  }}
                >
                  添加配置投影
                </Button>
              </Space>
            )}
          </Form.List>
        </Form>
      </Form.Item>

      <Row gutter={[16, 0]}>
        <Col xs={24} md={8}>
          <SandboxLockedControl
            label="重启保留数据"
            reason={LOCK_REASON_PRESERVE_DATA}
            field="spec.lifecycle"
          >
            <Switch checked disabled aria-label="重启保留数据" />
          </SandboxLockedControl>
        </Col>
        <Col xs={24} md={8}>
          <SandboxLockedControl label="替换保留数据" reason={LOCK_REASON_PRESERVE_DATA}>
            <Switch checked disabled aria-label="替换保留数据" />
          </SandboxLockedControl>
        </Col>
        <Col xs={24} md={8}>
          <SandboxLockedControl label="回滚保留数据" reason={LOCK_REASON_PRESERVE_DATA}>
            <Switch checked disabled aria-label="回滚保留数据" />
          </SandboxLockedControl>
        </Col>
        <Col xs={24} md={8}>
          <Form.Item label="停止信号" required data-field="spec.lifecycle">
            <Select
              aria-label="停止信号"
              value={manifest.spec.lifecycle.stopSignal}
              options={STOP_SIGNAL_OPTIONS}
              onChange={(stopSignal) =>
                onChange(
                  patchSpec(manifest, {
                    lifecycle: {
                      ...manifest.spec.lifecycle,
                      stopSignal,
                      preserveDataOnRestart: true,
                      preserveDataOnReplace: true,
                      preserveDataOnRollback: true
                    }
                  })
                )
              }
            />
          </Form.Item>
        </Col>
        <Col xs={24} md={8}>
          <Form.Item label="启动宽限">
            <SandboxUnitInputNumber
              aria-label="启动宽限"
              min={0}
              className="agent-sandbox-full-width"
              value={manifest.spec.lifecycle.startupGraceSeconds}
              onChange={(startupGraceSeconds) => {
                if (typeof startupGraceSeconds !== 'number') return;
                onChange(
                  patchSpec(manifest, {
                    lifecycle: {
                      ...manifest.spec.lifecycle,
                      startupGraceSeconds,
                      preserveDataOnRestart: true,
                      preserveDataOnReplace: true,
                      preserveDataOnRollback: true
                    }
                  })
                );
              }}
              unit="秒"
            />
          </Form.Item>
        </Col>
        <Col xs={24} md={8}>
          <Form.Item label="停止截止">
            <SandboxUnitInputNumber
              aria-label="停止截止"
              min={1}
              className="agent-sandbox-full-width"
              value={manifest.spec.lifecycle.stopDeadlineSeconds}
              onChange={(stopDeadlineSeconds) => {
                if (typeof stopDeadlineSeconds !== 'number') return;
                onChange(
                  patchSpec(manifest, {
                    lifecycle: {
                      ...manifest.spec.lifecycle,
                      stopDeadlineSeconds,
                      preserveDataOnRestart: true,
                      preserveDataOnReplace: true,
                      preserveDataOnRollback: true
                    }
                  })
                );
              }}
              unit="秒"
            />
          </Form.Item>
        </Col>
        <Col xs={24} md={8}>
          <Form.Item label="配置策略" required data-field="spec.configuration">
            <Select
              aria-label="配置策略"
              value={manifest.spec.configuration.strategy}
              options={CONFIG_STRATEGY_OPTIONS}
              onChange={(strategy) =>
                onChange(
                  patchSpec(manifest, {
                    configuration: {
                      ...manifest.spec.configuration,
                      strategy,
                      atomicWrite: true
                    }
                  })
                )
              }
            />
          </Form.Item>
        </Col>
        <Col xs={24} md={8}>
          <Form.Item label="变更影响" required>
            <Select
              aria-label="配置变更影响"
              value={manifest.spec.configuration.changeImpact}
              options={CONFIG_IMPACT_OPTIONS}
              onChange={(changeImpact) =>
                onChange(
                  patchSpec(manifest, {
                    configuration: {
                      ...manifest.spec.configuration,
                      changeImpact,
                      atomicWrite: true
                    }
                  })
                )
              }
            />
          </Form.Item>
        </Col>
        <Col xs={24} md={8}>
          <SandboxLockedControl
            label="原子写入"
            reason={LOCK_REASON_ATOMIC_WRITE}
            field="spec.configuration"
          >
            <Switch checked disabled aria-label="原子写入" />
          </SandboxLockedControl>
        </Col>
      </Row>

      <Row gutter={[16, 0]}>
        <Col xs={24} md={8}>
          <Form.Item label="模型协议" data-field="spec.modelEgress">
            <Select
              mode="multiple"
              aria-label="模型协议"
              value={modelEgress.protocols ?? []}
              options={MODEL_EGRESS_PROTOCOL_OPTIONS}
              onChange={(protocols) =>
                onChange(
                  patchSpec(manifest, {
                    modelEgress: { ...modelEgress, protocols }
                  })
                )
              }
            />
          </Form.Item>
        </Col>
        <Col xs={24} md={8}>
          <Form.Item label="绑定配置">
            <Select
              allowClear
              aria-label="模型出口绑定配置"
              value={modelEgress.bindingProfile}
              options={MODEL_EGRESS_BINDING_OPTIONS}
              onChange={(bindingProfile) =>
                onChange(
                  patchSpec(manifest, {
                    modelEgress: { ...modelEgress, bindingProfile }
                  })
                )
              }
            />
          </Form.Item>
        </Col>
        <Col xs={24} md={8}>
          <Form.Item label="推荐模型">
            <Select
              mode="tags"
              aria-label="推荐模型"
              value={recommendedModels}
              onChange={(models) => {
                const recommendedDefault =
                  modelEgress.recommendedDefault && models.includes(modelEgress.recommendedDefault)
                    ? modelEgress.recommendedDefault
                    : models[0];
                onChange(
                  patchSpec(manifest, {
                    modelEgress: {
                      ...modelEgress,
                      recommendedModels: models,
                      recommendedDefault
                    }
                  })
                );
              }}
            />
          </Form.Item>
        </Col>
        <Col xs={24} md={8}>
          <Form.Item label="推荐默认">
            <Select
              allowClear
              aria-label="推荐默认模型"
              value={modelEgress.recommendedDefault}
              options={recommendedModels.map((model) => ({ value: model, label: model }))}
              onChange={(recommendedDefault) =>
                onChange(
                  patchSpec(manifest, {
                    modelEgress: { ...modelEgress, recommendedDefault }
                  })
                )
              }
            />
          </Form.Item>
        </Col>
      </Row>
    </Form>
  );
}
