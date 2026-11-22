import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { Link } from 'react-router-dom';
import { ShareAgentCard } from './ShareAgentCard';
import { Button } from '@keeco/components/basic';
import type { Agent, AgentRelease } from '@keeco/shared/api/types/agentLifecycle';
import type { AvailableAgentGrant } from '@keeco/shared/api';
import { formatActivityDateTime } from '@keeco/shared/format';
import {
  presentAgentSourceKind,
  presentEditingStatus,
  presentGrantVisibility,
  presentReleaseChannel
} from '../model/agentCatalogPresentation';

export function agentEditingStatus(input: {
  sourceKind?: Agent['sourceKind'];
  draftVersion?: number;
  dirty?: boolean;
  releases: AgentRelease[] | undefined;
  releasesFailed?: boolean;
}): string {
  const current = input.releases
    ?.filter((release) => release.channel === 'stable')
    .sort((left, right) => right.createdAt.localeCompare(left.createdAt))[0];
  const publishedLabel = input.releasesFailed
    ? '读取失败'
    : !input.releases
      ? '读取中…'
      : current
        ? formatActivityDateTime(current.createdAt)
        : '尚未发布';
  return presentEditingStatus({
    sourceLabel: presentAgentSourceKind(input.sourceKind),
    draftVersion: input.draftVersion,
    dirty: input.dirty,
    publishedLabel
  });
}

function grantScope(grant: AvailableAgentGrant | undefined, pending?: boolean, failed?: boolean) {
  if (failed) return '授权读取失败';
  if (pending) return '读取中…';
  if (!grant) return '未授权';
  if (grant.grant.status === 'disabled') return '授权已停用';
  if (grant.grant.status === 'suspended') return '授权已暂停';
  return presentGrantVisibility(grant.grant.visibility);
}

export function AgentConsoleSideCard({
  releases,
  releasesFailed,
  grantsPending,
  grantsFailed,
  grant,
  onShowVersions,
  modelRequestsHref
}: {
  releases: AgentRelease[] | undefined;
  releasesFailed?: boolean;
  grantsPending?: boolean;
  grantsFailed?: boolean;
  grant?: AvailableAgentGrant;
  onShowVersions?: () => void;
  modelRequestsHref?: string;
}) {
  const scope = grantScope(grant, grantsPending, grantsFailed);
  const current = grant?.release;
  return (
    <aside className="agent-console-side" aria-label="当前使用">
      <h2>当前使用</h2>
      <StatusNotice
        as="p"
        tone={
          grantsFailed || grantsPending
            ? 'info'
            : current
              ? 'info'
              : releasesFailed
                ? 'error'
                : !releases
                  ? 'loading'
                  : releases.length
                    ? 'info'
                    : 'neutral'
        }
      >
        {grantsFailed || grantsPending
          ? scope
          : current
            ? `${presentReleaseChannel(current.channel)} · ${formatActivityDateTime(current.publishedAt)}`
            : releasesFailed
              ? '发布版本读取失败'
              : !releases
                ? '读取中…'
                : releases.length
                  ? '没有授权使用的版本'
                  : '尚未发布'}
      </StatusNotice>
      <p>使用范围 {scope}</p>
      <p>草稿修改不会立即替换正式版本。</p>
      {onShowVersions ? (
        <Button type="text" onClick={onShowVersions}>
          查看版本与发布
        </Button>
      ) : null}
      <p>调试调用会计量。</p>
      {modelRequestsHref ? <Link to={modelRequestsHref}>查看模型请求</Link> : null}
    </aside>
  );
}

export function AgentConsoleReleasePanel({
  dirty,
  releases,
  releasesFailed,
  grantsPending,
  grantsFailed,
  grant,
  grantHref
}: {
  dirty?: boolean;
  releases: AgentRelease[] | undefined;
  releasesFailed?: boolean;
  grantsPending?: boolean;
  grantsFailed?: boolean;
  grant?: AvailableAgentGrant;
  grantHref?: string;
}) {
  const rows = [...(releases ?? [])].sort((left, right) =>
    right.createdAt.localeCompare(left.createdAt)
  );
  return (
    <section aria-label="版本与发布">
      {dirty ? (
        <p className="agent-console-note">
          有未保存修改。发布会保存当前配置并检查发布条件；成员使用范围保持原设置。
        </p>
      ) : null}
      {releasesFailed ? (
        <StatusNotice as="p" tone="error" role="alert">
          发布版本读取失败
        </StatusNotice>
      ) : null}
      {!releases && !releasesFailed ? (
        <StatusNotice as="p" tone="loading" role="status">
          正在读取发布版本…
        </StatusNotice>
      ) : null}
      {releases && rows.length === 0 && !releasesFailed ? (
        <StatusNotice as="p" tone="neutral" className="agent-console-empty">
          尚未发布
        </StatusNotice>
      ) : null}
      {rows.length > 0 ? (
        <div className="agent-console-table" role="table" aria-label="发布版本">
          <div className="agent-console-table-head" role="row">
            <span role="columnheader">发布版本</span>
            <span role="columnheader">发布时间</span>
            <span role="columnheader">使用状态</span>
            <span role="columnheader">发布说明</span>
          </div>
          {rows.map((release) => (
            <div className="agent-console-table-row" role="row" key={release.id}>
              <span role="cell">{presentReleaseChannel(release.channel)}</span>
              <span role="cell">{formatActivityDateTime(release.createdAt)}</span>
              <span role="cell">
                {grantsPending ||
                grantsFailed ||
                (grant?.grant.currentReleaseId === release.id && grant.grant.status !== 'enabled')
                  ? grantScope(grant, grantsPending, grantsFailed)
                  : grant?.grant.currentReleaseId === release.id
                    ? '当前授权使用'
                    : '未纳入当前授权'}
              </span>
              <span role="cell">{release.releaseNotes.trim() || '无发布说明'}</span>
            </div>
          ))}
        </div>
      ) : null}
      <p>当前版本的使用范围 {grantScope(grant, grantsPending, grantsFailed)}</p>
      {rows[0] && rows.some((row) => row.audience === 'store') && (
        <ShareAgentCard key={rows[0].agentId} agentId={rows[0].agentId} />
      )}
      {grantHref ? (
        <Link to={grantHref}>调整使用范围</Link>
      ) : (
        <Button type="text" disabled>
          调整使用范围
        </Button>
      )}
      <p>发布新版本不自动扩大使用范围，也不替换正在执行的运行。</p>
    </section>
  );
}
