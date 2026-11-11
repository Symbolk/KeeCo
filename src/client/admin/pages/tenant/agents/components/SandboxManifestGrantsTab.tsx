import { App, Button, Col, Divider, Form, Row, Select, Switch } from '@keeco/components/basic';
import { useMemo, useState } from 'react';
import type { AvailableAgentGrant } from '@keeco/shared/api';
import {
  useAgentReleaseCatalog,
  useUpdateAgentGrant,
  useUpgradeAgentGrant
} from '@keeco/plugins/builtin/agents/client/hooks/catalog';
import { useUsers } from '@keeco/shared/hooks';
import { VISIBILITY_SCOPE_OPTIONS } from './sandboxManifestConstants';
import { SandboxInstallationConfigurationPanel } from './SandboxInstallationConfigurationPanel';

export interface SandboxManifestGrantsTabProps {
  grantEntry?: AvailableAgentGrant;
  packageKey?: string;
  disabled?: boolean;
}

export function SandboxManifestGrantsTab({
  grantEntry,
  packageKey,
  disabled
}: SandboxManifestGrantsTabProps) {
  const { message, modal } = App.useApp();
  const updateGrant = useUpdateAgentGrant();
  const upgradeGrant = useUpgradeAgentGrant();
  const usersQuery = useUsers({ enabled: Boolean(grantEntry) });
  const releasesQuery = useAgentReleaseCatalog(packageKey);
  const [upgradeReleaseId, setUpgradeReleaseId] = useState<string>();

  const grant = grantEntry?.grant;
  const [choosingMembers, setChoosingMembers] = useState(false);
  const userOptions = useMemo(
    () =>
      (usersQuery.data ?? []).map((user) => ({
        value: user.id,
        label: user.displayName || user.email || user.id
      })),
    [usersQuery.data]
  );
  const releaseOptions = useMemo(() => {
    const rows = releasesQuery.data ?? [];
    return rows
      .filter((release) => release.agentId === grant?.agentId && release.status === 'published')
      .filter((release) => release.releaseId !== grant?.currentReleaseId)
      .map((release) => ({
        value: release.releaseId,
        label: `${release.name} · ${release.channel} · ${release.releaseId.slice(0, 8)}`
      }));
  }, [grant?.currentReleaseId, grant?.agentId, releasesQuery.data]);

  if (!grant) {
    return (
      <Form layout="vertical" disabled>
        <Form.Item label="成员可见范围">
          <Select placeholder="尚未发布；发布到 AgentHub 后可配置" disabled />
        </Form.Item>
      </Form>
    );
  }

  const activeGrant = grant;

  async function persist(body: Parameters<typeof updateGrant.mutateAsync>[0]['body']) {
    try {
      await updateGrant.mutateAsync({ grantId: activeGrant.grantId, body });
      void message.success('使用范围已更新');
    } catch (error) {
      void message.error(error instanceof Error ? error.message : '使用范围更新失败');
    }
  }

  function confirmUpgrade() {
    if (!upgradeReleaseId) {
      void message.warning('请选择目标发布');
      return;
    }
    modal.confirm({
      title: '升级到发布',
      content: `将 ${activeGrant.displayName || activeGrant.grantId} 切换到所选发布版本，下次打开时将使用新版本。`,
      okText: '确认升级',
      cancelText: '取消',
      onOk: async () => {
        try {
          await upgradeGrant.mutateAsync({
            grantId: activeGrant.grantId,
            body: { releaseId: upgradeReleaseId }
          });
          void message.success('已升级到所选发布');
          setUpgradeReleaseId(undefined);
        } catch (error) {
          void message.error(error instanceof Error ? error.message : '升级失败');
          throw error;
        }
      }
    });
  }

  return (
    <>
      <Form layout="vertical" size="middle" disabled={disabled || updateGrant.isPending}>
        <Row gutter={[16, 0]}>
          <Col xs={24} md={8}>
            <Form.Item label="启用">
              <Switch
                aria-label="成员可见"
                checked={activeGrant.status === 'enabled'}
                checkedChildren="开"
                unCheckedChildren="关"
                onChange={(enabled) => void persist({ status: enabled ? 'enabled' : 'disabled' })}
              />
            </Form.Item>
          </Col>
          <Col xs={24} md={8}>
            <Form.Item label="置顶">
              <Switch
                aria-label="AgentHub 置顶"
                checked={activeGrant.pinned}
                checkedChildren="开"
                unCheckedChildren="关"
                onChange={(pinned) => void persist({ pinned })}
              />
            </Form.Item>
          </Col>
          <Col xs={24} md={8}>
            <Form.Item label="可见范围">
              <Select
                aria-label="可见范围"
                value={choosingMembers ? 'users' : activeGrant.visibility.scope}
                options={VISIBILITY_SCOPE_OPTIONS}
                onChange={(scope) => {
                  setChoosingMembers(scope === 'users');
                  if (scope !== 'users') void persist({ visibility: { scope, userIds: [] } });
                }}
              />
            </Form.Item>
          </Col>
          {choosingMembers || activeGrant.visibility.scope === 'users' ? (
            <Col xs={24}>
              <Form.Item label="可见成员">
                <Select
                  mode="multiple"
                  aria-label="可见成员"
                  loading={usersQuery.isLoading}
                  value={activeGrant.visibility.userIds}
                  options={userOptions}
                  onChange={(userIds) =>
                    void persist({
                      visibility: { scope: 'users', userIds }
                    })
                  }
                />
              </Form.Item>
            </Col>
          ) : null}
          <Col xs={24} md={16}>
            <Form.Item label="升级到发布">
              <Select
                allowClear
                aria-label="升级到发布"
                placeholder="选择目标发布"
                loading={releasesQuery.isLoading}
                value={upgradeReleaseId}
                options={releaseOptions}
                onChange={setUpgradeReleaseId}
              />
            </Form.Item>
          </Col>
          <Col xs={24} md={8}>
            <Form.Item label=" ">
              <Button
                type="primary"
                disabled={disabled || !upgradeReleaseId || upgradeGrant.isPending}
                loading={upgradeGrant.isPending}
                onClick={confirmUpgrade}
              >
                升级
              </Button>
            </Form.Item>
          </Col>
        </Row>
      </Form>
      {grantEntry?.release.sandbox && activeGrant.installationId ? (
        <>
          <Divider>运行参数</Divider>
          <SandboxInstallationConfigurationPanel
            installationId={activeGrant.installationId}
            disabled={disabled}
          />
        </>
      ) : null}
    </>
  );
}
