import { interfaceLocale } from '@keeco/shared/interfaceLocale';
import { assetDisplayView } from '@keeco/shared/assetLocalization';
import { PrimaryActionButton } from '@keeco/components/basic';
import { Alert, App, Button, Form, Select, Space } from '@keeco/components/basic';
import { useState } from 'react';
import type { Agent, AgentVisibilityScope } from '@keeco/shared/api';
import { useAgentReleaseCatalog, useCreateAgentGrant, useUsers } from '@keeco/shared/hooks';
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
      void message.success('授权已创建，可在协作中添加此智能体');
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
        description="发布成功并同步到目录后，即可设置谁能使用。"
        action={<Button onClick={() => void releasesQuery.refetch()}>刷新发布版本</Button>}
      />
    );
  }

  return (
    <Space orientation="vertical" size="large" style={{ width: '100%' }}>
      <Alert
        type="info"
        showIcon
        title="设置谁可以使用这个智能体"
        description="默认仅自己使用。授权后，可以在协作中选择该智能体；不会改变智能体的发布内容。"
      />
      {error ? <Alert type="error" showIcon title={error} /> : null}
      <Form<GrantValues>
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
      </Form>
    </Space>
  );
}
