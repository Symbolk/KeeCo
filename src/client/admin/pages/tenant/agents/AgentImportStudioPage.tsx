import { Alert, App, Button, Form, Input, Radio, Space, Typography, Upload } from 'antd';
import { ProCard } from '@ant-design/pro-components';
import { FileArchive, GitBranch } from 'lucide-react';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { agentLifecycleApi, createClientIdempotencyKey } from '@tlaic/shared/api';
import { useCreateAgent, useStartAgentConstruction } from '@tlaic/shared/hooks';
import { ProPageContainer } from '@tlaic/shared/ui';
import { buildAgentKey } from '@tlaic/shared/authoring/agentWorkflow/authoringIdentity';
import { agentLibraryPath } from './agentRoutes';
import { createInitialAgentSpec } from '@tlaic/shared/authoring/agentWorkflow/model/agentDraftFactory';
import OciStudioPage from './OciStudioPage';
import './agentImportStudio.css';
import { useAdminRouteQuery } from '../../../routing';

type ImportStudioKind = 'git' | 'oci' | 'source';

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

function SourceImportStudioPage({ kind }: { kind: 'git' | 'source' }) {
  const { tid: tenantId } = useAdminRouteQuery();
  const navigate = useNavigate();
  const [, setSearchParams] = useSearchParams();
  const { message } = App.useApp();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const createAgent = useCreateAgent();
  const startConstruction = useStartAgentConstruction();
  const Icon = kind === 'git' ? GitBranch : FileArchive;

  async function submit(values: ImportStudioValues) {
    const name = values.name.trim();
    if (kind === 'source') {
      setError('源代码包接入尚未开放；请使用平台原生 Studio 或 OCI 镜像接入。');
      return;
    }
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
      setSearchParams({ id: agent.id, run: run.id }, { replace: true });
      void message.success('Git 接入任务已创建');
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : '创建 Git 接入任务失败');
    } finally {
      setPending(false);
    }
  }

  return (
    <ProPageContainer surface="admin" className="agent-import-studio-page">
      <ProCard
        title={
          <Space>
            <Icon size={20} />
            <Typography.Text strong>
              {kind === 'git' ? 'Git Studio' : 'Source Studio'}
            </Typography.Text>
          </Space>
        }
      >
        <Form<ImportStudioValues> layout="vertical" onFinish={(values) => void submit(values)}>
          <Form.Item
            name="name"
            label="智能体名称"
            rules={[{ required: true, whitespace: true, message: '请输入智能体名称' }]}
          >
            <Input maxLength={100} showCount />
          </Form.Item>
          {kind === 'git' ? (
            <>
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
            </>
          ) : (
            <Form.Item label="源代码包" required>
              <Upload.Dragger accept=".zip,.tar.gz,.tgz" beforeUpload={() => false} maxCount={1}>
                <p className="ant-upload-text">选择或拖入源代码包</p>
                <p className="ant-upload-hint">支持 .zip、.tar.gz 和 .tgz</p>
              </Upload.Dragger>
            </Form.Item>
          )}
          {error ? <Alert showIcon type="error" title={error} /> : null}
          <div className="agent-import-studio-actions">
            <Button disabled={pending} onClick={() => navigate(agentLibraryPath(tenantId))}>
              返回
            </Button>
            <Button type="primary" htmlType="submit" loading={pending}>
              继续
            </Button>
          </div>
        </Form>
      </ProCard>
    </ProPageContainer>
  );
}

export default function AgentImportStudioPage({ kind }: { kind: ImportStudioKind }) {
  if (kind === 'oci') return <OciStudioPage />;
  return <SourceImportStudioPage kind={kind} />;
}
