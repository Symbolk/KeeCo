import { RevokeMcpApproval } from './RevokeMcpApproval';
import { useQuery } from '@tanstack/react-query';
import { Button, ContentState } from '@keeco/components/basic';
import { apiGet } from '@keeco/shared/api/client';
import { ApiError } from '@keeco/shared/api/errors';
import { useAuth } from '@keeco/shared/auth';
import { authSubjectId } from '@keeco/shared/auth/subject';
import { interfaceCopy as copy } from '@keeco/shared/interfaceCopy';

type Approval = {
  installationId: string;
  componentId: string;
  packageDigest: string;
  status: string;
  revision: number;
};

export function usePluginMcpApprovals(digest: string, installationIds: string[], own = false) {
  const { user } = useAuth();
  return useQuery({
    queryKey: [
      'standard-plugin-mcp-access',
      authSubjectId(user),
      user?.tenantId,
      digest,
      installationIds,
      own
    ],
    queryFn: async ({ signal }) => {
      const results = await Promise.all(
        installationIds.map((installationId) =>
          apiGet<{ data: Approval[] }>('/api/v1/mcp/approvals', {
            signal,
            query: { installationId, ...(own ? { scope: 'own' } : {}) }
          })
        )
      );
      return results.flatMap((result) => result.data);
    },
    enabled: installationIds.length > 0,
    retry: false
  });
}

export function PluginMcpAccessSummary({
  servers,
  installationIds,
  digest
}: {
  servers: { key: string; name: string }[];
  installationIds: string[];
  digest: string;
}) {
  const approvals = usePluginMcpApprovals(digest, installationIds);
  if (installationIds.length && approvals.isPending)
    return <ContentState busy title={copy('正在读取插件')} />;
  if (approvals.error instanceof ApiError && approvals.error.status === 403)
    return <p>{copy('当前账号无权查看连接授权。')}</p>;
  if (approvals.isError)
    return (
      <ContentState
        tone="error"
        title={copy('无法读取连接配置')}
        actions={<Button onClick={() => void approvals.refetch()}>{copy('重试')}</Button>}
      />
    );
  const rows = servers.map((server) => {
    const grants = (approvals.data ?? []).filter(
      (a) =>
        installationIds.includes(a.installationId) &&
        a.packageDigest === digest &&
        a.componentId === server.key &&
        a.status === 'approved'
    );
    return { ...server, grants };
  });
  return (
    <>
      <h2>{copy('连接')}</h2>
      <ul className="plugin-features">
        {rows.map((row) => (
          <li key={row.key}>
            <strong>{row.name}</strong>
            <span>{copy(row.grants.length ? '已配置连接' : '连接未配置')}</span>
          </li>
        ))}
      </ul>
      <h2>{copy('授权')}</h2>
      <ul className="plugin-features">
        {rows.map((row) => (
          <li key={row.key}>
            <strong>{row.name}</strong>
            <span>{row.grants.length ? copy('已授权') : copy('未授权')}</span>
            {row.grants.map((grant) => (
              <RevokeMcpApproval key={grant.installationId} grant={grant} name={row.name} />
            ))}
          </li>
        ))}
      </ul>
    </>
  );
}
