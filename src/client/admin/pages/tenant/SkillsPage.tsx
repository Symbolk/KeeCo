import { Alert, App, Button, Card, Form, Input, Modal } from 'antd';
import { BadgeCheck, Download, GitBranch, Plus, Sparkles } from 'lucide-react';
import { useMemo, useState } from 'react';
import { formatFullDateTime } from '@tlaic/shared/domain';
import { useCreateTenantSkill, useTenantSkills } from '@tlaic/shared/hooks';
import { OpenSkillImportDrawer, QueryState, StatusTag } from '@tlaic/shared/ui';
import { AdminMetricCard } from '../../components/AdminMetricCard';
import { AdminPageHeader } from '../../components/AdminPageHeader';
import { DataTable } from '../../components/DataTable';
import type { TenantSkillView } from '@tlaic/shared/api';
import SkillDrawer from './SkillDrawer';

interface CreateSkillForm {
  instruction: string;
  name: string;
  description?: string;
}

export default function SkillsPage() {
  const { message } = App.useApp();
  const [createForm] = Form.useForm<CreateSkillForm>();
  const [createOpen, setCreateOpen] = useState(false);
  const [createError, setCreateError] = useState('');
  const [importOpen, setImportOpen] = useState(false);
  const [drawerSkill, setDrawerSkill] = useState<TenantSkillView | null>(null);
  const skillsQuery = useTenantSkills();
  const createSkill = useCreateTenantSkill();
  const skills = skillsQuery.data ?? [];
  const metrics = useMemo(
    () => ({
      total: skills.length,
      ready: skills.filter(
        (item) => item.latestRevisionStatus === 'ready' && !item.latestRevisionRevoked
      ).length,
      blocked: skills.filter(
        (item) => item.latestRevisionStatus !== 'ready' || item.latestRevisionRevoked
      ).length
    }),
    [skills]
  );

  async function submitCreateSkill() {
    setCreateError('');
    let values: CreateSkillForm;
    try {
      values = await createForm.validateFields();
    } catch {
      return;
    }
    try {
      const skill = await createSkill.mutateAsync({
        instruction: values.instruction,
        name: values.name.trim(),
        description: values.description?.trim() || undefined
      });
      void message.success(`技能 ${skill.name} 已保存，可以使用`);
      setCreateOpen(false);
      createForm.resetFields();
      setDrawerSkill(skill);
    } catch (error) {
      setCreateError(
        error instanceof Error && error.message ? error.message : '创建失败，请稍后重试'
      );
    }
  }

  return (
    <main className="tenant-agent-extension-page admin-ui-page">
      <AdminPageHeader
        kicker="智能体和应用 / 技能管理"
        title="技能"
        description="编写和管理可复用的技能，查看内容、使用状态和更新记录。"
        extra={
          <>
            <Button icon={<Download size={15} />} onClick={() => setImportOpen(true)}>
              导入开源技能
            </Button>
            <Button
              type="primary"
              icon={<Plus size={15} />}
              loading={createSkill.isPending}
              onClick={() => setCreateOpen(true)}
            >
              新建技能
            </Button>
          </>
        }
      />

      <section className="admin-ui-kpi-grid">
        <AdminMetricCard
          icon={Sparkles}
          label="技能总数"
          value={metrics.total}
          meta="当前租户可见"
          tone="blue"
        />
        <AdminMetricCard
          icon={BadgeCheck}
          label="可用技能"
          value={metrics.ready}
          meta="就绪且未撤销"
          tone="green"
        />
        <AdminMetricCard
          icon={GitBranch}
          label="待处理"
          value={metrics.blocked}
          meta="待解析、未创建或已撤销"
          tone="purple"
        />
      </section>

      <Card className="panel admin-ui-card" title="技能库">
        <QueryState
          isLoading={skillsQuery.isLoading}
          error={skillsQuery.error}
          data={skills}
          isEmpty={(data) => data.length === 0}
          onRetry={() => skillsQuery.refetch()}
          emptyDescription="暂无技能资产"
        >
          {(data) => (
            <DataTable<TenantSkillView>
              rowKey="id"
              dataSource={data}
              pagination={false}
              scroll={{ x: 'max-content' }}
              columns={[
                { title: '名称', dataIndex: 'name' },
                {
                  title: '状态',
                  render: (_, item) => <StatusTag value={revisionStatus(item)} />
                },

                {
                  title: '更新时间',
                  dataIndex: 'updatedAt',
                  render: (value: string) => formatFullDateTime(value)
                },
                {
                  title: '操作',
                  key: 'actions',
                  width: 90,
                  render: (_, item) => (
                    <Button size="small" onClick={() => setDrawerSkill(item)}>
                      管理
                    </Button>
                  )
                }
              ]}
            />
          )}
        </QueryState>
      </Card>

      <Modal
        title="新建技能"
        open={createOpen}
        okText="创建"
        cancelText="取消"
        confirmLoading={createSkill.isPending}
        onCancel={() => setCreateOpen(false)}
        onOk={() => {
          void submitCreateSkill();
        }}
      >
        <Form form={createForm} layout="vertical" disabled={createSkill.isPending}>
          {createError ? <Alert type="error" title={createError} showIcon /> : null}
          <Form.Item
            name="name"
            label="名称"
            rules={[
              { required: true, message: '请输入名称' },
              { max: 200, message: '名称不能超过 200 字符' }
            ]}
          >
            <Input placeholder="如 周报摘要技能" />
          </Form.Item>
          <Form.Item
            name="description"
            label="描述"
            rules={[{ max: 2000, message: '描述不能超过 2000 字符' }]}
          >
            <Input.TextArea rows={3} placeholder="技能的用途与适用场景" />
          </Form.Item>
          <Form.Item
            name="instruction"
            label="技能正文"
            rules={[
              { required: true, whitespace: true, message: '请填写技能正文' },
              { max: 64 * 1024, message: '正文不能超过 64KB' }
            ]}
          >
            <Input.TextArea rows={8} placeholder="说明什么时候使用、怎样完成，以及需要输出什么。" />
          </Form.Item>
        </Form>
      </Modal>

      <SkillDrawer skill={drawerSkill} onClose={() => setDrawerSkill(null)} />
      <OpenSkillImportDrawer open={importOpen} onClose={() => setImportOpen(false)} />
    </main>
  );
}

export function skillRevisionStatus(skill: TenantSkillView) {
  if (skill.latestRevisionRevoked) return 'revoked';
  return skill.latestRevisionStatus ?? 'not_created';
}

function revisionStatus(skill: TenantSkillView) {
  return skillRevisionStatus(skill);
}
