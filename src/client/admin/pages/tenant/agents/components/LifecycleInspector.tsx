import { localizedAssetField } from '@keeco/contracts';

import { i18n as assetI18n } from '@keeco/shared/i18n';
import {
  Alert,
  App,
  Button,
  Descriptions,
  Empty,
  Space,
  Tag,
  Tooltip,
  Typography
} from '@keeco/components/basic';
import { CheckCircle2, FlaskConical, PackageCheck, Rocket } from 'lucide-react';
import type { ReactNode } from 'react';
import {
  useAgentAdmissionStatus,
  useAgentEvidence,
  useAgentReleases,
  useAgentRevisions,
  useRequestAgentAdmission,
  useStartAgentValidation
} from '@keeco/shared/hooks';
import type { ConstructionRunStatus, ValidationEvidence } from '@keeco/shared/api';
import { formatFullDateTime } from '@keeco/shared/domain';

const { Paragraph, Text } = Typography;

interface CandidatePanelProps {
  agentId: string;
  candidateId?: string;
  constructionStatus?: ConstructionRunStatus;
  onOpenSource: () => void;
  onOpenRelease?: () => void;
}

export function LifecycleEvidencePanel({
  agentId,
  candidateId,
  constructionStatus,
  onOpenSource,
  onOpenRelease
}: CandidatePanelProps) {
  const { message } = App.useApp();
  const evidence = useAgentEvidence(agentId, candidateId);
  const admission = useAgentAdmissionStatus(agentId, candidateId);
  const startValidation = useStartAgentValidation();
  const requestAdmission = useRequestAgentAdmission();

  if (!candidateId) {
    return (
      <div className="agent-workbench-inspector-body">
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="还没有可以验证的版本">
          <Button type="primary" onClick={onOpenSource}>
            生成可发布版本
          </Button>
        </Empty>
        <Paragraph type="secondary">
          完成一次版本生成后，可以在这里运行验证、查看结果并确认是否可以发布。
        </Paragraph>
      </div>
    );
  }
  const activeCandidateId = candidateId;

  async function validateCandidate() {
    try {
      const values = await startValidation.mutateAsync({
        agentId,
        candidateId: activeCandidateId
      });
      const failures = values.filter((item) => item.result !== 'passed').length;
      if (failures > 0) {
        message.warning(`验证完成，${failures} 个套件未通过`);
      } else {
        message.success(`验证完成，${values.length} 个套件全部通过`);
      }
    } catch (error) {
      message.error((error as Error).message || '触发验证失败');
    }
  }

  async function admitCandidate() {
    try {
      const result = await requestAdmission.mutateAsync({
        agentId,
        candidateId: activeCandidateId
      });
      if (result.decision.outcome === 'approved' && result.revision) {
        message.success('验证已通过，可以发布这个版本');
        onOpenRelease?.();
      } else {
        message.warning(
          `暂时不能发布：${(result.decision.reasonCodes ?? []).join('、') || '未通过平台策略'}`
        );
      }
    } catch (error) {
      message.error((error as Error).message || '发布条件检查失败');
    }
  }

  const status = admission.data;
  return (
    <div className="agent-workbench-inspector-body agent-lifecycle-evidence-panel">
      <Descriptions
        size="small"
        column={1}
        items={[
          {
            key: 'candidate',
            label: '待发布版本',
            children: <Text copyable={{ text: candidateId }}>{candidateId}</Text>
          },
          {
            key: 'construction',
            label: '生成状态',
            children: (
              <Tag color={constructionStatus === 'succeeded' ? 'success' : 'processing'}>
                {constructionStatusLabel(constructionStatus)}
              </Tag>
            )
          }
        ]}
      />

      <Space wrap>
        <Button
          type="primary"
          icon={<FlaskConical size={15} />}
          loading={startValidation.isPending}
          onClick={() => void validateCandidate()}
        >
          运行验证
        </Button>
        <Button
          icon={<PackageCheck size={15} />}
          disabled={!status?.admissible}
          loading={requestAdmission.isPending}
          onClick={() => void admitCandidate()}
        >
          确认可发布
        </Button>
      </Space>

      {admission.error ? (
        <Alert
          type="error"
          showIcon
          title="发布条件加载失败"
          description={admission.error.message}
          action={<Button onClick={() => void admission.refetch()}>重试</Button>}
        />
      ) : status ? (
        <Alert
          type={status.admissible ? 'success' : 'warning'}
          showIcon
          title={status.admissible ? '已满足发布条件' : '尚未满足发布条件'}
          description={
            status.admissible
              ? `${(status.requiredSuites ?? []).length} 项必需验证已有有效结果，可以继续发布。`
              : (status.missingSuites ?? []).length > 0
                ? `待完成：${(status.missingSuites ?? []).join('、')}`
                : (status.reasonCodes ?? []).join('、') || '请先触发验证'
          }
        />
      ) : null}

      <div className="agent-lifecycle-section-heading">
        <Text strong>验证结果</Text>
        <Tag>{evidence.data?.length ?? 0}</Tag>
      </div>
      {evidence.error ? (
        <Alert
          type="error"
          showIcon
          title="验证结果加载失败"
          description={evidence.error.message}
          action={<Button onClick={() => void evidence.refetch()}>重试</Button>}
        />
      ) : (
        <LifecycleList
          loading={evidence.isLoading}
          emptyText="还没有验证结果"
          items={(evidence.data ?? []).map((item) => (
            <EvidenceItem key={item.id} evidence={item} />
          ))}
        />
      )}
    </div>
  );
}

