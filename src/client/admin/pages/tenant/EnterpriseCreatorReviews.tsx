import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Disclosure,
  Button,
  ContentState,
  Drawer,
  Input,
  Popconfirm,
  Select,
  Space,
  StatusNotice
} from '@keeco/components/basic';
import { LoadFailure } from '@keeco/components/basic/LoadFailure';
import { ListRow } from '@keeco/components/advanced/PageSkeletons';
import {
  creatorReviews,
  creatorReviewStatus,
  type CreatorReviewCommand,
  type CreatorReviewDetail,
  type CreatorReviewKind
} from '@keeco/shared/api/enterpriseCreatorReviews';
import { authSubjectId } from '@keeco/shared/auth/subject';
import { useAuth } from '@keeco/shared/auth';
import { formatActivityDateTime } from '@keeco/shared/format';
import { queryKeys } from '@keeco/shared/hooks/queryKeys';
import { agentStudioPath } from './agents/agentRoutes';
import { tenantRoute } from '../../routing';
import { EnterpriseCommunityEntry } from './EnterpriseCommunityReview';

const titles = { agent: '智能体创作审核', skill: '技能创作审核', plugin: '插件创作审核' } as const;

export function EnterpriseCreatorReviewEntry({
  kind,
  tenantId
}: {
  kind: CreatorReviewKind;
  tenantId: string | null;
}) {
  const [open, setOpen] = useState(false);
  if (!tenantId) return null;
  return (
    <>
      <Button variant="outlined" onClick={() => setOpen(true)}>
        创作审核
      </Button>
      {open && (
        <ReviewInbox
          key={tenantId + kind}
          kind={kind}
          tenantId={tenantId}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

function ReviewInbox({
  kind,
  tenantId,
  onClose
}: {
  kind: CreatorReviewKind;
  tenantId: string;
  onClose(): void;
}) {
  const { user } = useAuth();
  const subject = authSubjectId(user);
  const [selectedId, setSelectedId] = useState<string>();
  const [beforeId, setBeforeId] = useState<string>();
  const query = useQuery({
    queryKey: ['enterprise-creator-reviews', tenantId, kind, subject, beforeId],
    queryFn: ({ signal }) =>
      creatorReviews.inbox({ tenantId, kind, ...(beforeId ? { beforeId } : {}) }, signal),
    retry: false
  });
  return (
    <Drawer open overlaySize="wide" title={titles[kind]} onClose={onClose}>
      {selectedId ? (
        <ReviewDetail
          key={selectedId}
          id={selectedId}
          tenantId={tenantId}
          kind={kind}
          onBack={() => setSelectedId(undefined)}
        />
      ) : (
        <>
          <Button loading={query.isFetching} onClick={() => void query.refetch()}>
            刷新
          </Button>
          <EnterpriseCommunityEntry tenantId={tenantId} kind={kind} />
          {query.isError && <LoadFailure title="无法读取创作审核" onRetry={query.refetch} />}
          {query.isSuccess && !query.data.reviews.length && <ContentState title="暂无员工投稿" />}
          {query.data?.reviews.map((review) => (
            <ListRow
              key={review.id}
              actions={<Button onClick={() => setSelectedId(review.id)}>查看审核</Button>}
            >
              <div>
                <strong>{review.title}</strong>
                <div>
                  {review.submittedBy} · 版本 {review.sourceVersion} ·{' '}
                  {formatActivityDateTime(review.submittedAt)}
                </div>
              </div>
              <span>{creatorReviewStatus(review)}</span>
            </ListRow>
          ))}
          {(query.data?.nextCursor || beforeId) && (
            <Space>
              {beforeId && <Button onClick={() => setBeforeId(undefined)}>查看最新记录</Button>}
              {query.data?.nextCursor && (
                <Button onClick={() => setBeforeId(query.data!.nextCursor!)}>更早的记录</Button>
              )}
            </Space>
          )}
        </>
      )}
    </Drawer>
  );
}

function ReviewDetail({
  id,
  tenantId,
  kind,
  onBack
}: {
  id: string;
  tenantId: string;
  kind: CreatorReviewKind;
  onBack(): void;
}) {
  const { user } = useAuth();
  const client = useQueryClient();
  const navigate = useNavigate();
  const [reason, setReason] = useState('');
  const [reasonFor, setReasonFor] = useState<'return' | 'withdraw'>();
  const [file, setFile] = useState<string>();
  const subject = authSubjectId(user);
  const detailKey = ['enterprise-creator-review', tenantId, kind, subject, id];
  const detail = useQuery({
    queryKey: detailKey,
    queryFn: ({ signal }) => creatorReviews.detail(id, { tenantId, kind }, signal),
    retry: false
  });
  const fileContents = useQuery({
    queryKey: [...detailKey, 'file', file],
    enabled: !!file,
    queryFn: ({ signal }) => creatorReviews.file(id, { tenantId, kind, path: file! }, signal),
    retry: false
  });
  const command = useMutation({
    mutationFn: (input: CreatorReviewCommand) =>
      creatorReviews.command(id, { tenantId, kind }, input),
    onSuccess: async () => {
      setReason('');
      setReasonFor(undefined);
      await Promise.all([
        client.invalidateQueries({ queryKey: detailKey }),
        client.invalidateQueries({ queryKey: ['enterprise-creator-reviews', tenantId, kind] }),
        client.invalidateQueries({ queryKey: ['employee-creator-reviews'] }),
        client.invalidateQueries({
          queryKey:
            kind === 'agent'
              ? queryKeys.agentLifecycle.all
              : kind === 'skill'
                ? queryKeys.tenantSkills.skills
                : ['cordis-governance', tenantId]
        })
      ]);
    }
  });
  const row = detail.data;
  const awaiting = row?.delivery === 'awaiting_publish';
  const withdrawable =
    row?.delivery === 'published' ||
    row?.delivery === 'not_ready' ||
    (kind === 'skill' && row?.delivery === 'superseded');
  const plugin = row?.inspection.kind === 'plugin' ? row.inspection : undefined;
  return (
    <Space direction="vertical" size="middle" style={{ width: '100%' }}>
      <Space>
        <Button onClick={onBack}>返回审核列表</Button>
        <Button loading={detail.isFetching} onClick={() => void detail.refetch()}>
          刷新状态
        </Button>
      </Space>
      {detail.isPending && <ContentState busy title={interfaceCopy('读取中')} />}
      {detail.isError && <LoadFailure title="无法读取送审版本" onRetry={detail.refetch} />}
      {row && (
        <>
          <div>
            <h2>{row.title}</h2>
            <div>
              {row.submittedBy} · 版本 {row.sourceVersion} · {creatorReviewStatus(row)}
            </div>
            {row.reason && <p style={{ whiteSpace: 'pre-wrap' }}>{row.reason}</p>}
          </div>
          {command.error && (
            <StatusNotice tone="error" role="alert">
              {command.error.message}
            </StatusNotice>
          )}
          <Space wrap>
            {row.decision === 'pending' && (
              <Button
                type="primary"
                loading={command.isPending}
                onClick={() => command.mutate({ action: 'approve' })}
              >
                审核通过
              </Button>
            )}
            {(row.decision === 'pending' || awaiting) && (
              <Button disabled={command.isPending} onClick={() => setReasonFor('return')}>
                退回修改
              </Button>
            )}
            {kind === 'agent' && row.targetId && row.decision === 'approved' && (
              <Button
                type={awaiting ? 'primary' : 'default'}
                onClick={() => navigate(agentStudioPath(tenantId, row.targetId!))}
              >
                {awaiting ? '进入检测与发布' : '打开企业智能体'}
              </Button>
            )}
            {((awaiting && kind !== 'agent') || (row.delivery === 'not_ready' && plugin)) && (
              <>
                {plugin && !plugin.codeApproved && (
                  <Popconfirm
                    title="确认此摘要对应的插件代码已审查？"
                    okText="确认代码已审查"
                    onConfirm={() =>
                      command.mutateAsync({ action: 'approve-code', digest: plugin.digest })
                    }
                  >
                    <Button variant="outlined" loading={command.isPending}>
                      确认代码审查
                    </Button>
                  </Popconfirm>
                )}
                <Button
                  type="primary"
                  disabled={!!plugin && !plugin.codeApproved}
                  loading={command.isPending}
                  onClick={() => command.mutate({ action: 'publish' })}
                >
                  发布到企业
                </Button>
              </>
            )}
            {kind === 'skill' && row.targetId && (
              <Button
                onClick={() => navigate(tenantRoute(tenantId, 'skills', { skill: row.targetId! }))}
              >
                打开企业技能
              </Button>
            )}
            {kind === 'agent' && row.targetId && row.delivery === 'published' && (
              <Button
                onClick={() => navigate(tenantRoute(tenantId, 'agent', { grant: row.targetId! }))}
              >
                配置使用范围
              </Button>
            )}
            {plugin && row.targetId && (
              <Button onClick={() => navigate(tenantRoute(tenantId, 'plugins'))}>
                打开插件治理
              </Button>
            )}
            {withdrawable && (
              <Button danger disabled={command.isPending} onClick={() => setReasonFor('withdraw')}>
                下架
              </Button>
            )}
          </Space>
          {reasonFor && (
            <Space direction="vertical" style={{ width: '100%' }}>
              <Input.TextArea
                aria-label={reasonFor === 'return' ? '退回原因' : '下架原因'}
                placeholder={reasonFor === 'return' ? '写明需要修改的内容' : '写明下架原因'}
                value={reason}
                maxLength={2000}
                rows={3}
                onChange={(event) => setReason(event.target.value)}
              />
              <Space>
                <Button
                  onClick={() => {
                    setReasonFor(undefined);
                    setReason('');
                  }}
                >
                  取消
                </Button>
                <Button
                  type="primary"
                  danger={reasonFor === 'withdraw'}
                  loading={command.isPending}
                  disabled={!reason.trim()}
                  onClick={() => command.mutate({ action: reasonFor, reason })}
                >
                  {reasonFor === 'return' ? '确认退回' : '确认下架'}
                </Button>
              </Space>
            </Space>
          )}
          <EnterpriseCommunityEntry tenantId={tenantId} kind={kind} work={row} />
          <Inspection row={row} />
          {plugin && (
            <>
              <Select
                aria-label="预览插件文件"
                placeholder="预览插件文件"
                value={file}
                onChange={setFile}
                style={{ width: '100%' }}
                options={plugin.files.map((path) => ({ value: path, label: path }))}
              />
              {fileContents.isPending && <ContentState busy title={interfaceCopy('读取中')} />}
              {fileContents.error && (
                <StatusNotice tone="error" role="alert">
                  {fileContents.error.message}
                </StatusNotice>
              )}
              {fileContents.data && <SourceText value={fileContents.data.content} />}
            </>
          )}
        </>
      )}
    </Space>
  );
}

function Inspection({ row }: { row: CreatorReviewDetail }) {
  const { inspection } = row;
  if (inspection.kind === 'agent') {
    return (
      <>
        {inspection.attachmentRequired && (
          <StatusNotice tone="warning">
            原稿绑定了工作流，请在企业编辑器中关联企业可用的工作流。
          </StatusNotice>
        )}
        {inspection.issues.length > 0 && (
          <ul>
            {inspection.issues.map((issue, index) => (
              <li key={issue.path + index}>
                {issue.severity === 'error' ? '错误' : '提示'} · {issue.path} · {issue.message}
              </li>
            ))}
          </ul>
        )}
        <Disclosure>
          <Disclosure.Summary>送审定义</Disclosure.Summary>
          <SourceText value={JSON.stringify(inspection.spec, null, 2)} />
        </Disclosure>
      </>
    );
  }
  if (inspection.kind === 'skill') return <SourceText value={inspection.entry} />;
  return (
    <>
      <p>版本摘要 {inspection.digest}</p>
      <Disclosure>
        <Disclosure.Summary>插件清单</Disclosure.Summary>
        <SourceText value={JSON.stringify(inspection.manifest, null, 2)} />
      </Disclosure>
    </>
  );
}

function SourceText({ value }: { value: string }) {
  return <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{value}</pre>;
}
