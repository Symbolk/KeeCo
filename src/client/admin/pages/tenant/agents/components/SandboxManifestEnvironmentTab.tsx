import type { AgentSpec } from '@keeco/shared/agent-lifecycle';
import type { SandboxPackageManifest, SandboxPackageOperatorConfigItem } from '@keeco/shared/api';
import {
  isValidSecretRef,
  literalConfigExpression,
  readArtifactConfiguration,
  readConfigurationLiteral,
  readConfigurationSecretRef,
  writeArtifactConfiguration
} from '@keeco/shared/authoring/agentWorkflow/model/sandboxWorkspaceSpec';
import { ConfirmActionButton } from '@keeco/components/basic/ConfirmActionButton';
import {
  Button,
  Col,
  Form,
  Input,
  InputNumber,
  Row,
  Select,
  Space,
  Switch,
  Typography
} from '@keeco/components/basic';
import { Plus, Trash2 } from 'lucide-react';
import { KeyValueEditor } from '@keeco/components/advanced/KeyValueEditor';
import type { KeyValueEntry } from '@keeco/components/advanced/keyValueText';
import { CONFIG_IMPACT_OPTIONS, OPERATOR_CONFIG_TYPE_OPTIONS } from './sandboxManifestConstants';

const { Text } = Typography;

export interface SandboxManifestEnvironmentTabProps {
  manifest: SandboxPackageManifest;
  spec: AgentSpec;
  disabled?: boolean;
  onManifestChange: (manifest: SandboxPackageManifest) => void;
  onSpecChange: (spec: AgentSpec) => void;
}

function patchSpec(
  manifest: SandboxPackageManifest,
  patch: Partial<SandboxPackageManifest['spec']>
): SandboxPackageManifest {
  return { ...manifest, spec: { ...manifest.spec, ...patch } };
}