function EvidenceItem({ evidence }: { evidence: ValidationEvidence }) {
  const color =
    evidence.result === 'passed' ? 'success' : evidence.result === 'failed' ? 'error' : 'warning';
  return (
    <div className="agent-lifecycle-evidence-item">
      <div>
        <Space wrap>
          <Text strong>{evidence.suite}</Text>
          <Tag color={color}>{validationResultLabel(evidence.result)}</Tag>
        </Space>
        <Text type="secondary">由 {evidence.executor} 执行</Text>
        {(evidence.reasonCodes ?? []).length > 0 ? (
          <Paragraph type="secondary">{(evidence.reasonCodes ?? []).join('、')}</Paragraph>
        ) : null}
        <Text type="secondary" copyable={{ text: evidence.evidenceDigest }}>
          结果摘要 {evidence.evidenceDigest.slice(0, 24)}…
        </Text>
        {evidence.expiresAt ? (
          <Text type="secondary">有效期至 {formatFullDateTime(evidence.expiresAt)}</Text>
        ) : null}
      </div>
    </div>
  );
}

export function LifecycleDeploymentPanel({
  agentId,
  onOpenRelease,
  onOpenDistribution
}: {
  agentId: string;
  onOpenRelease: () => void;
  onOpenDistribution: () => void;
}) {
  const revisions = useAgentRevisions(agentId);
  const releases = useAgentReleases(agentId);
  const loadError = revisions.error ?? releases.error;

  return (
    <div className="agent-workbench-inspector-body agent-lifecycle-deployment-panel">
      <Alert
        type="info"
        showIcon
        title="发布经过验证的版本"
        description="先发布到测试、灰度或正式渠道。需要开放使用时，再前往“发布与安装”完成安装。"
      />
      <Space wrap>
        <Button
          type="primary"
          icon={<Rocket size={15} />}
          disabled={(revisions.data?.length ?? 0) === 0}
          onClick={onOpenRelease}
        >
          发布版本
        </Button>
        <Button onClick={onOpenDistribution}>前往发布与安装</Button>
      </Space>
      {loadError ? (
        <Alert
          type="error"
          showIcon
          title="部署资源加载失败"
          description={loadError.message}
          action={
            <Button
              onClick={() => {
                void revisions.refetch();
                void releases.refetch();
              }}
            >
              重试
            </Button>
          }
        />
      ) : null}
      <div className="agent-lifecycle-section-heading">
        <Text strong>可发布版本</Text>
        <Tag>{revisions.data?.length ?? 0}</Tag>
      </div>
      <LifecycleList
        loading={revisions.isLoading}
        emptyText="暂无可发布版本"
        items={(revisions.data ?? []).map((revision) => (
          <div key={revision.id} className="agent-lifecycle-list-item">
            <div>
              <Space wrap>
                <CheckCircle2 size={15} />
                <Text strong>{revision.id}</Text>
                <Tag color="success">可发布</Tag>
              </Space>
              <Text type="secondary">{formatFullDateTime(revision.createdAt)}</Text>
              <Space size={4} wrap>
                <Tooltip title="用于核对发布内容是否与验证通过的版本一致">
                  <Text type="secondary">版本校验码</Text>
                </Tooltip>
                <Text type="secondary" copyable={{ text: revision.behaviorDigest }}>
                  {revision.behaviorDigest.slice(0, 24)}…
                </Text>
              </Space>
            </div>
          </div>
        ))}
      />
      <div className="agent-lifecycle-section-heading">
        <Text strong>发布记录</Text>
        <Tag>{releases.data?.length ?? 0}</Tag>
      </div>
      <LifecycleList
        loading={releases.isLoading}
        emptyText="暂无发布记录"
        items={(releases.data ?? []).map((release) => (
          <div key={release.id} className="agent-lifecycle-list-item">
            <div>
              <Space wrap>
                <Text strong>{release.id}</Text>
                <Tag color={release.channel === 'stable' ? 'success' : 'processing'}>
                  {releaseChannelLabel(release.channel)}
                </Tag>
              </Space>
              <Paragraph>
                {localizedAssetField(release, 'releaseNotes', assetI18n.language) || '无发布说明'}
              </Paragraph>
            </div>
          </div>
        ))}
      />
    </div>
  );
}

function LifecycleList({
  loading,
  emptyText,
  items
}: {
  loading: boolean;
  emptyText: string;
  items: ReactNode[];
}) {
  if (loading) return <Text type="secondary">正在加载…</Text>;
  if (items.length === 0) {
    return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={emptyText} />;
  }
  return <div className="agent-lifecycle-list">{items}</div>;
}

function constructionStatusLabel(status?: ConstructionRunStatus) {
  const labels: Record<ConstructionRunStatus, string> = {
    accepted: '等待处理',
    fetching: '正在获取内容',
    parsing: '正在读取内容',
    converting: '正在转换工作流',
    resolving_dependencies: '正在准备依赖',
    building_artifacts: '正在构建执行环境',
    validating: '正在进行安全检查',
    candidate_ready: '等待验证',
    succeeded: '已生成',
    needs_resolution: '需要确认',
    blocked: '未通过安全策略',
    cancelled: '已取消',
    failed_permanent: '生成失败'
  };
  return status ? labels[status] : '等待验证';
}

function validationResultLabel(result: ValidationEvidence['result']) {
  const labels: Record<ValidationEvidence['result'], string> = {
    passed: '已通过',
    failed: '未通过',
    inconclusive: '需确认'
  };
  return labels[result];
}

function releaseChannelLabel(channel: 'stable' | 'beta' | 'canary') {
  const labels = {
    stable: '正式',
    beta: '测试',
    canary: '灰度'
  } as const;
  return labels[channel];
}
