import {
  App,
  Button,
  Descriptions,
  Drawer,
  Input,
  Modal,
  Space,
  Typography
} from '@keeco/components/basic';
import { useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import '@keeco/components/advanced/ResourceMarkdown.css';
import { formatFullDateTime } from '@keeco/shared/domain';
import {
  useRevokeTenantSkillRevision,
  useTenantSkillRevision,
  useTenantSkills
} from '@keeco/shared/hooks';
import { tenantSkillsApi, type SkillAssetEntryView, type TenantSkillView } from '@keeco/shared/api';
import {
  QueryState,
  StatusTag,
  useResponsiveDrawerWidth,
  useResponsiveModalWidth
} from '@keeco/components/basic';
import { DataTable } from '../../components/DataTable';
import SkillRevisionEditorModal from './SkillRevisionEditorModal';
import { skillRevisionStatus } from './SkillsPage';

const KIND_LABELS: Record<SkillAssetEntryView['kind'], string> = {
  instruction: '指令',
  reference: '参考',
  code: '脚本'
};

interface SkillDrawerProps {
  skill: TenantSkillView | null;
  onClose: () => void;
}

/**
 * One skill skill's lifecycle surface: the latest immutable revision with
 * its content-addressed closure, asset bodies (admin owns agent.manage), the
 * append-only editor, and revocation. Revocation fails new resolutions and
 * new dependency locks; already-published runtime revisions run to
 * completion on their snapshot.
 */
export default function SkillDrawer({ skill: selectedSkill, onClose }: SkillDrawerProps) {
  const skillsQuery = useTenantSkills();
  const skill = skillsQuery.data?.find((entry) => entry.id === selectedSkill?.id) ?? selectedSkill;
  const { message } = App.useApp();
  const [editorOpen, setEditorOpen] = useState(false);
  const [revokeOpen, setRevokeOpen] = useState(false);
  const [reasonCode, setReasonCode] = useState('');
  const [assetPreview, setAssetPreview] = useState<{ path: string; body: string } | null>(null);
  const [assetLoading, setAssetLoading] = useState(false);
  const revokeRevision = useRevokeTenantSkillRevision();
  const drawerWidth = useResponsiveDrawerWidth('46vw');
  const assetPreviewWidth = useResponsiveModalWidth('56vw');
  const revisionQuery = useTenantSkillRevision(skill?.latestRevisionId);
  const revision = revisionQuery.data;
  const manifest = revision?.manifest;
  const canRevoke = Boolean(
    skill?.latestRevisionId && !skill.latestRevisionRevoked && !revokeRevision.isPending
  );

  async function previewAsset(asset: SkillAssetEntryView) {
    setAssetLoading(true);
    try {
      const body = await tenantSkillsApi.readSkillAsset(asset.contentDigest);
      setAssetPreview({ path: asset.path, body: typeof body === 'string' ? body : String(body) });
    } catch (error) {
      void message.error(
        error instanceof Error && error.message ? error.message : '资产读取失败，请稍后重试'
      );
    } finally {
      setAssetLoading(false);
    }
  }

  async function submitRevocation() {
    if (!skill?.latestRevisionId) return;
    const reason = reasonCode.trim();
    if (!reason) {
      void message.error('请填写停用原因');
      return;
    }
    try {
      await revokeRevision.mutateAsync({
        revisionId: skill.latestRevisionId,
        reasonCode: reason
      });
      void message.success('技能内容已停用');
      setRevokeOpen(false);
      setReasonCode('');
    } catch (error) {
      void message.error(
        error instanceof Error && error.message ? error.message : '撤销失败，请稍后重试'
      );
    }
  }

  return (
    <Drawer
      open={Boolean(skill)}
      onClose={onClose}
      size={drawerWidth}
      title={skill ? `${skill.name} · 技能` : '技能'}
      destroyOnHidden
    >
      {skill && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Descriptions
            size="small"
            column={1}
            styles={{ label: { whiteSpace: 'nowrap' } }}
            items={[
              {
                key: 'description',
                label: '描述',
                children: skill.description || '—'
              },
              {
                key: 'status',
                label: '技能状态',
                children: <StatusTag value={skill.status} />
              },
              {
                key: 'contentStatus',
                label: '内容状态',
                children: <StatusTag value={skillRevisionStatus(skill)} />
              },
              {
                key: 'updatedAt',
                label: '更新时间',
                children: formatFullDateTime(skill.updatedAt)
              }
            ]}
          />

          <Space>
            <Button
              type="primary"
              disabled={skill.status !== 'active'}
              onClick={() => setEditorOpen(true)}
            >
              编辑内容
            </Button>
            <Button type="text" danger disabled={!canRevoke} onClick={() => setRevokeOpen(true)}>
              停用当前内容
            </Button>
          </Space>

          <QueryState
            isLoading={revisionQuery.isLoading}
            error={revisionQuery.error}
            data={revision}
            isEmpty={(data) => !data}
            onRetry={() => revisionQuery.refetch()}
            emptyDescription="该技能还没有正文"
          >
            {(data) => (
              <>
                {manifest?.assets && manifest.assets.length > 0 ? (
                  <DataTable<SkillAssetEntryView>
                    rowKey="path"
                    size="small"
                    pagination={false}
                    sticky={false}
                    dataSource={manifest.assets}
                    columns={[
                      {
                        title: '路径',
                        dataIndex: 'path',
                        render: (value: string) => <Typography.Text code>{value}</Typography.Text>
                      },
                      {
                        title: '种类',
                        dataIndex: 'kind',
                        width: 80,
                        render: (value: SkillAssetEntryView['kind']) => KIND_LABELS[value] ?? value
                      },
                      { title: '媒体类型', dataIndex: 'mediaType', width: 170 },
                      {
                        title: '大小',
                        dataIndex: 'sizeBytes',
                        width: 90,
                        render: (value: number) => `${value} B`
                      },
                      {
                        title: '正文',
                        width: 90,
                        render: (_, asset) => (
                          <Button
                            type="text"
                            size="small"
                            loading={assetLoading && assetPreview?.path === asset.path}
                            onClick={() => {
                              void previewAsset(asset);
                            }}
                          >
                            查看
                          </Button>
                        )
                      }
                    ]}
                  />
                ) : (
                  <div className="resource-markdown">
                    <ReactMarkdown remarkPlugins={[remarkGfm]}>
                      {data.manifest?.instructionTemplate || '暂无技能正文'}
                    </ReactMarkdown>
                  </div>
                )}
              </>
            )}
          </QueryState>
        </div>
      )}

      <SkillRevisionEditorModal
        open={editorOpen}
        skill={skill}
        onClose={() => setEditorOpen(false)}
      />

      <Modal
        title="停用技能内容"
        open={revokeOpen}
        okText="确认撤销"
        okButtonProps={{ danger: true }}
        cancelText="取消"
        confirmLoading={revokeRevision.isPending}
        onCancel={() => setRevokeOpen(false)}
        onOk={() => {
          void submitRevocation();
        }}
      >
        <Typography.Paragraph type="secondary" style={{ marginBottom: 8 }}>
          停用后新的协作将无法使用这些内容，正在进行的工作会保留记录。
        </Typography.Paragraph>
        <Input
          value={reasonCode}
          onChange={(event) => setReasonCode(event.target.value)}
          placeholder="请说明停用原因"
        />
      </Modal>

      <Modal
        title={assetPreview ? `资产正文 · ${assetPreview.path}` : '资产正文'}
        open={Boolean(assetPreview)}
        width={assetPreviewWidth}
        footer={null}
        onCancel={() => setAssetPreview(null)}
      >
        <pre
          style={{
            maxHeight: 480,
            overflow: 'auto',
            whiteSpace: 'pre-wrap',
            wordBreak: 'break-all',
            margin: 0
          }}
        >
          {assetPreview?.body}
        </pre>
      </Modal>
    </Drawer>
  );
}