export function SandboxManifestEnvironmentTab({
  manifest,
  spec,
  disabled,
  onManifestChange,
  onSpecChange
}: SandboxManifestEnvironmentTabProps) {
  const environment = (manifest.spec.process.environment ?? []) as KeyValueEntry[];
  const operatorConfig = manifest.spec.operatorConfig ?? [];
  const configuration = readArtifactConfiguration(spec);
  const envNames = new Set(environment.map((entry) => entry.name).filter(Boolean));

  function upsertOperatorValue(name: string, type: string, value: string) {
    const next = configuration.filter((item) => item.name !== name);
    if (value.trim()) {
      next.push({ name, value: literalConfigExpression(value, type) });
    }
    onSpecChange(writeArtifactConfiguration(spec, next));
  }

  function upsertOperatorSecret(name: string, secretRef: string) {
    const next = configuration.filter((item) => item.name !== name);
    const trimmed = secretRef.trim();
    if (trimmed) next.push({ name, secretRef: trimmed });
    onSpecChange(writeArtifactConfiguration(spec, next));
  }

  return (
    <Space orientation="vertical" size={16} className="agent-sandbox-list-stack">
      <div data-field="spec.process.environment">
        <KeyValueEditor
          title="进程环境变量（AgentHub 草稿）"
          value={environment}
          disabled={disabled}
          sourceEditable
          onChange={(entries) =>
            onManifestChange(
              patchSpec(manifest, {
                process: {
                  ...manifest.spec.process,
                  environment: entries
                }
              })
            )
          }
        />
      </div>

      <Form layout="vertical" size="middle" disabled={disabled} data-field="spec.operatorConfig">
        <Form.Item label="可配置参数声明（AgentHub 草稿）">
          <Space orientation="vertical" size={12} className="agent-sandbox-list-stack">
            {operatorConfig.map((item, index) => {
              const nameCollision = item.name && envNames.has(item.name);
              return (
                <div key={`${item.name}-${index}`} className="agent-sandbox-list-card">
                  <Row gutter={[12, 0]}>
                    <Col xs={24} md={8}>
                      <Form.Item
                        label="名称"
                        required
                        validateStatus={nameCollision ? 'error' : undefined}
                        help={nameCollision ? '不能与环境变量同名' : undefined}
                      >
                        <Input
                          aria-label={`运维参数名称 ${index + 1}`}
                          value={item.name}
                          onChange={(event) => {
                            const next = [...operatorConfig];
                            next[index] = { ...item, name: event.target.value };
                            onManifestChange(patchSpec(manifest, { operatorConfig: next }));
                          }}
                        />
                      </Form.Item>
                    </Col>
                    <Col xs={24} md={4}>
                      <Form.Item label="类型" required>
                        <Select
                          aria-label={`运维参数类型 ${index + 1}`}
                          value={item.type}
                          options={OPERATOR_CONFIG_TYPE_OPTIONS}
                          onChange={(type) => {
                            const next = [...operatorConfig];
                            next[index] = { ...item, type };
                            onManifestChange(patchSpec(manifest, { operatorConfig: next }));
                          }}
                        />
                      </Form.Item>
                    </Col>
                    <Col xs={24} md={6}>
                      <Form.Item label="默认值">
                        {item.type === 'bool' ? (
                          <Switch
                            aria-label={`运维参数默认 ${index + 1}`}
                            checked={item.default === 'true' || item.default === '1'}
                            onChange={(checked) => {
                              const next = [...operatorConfig];
                              next[index] = {
                                ...item,
                                default: checked ? 'true' : 'false'
                              };
                              onManifestChange(patchSpec(manifest, { operatorConfig: next }));
                            }}
                          />
                        ) : item.type === 'number' ? (
                          <InputNumber
                            aria-label={`运维参数默认 ${index + 1}`}
                            className="agent-sandbox-full-width"
                            value={
                              item.default !== undefined && item.default !== ''
                                ? Number(item.default)
                                : undefined
                            }
                            onChange={(value) => {
                              const next = [...operatorConfig];
                              next[index] = {
                                ...item,
                                default: typeof value === 'number' ? String(value) : undefined
                              };
                              onManifestChange(patchSpec(manifest, { operatorConfig: next }));
                            }}
                          />
                        ) : (
                          <Input
                            aria-label={`运维参数默认 ${index + 1}`}
                            value={item.default ?? ''}
                            onChange={(event) => {
                              const next = [...operatorConfig];
                              next[index] = { ...item, default: event.target.value };
                              onManifestChange(patchSpec(manifest, { operatorConfig: next }));
                            }}
                          />
                        )}
                      </Form.Item>
                    </Col>
                    <Col xs={24} md={3}>
                      <Form.Item label="必需">
                        <Switch
                          aria-label={`运维参数必需 ${index + 1}`}
                          checked={item.required}
                          onChange={(required) => {
                            const next = [...operatorConfig];
                            next[index] = { ...item, required };
                            onManifestChange(patchSpec(manifest, { operatorConfig: next }));
                          }}
                        />
                      </Form.Item>
                    </Col>
                    <Col xs={24} md={3}>
                      <Form.Item label="敏感">
                        <Switch
                          aria-label={`运维参数敏感 ${index + 1}`}
                          checked={item.sensitive}
                          onChange={(sensitive) => {
                            const next = [...operatorConfig];
                            next[index] = { ...item, sensitive };
                            onManifestChange(patchSpec(manifest, { operatorConfig: next }));
                          }}
                        />
                      </Form.Item>
                    </Col>
                    <Col xs={24} md={6}>
                      <Form.Item label="变更影响" required>
                        <Select
                          aria-label={`运维参数变更影响 ${index + 1}`}
                          value={item.changeImpact}
                          options={CONFIG_IMPACT_OPTIONS}
                          onChange={(changeImpact) => {
                            const next = [...operatorConfig];
                            next[index] = { ...item, changeImpact };
                            onManifestChange(patchSpec(manifest, { operatorConfig: next }));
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
                      onManifestChange(
                        patchSpec(manifest, {
                          operatorConfig: operatorConfig.filter((_, i) => i !== index)
                        })
                      )
                    }
                  >
                    删除声明
                  </ConfirmActionButton>
                </div>
              );
            })}
            <Button
              type="dashed"
              icon={<Plus size={14} />}
              disabled={disabled}
              onClick={() => {
                const next: SandboxPackageOperatorConfigItem[] = [
                  ...operatorConfig,
                  {
                    name: `OPERATOR_${operatorConfig.length + 1}`,
                    type: 'string',
                    required: false,
                    sensitive: false,
                    changeImpact: 'reload'
                  }
                ];
                onManifestChange(patchSpec(manifest, { operatorConfig: next }));
              }}
            >
              添加可配置参数
            </Button>
          </Space>
        </Form.Item>
      </Form>

      <div className="agent-sandbox-l1-operator-block">
        <Text strong>发布默认值（AgentHub 条目）</Text>
        <Text type="secondary" className="agent-sandbox-l1-operator-hint">
          默认值随版本发布；租户运行覆盖值可在“使用配置”中调整
        </Text>
        <Form layout="vertical" size="middle" disabled={disabled}>
          {operatorConfig.length === 0 ? (
            <Form.Item>
              <Input disabled placeholder="请先声明可配置参数" />
            </Form.Item>
          ) : (
            <Row gutter={[16, 0]}>
              {operatorConfig.map((item) => {
                const binding = configuration.find((entry) => entry.name === item.name);
                if (item.sensitive) {
                  const secretRef = readConfigurationSecretRef(binding);
                  return (
                    <Col xs={24} md={12} key={item.name}>
                      <Form.Item
                        label={item.name}
                        required={item.required}
                        validateStatus={
                          secretRef && !isValidSecretRef(secretRef) ? 'error' : undefined
                        }
                        help={
                          secretRef && !isValidSecretRef(secretRef)
                            ? '请填写 secret://… 引用'
                            : undefined
                        }
                      >
                        <Input
                          aria-label={`实例运维值 ${item.name}`}
                          placeholder="secret://scope/name"
                          value={secretRef}
                          onChange={(event) => upsertOperatorSecret(item.name, event.target.value)}
                        />
                      </Form.Item>
                    </Col>
                  );
                }
                if (item.type === 'bool') {
                  const literal = readConfigurationLiteral(binding);
                  const checked =
                    literal !== ''
                      ? literal === 'true'
                      : item.default === 'true' || item.default === '1';
                  return (
                    <Col xs={24} md={12} key={item.name}>
                      <Form.Item label={item.name} required={item.required}>
                        <Switch
                          aria-label={`实例运维值 ${item.name}`}
                          checked={checked}
                          checkedChildren="开"
                          unCheckedChildren="关"
                          onChange={(value) =>
                            upsertOperatorValue(item.name, 'bool', value ? 'true' : 'false')
                          }
                        />
                      </Form.Item>
                    </Col>
                  );
                }
                if (item.type === 'number') {
                  const literal = readConfigurationLiteral(binding);
                  return (
                    <Col xs={24} md={12} key={item.name}>
                      <Form.Item label={item.name} required={item.required}>
                        <InputNumber
                          aria-label={`实例运维值 ${item.name}`}
                          className="agent-sandbox-full-width"
                          value={literal !== '' ? Number(literal) : undefined}
                          placeholder={item.default}
                          onChange={(value) =>
                            upsertOperatorValue(
                              item.name,
                              'number',
                              typeof value === 'number' ? String(value) : ''
                            )
                          }
                        />
                      </Form.Item>
                    </Col>
                  );
                }
                return (
                  <Col xs={24} md={12} key={item.name}>
                    <Form.Item label={item.name} required={item.required}>
                      <Input
                        aria-label={`实例运维值 ${item.name}`}
                        placeholder={item.default || 'string'}
                        value={readConfigurationLiteral(binding)}
                        onChange={(event) =>
                          upsertOperatorValue(item.name, 'string', event.target.value)
                        }
                      />
                    </Form.Item>
                  </Col>
                );
              })}
            </Row>
          )}
        </Form>
      </div>
    </Space>
  );
}
