import { useManagementFormDraft } from '@keeco/shared/auth/managementDrafts';
import { interfaceLocale } from '@keeco/shared/interfaceLocale';
import { assetDisplayView } from '@keeco/shared/assetLocalization';
import { PrimaryActionButton } from '@keeco/components/basic';
import { Alert, App, Button, Form, Select, Space, Typography } from '@keeco/components/basic';
import { useState } from 'react';
import type { Agent } from '@keeco/shared/api/types/agentLifecycle';
import type { AgentVisibilityScope } from '@keeco/shared/api';
import {
  useAgentReleaseCatalog,
  useCreateAgentGrant
} from '@keeco/plugins/builtin/agents/client/hooks/catalog';
import { useUsers } from '@keeco/shared/hooks';
import { VISIBILITY_SCOPE_OPTIONS } from './sandboxManifestConstants';

interface GrantValues {
  releaseId: string;
  scope: AgentVisibilityScope;
  userIds?: string[];
}

export function AgentGrantCreatePanel({ agent }: { agent: Agent }) {
  const { message } = App.useApp();
  const releasesQuery = useAgentReleaseCatalog();
  const createGrant = useCreateAgentGrant();
  const [form] = Form.useForm<GrantValues>();
  const scope = Form.useWatch('scope', form);
  const usersQuery = useUsers({ enabled: scope === 'users' });
  const [error, setError] = useState<string>();
  const releases = (releasesQuery.data ?? [])
    .filter((release) => release.agentId === agent.id && release.status === 'published')
    .sort((left, right) => right.publishedAt.localeCompare(left.publishedAt));

  const pageDraft = useManagementFormDraft(true, createGrant.isPending);
  async function authorize(values: GrantValues) {
    setError(undefined);
    try {
      await createGrant.mutateAsync({
        releaseId: values.releaseId,
        body: {
          displayName: assetDisplayView(agent).name,
          visibility: {
            scope: values.scope,
            userIds: values.scope === 'users' ? (values.userIds ?? []) : []
          },
          pinned: false
        }
      });
      pageDraft.saved();
      void message.success('授权已创建');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '授权失败，请重试');
    }
  }

  if (releasesQuery.error) {
    return (
      <Alert
        type="error"
        showIcon
        title="发布版本加载失败"
        action={<Button onClick={() => void releasesQuery.refetch()}>重试</Button>}
      />
    );
  }
  if (!releasesQuery.isLoading && releases.length === 0) {
    return (
      <Alert
        type="info"
        showIcon
        title="请先发布智能体"
        description="发布后即可设置可见范围。"
        action={<Button onClick={() => void releasesQuery.refetch()}>刷新发布版本</Button>}
      />
    );
  }

  return (
    <Space orientation="vertical" size="large" style={{ width: '100%' }}>
      {error ? <Alert type="error" showIcon title={error} /> : null}
      <Form<GrantValues>
        onValuesChange={pageDraft.changed}
        form={form}
        layout="vertical"
        initialValues={{ scope: 'private' }}
        disabled={createGrant.isPending}
        onFinish={(values) => void authorize(values)}
      >
        <Form.Item
          name="releaseId"
          label="发布版本"
          rules={[{ required: true, message: '请选择已发布版本' }]}
        >
          <Select
            aria-label="发布版本"
            placeholder="选择已发布版本"
            loading={releasesQuery.isLoading}
            options={releases.map((release) => ({
              value: release.releaseId,
              label: `${release.channel} · ${new Date(release.publishedAt).toLocaleString(interfaceLocale())} · ${release.releaseId.slice(-8)}`
            }))}
          />
        </Form.Item>
        <Form.Item name="scope" label="可见范围" rules={[{ required: true }]}>
          <Select aria-label="可见范围" options={VISIBILITY_SCOPE_OPTIONS} />
        </Form.Item>
        {scope === 'users' ? (
          <Form.Item
            name="userIds"
            label="可见成员"
            rules={[{ required: true, type: 'array', min: 1, message: '请至少选择一名成员' }]}
          >
            <Select
              aria-label="可见成员"
              mode="multiple"
              loading={usersQuery.isLoading}
              options={(usersQuery.data ?? []).map((user) => ({
                value: user.id,
                label: user.displayName || user.email || user.id
              }))}
            />
          </Form.Item>
        ) : null}
        <PrimaryActionButton
          htmlType="submit"
          loading={createGrant.isPending}
          disabled={releasesQuery.isLoading || !releases.length}
        >
          创建授权
        </PrimaryActionButton>
        <Typography.Text type="secondary">
          授权不自动开放模型、应用或数据访问；实际执行仍受发起人权限和企业资源策略约束。
        </Typography.Text>
      </Form>
    </Space>
  );
}
