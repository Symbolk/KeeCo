import { Col, Form, InputNumber, Row, Select, Switch } from '@keeco/components/basic';
import { SandboxUnitInputNumber } from './SandboxUnitInputNumber';
import type { SandboxPackageManifest } from '@keeco/shared/api';
import { SandboxLockedControl } from './SandboxLockedControl';
import {
  CAPABILITY_ADD_OPTIONS,
  CAPABILITY_DROP_OPTIONS,
  LOCK_REASON_CAPABILITY_DROP,
  LOCK_REASON_NO_NEW_PRIVILEGES,
  SECCOMP_PROFILE_OPTIONS
} from './sandboxManifestConstants';

export interface SandboxManifestResourcesTabProps {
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

export function SandboxManifestResourcesTab({
  manifest,
  disabled,
  onChange
}: SandboxManifestResourcesTabProps) {
  const resources = manifest.spec.resources;
  const security = manifest.spec.security;

  return (
    <Form
      layout="vertical"
      size="middle"
      disabled={disabled}
      className="agent-sandbox-manifest-tab"
    >
      <Row gutter={[16, 0]}>
        <Col xs={24} md={8}>
          <Form.Item label="CPU" required data-field="spec.resources">
            <SandboxUnitInputNumber
              aria-label="CPU"
              min={1}
              className="agent-sandbox-full-width"
              value={resources.cpuUnits}
              onChange={(cpuUnits) => {
                if (typeof cpuUnits !== 'number') return;
                onChange(patchSpec(manifest, { resources: { ...resources, cpuUnits } }));
              }}
              unit="units"
            />
          </Form.Item>
        </Col>
        <Col xs={24} md={8}>
          <Form.Item label="内存" required>
            <SandboxUnitInputNumber
              aria-label="内存"
              min={32}
              className="agent-sandbox-full-width"
              value={resources.memoryMB}
              onChange={(memoryMB) => {
                if (typeof memoryMB !== 'number') return;
                onChange(patchSpec(manifest, { resources: { ...resources, memoryMB } }));
              }}
              unit="MB"
            />
          </Form.Item>
        </Col>
        <Col xs={24} md={8}>
          <Form.Item label="PID 上限" required>
            <InputNumber
              aria-label="PID 上限"
              min={16}
              className="agent-sandbox-full-width"
              value={resources.pidsLimit}
              onChange={(pidsLimit) => {
                if (typeof pidsLimit !== 'number') return;
                onChange(patchSpec(manifest, { resources: { ...resources, pidsLimit } }));
              }}
            />
          </Form.Item>
        </Col>
        <Col xs={24} md={8}>
          <Form.Item label="临时存储" required>
            <SandboxUnitInputNumber
              aria-label="临时存储"
              min={32}
              className="agent-sandbox-full-width"
              value={resources.ephemeralStorageMB}
              onChange={(ephemeralStorageMB) => {
                if (typeof ephemeralStorageMB !== 'number') return;
                onChange(patchSpec(manifest, { resources: { ...resources, ephemeralStorageMB } }));
              }}
              unit="MB"
            />
          </Form.Item>
        </Col>
        <Col xs={24} md={8}>
          <Form.Item label="共享内存">
            <SandboxUnitInputNumber
              aria-label="共享内存"
              min={0}
              className="agent-sandbox-full-width"
              value={resources.shmSizeMB}
              onChange={(shmSizeMB) =>
                onChange(
                  patchSpec(manifest, {
                    resources: {
                      ...resources,
                      shmSizeMB: typeof shmSizeMB === 'number' ? shmSizeMB : undefined
                    }
                  })
                )
              }
              unit="MB"
            />
          </Form.Item>
        </Col>
        <Col xs={24} md={8}>
          <Form.Item label="打开文件软限制">
            <InputNumber
              aria-label="打开文件软限制"
              min={0}
              className="agent-sandbox-full-width"
              value={resources.openFilesSoftLimit}
              onChange={(openFilesSoftLimit) =>
                onChange(
                  patchSpec(manifest, {
                    resources: {
                      ...resources,
                      openFilesSoftLimit:
                        typeof openFilesSoftLimit === 'number' ? openFilesSoftLimit : undefined
                    }
                  })
                )
              }
            />
          </Form.Item>
        </Col>
        <Col xs={24} md={8}>
          <Form.Item label="打开文件硬限制">
            <InputNumber
              aria-label="打开文件硬限制"
              min={0}
              className="agent-sandbox-full-width"
              value={resources.openFilesHardLimit}
              onChange={(openFilesHardLimit) =>
                onChange(
                  patchSpec(manifest, {
                    resources: {
                      ...resources,
                      openFilesHardLimit:
                        typeof openFilesHardLimit === 'number' ? openFilesHardLimit : undefined
                    }
                  })
                )
              }
            />
          </Form.Item>
        </Col>
      </Row>

      <Row gutter={[16, 0]}>
        <Col xs={24} md={8}>
          <Form.Item label="运行 UID" required data-field="spec.security">
            <InputNumber
              aria-label="运行 UID"
              min={1}
              className="agent-sandbox-full-width"
              value={security.runAs.uid}
              onChange={(uid) => {
                if (typeof uid !== 'number') return;
                onChange(
                  patchSpec(manifest, {
                    security: { ...security, runAs: { ...security.runAs, uid } }
                  })
                );
              }}
            />
          </Form.Item>
        </Col>
        <Col xs={24} md={8}>
          <Form.Item label="运行 GID" required>
            <InputNumber
              aria-label="运行 GID"
              min={1}
              className="agent-sandbox-full-width"
              value={security.runAs.gid}
              onChange={(gid) => {
                if (typeof gid !== 'number') return;
                onChange(
                  patchSpec(manifest, {
                    security: { ...security, runAs: { ...security.runAs, gid } }
                  })
                );
              }}
            />
          </Form.Item>
        </Col>
        <Col xs={24} md={8}>
          <Form.Item label="seccomp" required>
            <Select
              aria-label="seccomp"
              value={security.seccompProfile}
              options={SECCOMP_PROFILE_OPTIONS}
              onChange={(seccompProfile) =>
                onChange(patchSpec(manifest, { security: { ...security, seccompProfile } }))
              }
            />
          </Form.Item>
        </Col>
        <Col xs={24} md={12}>
          <SandboxLockedControl label="capabilityDrop" reason={LOCK_REASON_CAPABILITY_DROP}>
            <Select
              mode="multiple"
              disabled
              value={['ALL']}
              options={CAPABILITY_DROP_OPTIONS}
              aria-label="capabilityDrop"
            />
          </SandboxLockedControl>
        </Col>
        <Col xs={24} md={12}>
          <Form.Item label="capabilityAdd">
            <Select
              mode="multiple"
              aria-label="capabilityAdd"
              value={security.capabilityAdd ?? []}
              options={CAPABILITY_ADD_OPTIONS}
              onChange={(capabilityAdd) =>
                onChange(
                  patchSpec(manifest, {
                    security: {
                      ...security,
                      capabilityAdd,
                      capabilityDrop: ['ALL'],
                      noNewPrivileges: true
                    }
                  })
                )
              }
            />
          </Form.Item>
        </Col>
        <Col xs={24} md={8}>
          <SandboxLockedControl label="禁止提权" reason={LOCK_REASON_NO_NEW_PRIVILEGES}>
            <Switch checked disabled aria-label="禁止提权" />
          </SandboxLockedControl>
        </Col>
        <Col xs={24} md={8}>
          <Form.Item label="只读根文件系统">
            <Switch
              aria-label="只读根文件系统"
              checked={Boolean(security.readOnlyRootFS)}
              checkedChildren="开"
              unCheckedChildren="关"
              onChange={(readOnlyRootFS) =>
                onChange(
                  patchSpec(manifest, {
                    security: {
                      ...security,
                      readOnlyRootFS,
                      capabilityDrop: ['ALL'],
                      noNewPrivileges: true
                    }
                  })
                )
              }
            />
          </Form.Item>
        </Col>
        <Col xs={24} md={8}>
          <Form.Item label="用户命名空间">
            <Switch
              aria-label="用户命名空间"
              checked={Boolean(security.userNamespace)}
              checkedChildren="开"
              unCheckedChildren="关"
              onChange={(userNamespace) =>
                onChange(
                  patchSpec(manifest, {
                    security: {
                      ...security,
                      userNamespace,
                      capabilityDrop: ['ALL'],
                      noNewPrivileges: true
                    }
                  })
                )
              }
            />
          </Form.Item>
        </Col>
        <Col xs={24} md={8}>
          <Form.Item label="工作负载前降权">
            <Switch
              aria-label="工作负载前降权"
              checked={Boolean(security.dropBeforeWorkload)}
              checkedChildren="开"
              unCheckedChildren="关"
              onChange={(dropBeforeWorkload) =>
                onChange(
                  patchSpec(manifest, {
                    security: {
                      ...security,
                      dropBeforeWorkload,
                      capabilityDrop: ['ALL'],
                      noNewPrivileges: true
                    }
                  })
                )
              }
            />
          </Form.Item>
        </Col>
        <Col xs={24} md={16}>
          <Form.Item label="附加组">
            <Select
              mode="tags"
              aria-label="附加组"
              tokenSeparators={[',', ' ']}
              value={(security.additionalGroups ?? []).map(String)}
              onChange={(values) => {
                const additionalGroups = values
                  .map((value) => Number(value))
                  .filter((value) => Number.isFinite(value));
                onChange(
                  patchSpec(manifest, {
                    security: {
                      ...security,
                      additionalGroups,
                      capabilityDrop: ['ALL'],
                      noNewPrivileges: true
                    }
                  })
                );
              }}
            />
          </Form.Item>
        </Col>
      </Row>
    </Form>
  );
}
