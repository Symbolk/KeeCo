import { assetDisplayView } from '@keeco/shared/assetLocalization';
import { AssetLocalizationFields } from '@keeco/components/advanced/AssetLocalizationFields';
import { localizedAsset, assetLocalization, type AssetLocalization } from '@keeco/contracts';
import { Alert, App, Button, Form, Input, Modal } from '@keeco/components/basic';
import { BadgeCheck, Download, GitBranch, Plus, Sparkles } from 'lucide-react';
import { useMemo, useState } from 'react';
import { formatFullDateTime } from '@keeco/shared/domain';
import { useCreateTenantSkill, useTenantSkills } from '@keeco/shared/hooks';
import { QueryState, StatusTag } from '@keeco/components/basic';
import { OpenSkillImportDrawer, ProPageContainer } from '@keeco/components/advanced';
import { AdminMetricCard, AdminMetricGrid } from '@keeco/components/advanced/AdminMetricCard';
import { DataTable } from '@keeco/components';
import type { TenantSkillView } from '@keeco/shared/api';
import SkillDrawer from './SkillDrawer';

interface CreateSkillForm extends Omit<AssetLocalization, 'name' | 'description'> {
  instruction: string;
  name: import('@keeco/contracts').AssetText;
  description?: import('@keeco/contracts').AssetText;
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
        ...assetLocalization(values),
        name: assetLocalization(values).name ?? localizedAsset(values, 'zh-CN').name,
        description:
          assetLocalization(values).description ?? localizedAsset(values, 'zh-CN').description
      });
      void message.success(`技能 ${assetDisplayView(skill).name} 已保存，可以使用`);
      setCreateOpen(false);
      createForm.resetFields();
      setDrawerSkill(assetDisplayView(skill));
    } catch (error) {
      setCreateError(
        error instanceof Error && error.message ? error.message : '创建失败，请稍后重试'
      );
    }
  }

  return (
    <ProPageContainer
      workspace={skillsQuery.isLoading || Boolean(skillsQuery.error) || skills.length === 0}
      surface="admin"
      className="tenant-agent-extension-page"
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
    >
      <AdminMetricGrid>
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
      </AdminMetricGrid>

      <section
        aria-label="技能库"
        style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}
      >
        <QueryState
          layout="fill"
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
                    <Button type="text" size="small" onClick={() => setDrawerSkill(item)}>
                      管理
                    </Button>
                  )
                }
              ]}
            />
          )}
        </QueryState>
      </section>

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
          <AssetLocalizationFields />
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
    </ProPageContainer>
  );
}

export function skillRevisionStatus(skill: TenantSkillView) {
  if (skill.latestRevisionRevoked) return 'revoked';
  return skill.latestRevisionStatus ?? 'not_created';
}

function revisionStatus(skill: TenantSkillView) {
  return skillRevisionStatus(skill);
}
