import { useManagementFormDraft } from '@keeco/shared/auth/managementDrafts';
import { ContentState } from '@keeco/components/basic/ContentState';
import { PrimaryActionButton } from '@keeco/components/basic';
import { Alert, App, Button, Form, Input, Radio, Space, Typography } from '@keeco/components/basic';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { agentLifecycleApi } from '@keeco/plugins/builtin/authoring/client/api/agentLifecycle';
import { createClientIdempotencyKey } from '@keeco/shared/api';
import {
  useCreateAgent,
  useStartAgentConstruction
} from '@keeco/plugins/builtin/authoring/client/hooks/agentLifecycle';
import { ProPageContainer } from '@keeco/components/advanced';
import { buildAgentKey } from '@keeco/plugins/builtin/authoring/client/agentWorkflow/authoringIdentity';
import { agentImportStudioPath, agentLibraryPath, agentStudioPath } from './agentRoutes';
import { createInitialAgentSpec } from '@keeco/plugins/builtin/authoring/client/agentWorkflow/model/agentDraftFactory';
import './agentImportStudio.css';
import { useAdminRouteQuery } from '../../../routing';

type ImportStudioKind = 'git' | 'source';

interface ImportStudioValues {
  name: string;
  repositoryUrl?: string;
  commitSha?: string;
  buildPlan?: 'none' | 'dockerfile' | 'buildpacks';
}

function createGitAgentSpec(name: string, repositoryUrl: string) {
  return createInitialAgentSpec({
    key: buildAgentKey(name),
    name,
    goal: `从 Git 仓库 ${repositoryUrl} 导入的智能体`,
    sandbox: true
  });
}

function GitImportStudioPage() {
  const { tid: tenantId } = useAdminRouteQuery();
  const navigate = useNavigate();
  const [, setSearchParams] = useSearchParams();
  const { message } = App.useApp();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const createAgent = useCreateAgent();
  const startConstruction = useStartAgentConstruction();

  const pageDraft = useManagementFormDraft(true, pending);
  async function submit(values: ImportStudioValues) {
    const name = values.name.trim();
    setPending(true);
    setError(undefined);
    try {
      const repositoryUrl = values.repositoryUrl?.trim() ?? '';
      const agent = await createAgent.mutateAsync({
        name,
        spec: createGitAgentSpec(name, repositoryUrl)
      });
      const draft = await agentLifecycleApi.getDraft(agent.id);
      const run = await startConstruction.mutateAsync({
        agentId: agent.id,
        body: {
          expectedDraftVersion: draft.version,
          idempotencyKey: createClientIdempotencyKey('git-construction'),
          source: {
            kind: 'git',
            version: 'git/v2',
            git: {
              repositoryUrl,
              commitSha: values.commitSha?.trim() ?? '',
              ...(values.buildPlan && values.buildPlan !== 'none'
                ? {
                    buildPlan: {
                      kind: values.buildPlan,
                      descriptorPath:
                        values.buildPlan === 'dockerfile' ? 'Dockerfile' : 'project.toml'
                    }
                  }
                : {})
            }
          }
        }
      });
      pageDraft.saved(() => setSearchParams({ id: agent.id, run: run.id }, { replace: true }));
      void message.success('Git 接入任务已创建');
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : '创建 Git 接入任务失败');
    } finally {
      setPending(false);
    }
  }

  return (
    <ProPageContainer surface="admin" className="agent-import-studio-page">
      <section className="agent-git-import-form" aria-label="从 Git 仓库导入">
        <Typography.Title level={5}>从 Git 仓库导入</Typography.Title>
        <Form<ImportStudioValues>
          onValuesChange={pageDraft.changed}
          layout="vertical"
          onFinish={(values) => void submit(values)}
        >
          <Form.Item
            name="name"
            label="智能体名称"
            rules={[{ required: true, whitespace: true, message: '请输入智能体名称' }]}
          >
            <Input maxLength={100} showCount />
          </Form.Item>
          <Form.Item
            name="repositoryUrl"
            label="Git 仓库"
            rules={[{ required: true, type: 'url', message: '请输入完整仓库地址' }]}
          >
            <Input placeholder="https://git.example.com/team/agent.git" />
          </Form.Item>
          <Form.Item
            name="commitSha"
            label="Commit SHA"
            rules={[
              {
                required: true,
                pattern: /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/,
                message: '请输入完整 Commit SHA'
              }
            ]}
          >
            <Input placeholder="固定的 40 或 64 位 Commit SHA" />
          </Form.Item>
          <Form.Item name="buildPlan" label="构建方式" initialValue="none">
            <Radio.Group
              options={[
                { label: '仅导入工作流', value: 'none' },
                { label: 'Dockerfile', value: 'dockerfile' },
                { label: '自动识别', value: 'buildpacks' }
              ]}
            />
          </Form.Item>
          {error ? <Alert showIcon type="error" title={error} /> : null}
          <Space className="agent-git-import-actions">
            <Button
              type="text"
              disabled={pending}
              onClick={() => navigate(agentLibraryPath(tenantId))}
            >
              返回
            </Button>
            <PrimaryActionButton htmlType="submit" loading={pending}>
              开始导入
            </PrimaryActionButton>
          </Space>
        </Form>
      </section>
    </ProPageContainer>
  );
}

export default function AgentImportStudioPage({ kind }: { kind: ImportStudioKind }) {
  if (kind === 'source') return <SourceImportUnavailable />;
  return <GitImportStudioPage />;
}

function SourceImportUnavailable() {
  const navigate = useNavigate();
  const { tid: tenantId } = useAdminRouteQuery();
  return (
    <ProPageContainer surface="admin" workspace>
      <ContentState
        layout="fill"
        title="源代码包导入尚未开放"
        description="可从空白配置开始，或使用 Git 仓库导入。"
        actions={
          <Space>
            <Button type="text" onClick={() => navigate(agentLibraryPath(tenantId))}>
              返回智能体管理
            </Button>
            <Button
              variant="outlined"
              onClick={() => navigate(agentImportStudioPath(tenantId, 'git'))}
            >
              Git 仓库导入
            </Button>
            <Button type="primary" onClick={() => navigate(agentStudioPath(tenantId))}>
              从空白配置开始
            </Button>
          </Space>
        }
      />
    </ProPageContainer>
  );
}
