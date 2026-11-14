import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CustomConnectors } from './CustomConnectors';
import type { ArchivedMcpRegistration, ArchivedPackageBytes } from '@keeco/contracts';
import { Button, Disclosure } from '@keeco/components/basic';
import { apiCommand, apiGet } from '@keeco/shared/api/client';
import { ApiError, apiProblemCode } from '@keeco/shared/api/errors';
import { interfaceCopy as copy } from '@keeco/shared/interfaceCopy';
import { downloadArtifactContent } from './collaborationArtifactModel';

const root = '/api/v1/standard-plugins';
const archive = root + '/package-archive';
const ownScope = { inheritTenantScope: false, query: { scope: 'own' } } as const;
type Row = { digest: string; created: string };

function originalFiles({ files }: ArchivedPackageBytes) {
  const original = files.filter(({ path }) => path !== 'app.yaml');
  const plugin = original.find((file) => file.path === 'upstream/plugin.json');
  const skill = original.find((file) => /^skills\/[^/]+\/SKILL\.md$/.test(file.path));
  const prefix = plugin ? 'upstream/' : skill?.path.slice(0, -'SKILL.md'.length);
  if (!prefix || !original.every((file) => file.path.startsWith(prefix))) return null;
  return {
    format: plugin ? 'agent-plugins' : 'skill',
    files: original.map(({ path, base64 }) => ({
      path: path.slice(prefix.length),
      contentBase64: base64
    }))
  };
}

function ArchivedPackageRow({
  row,
  owner,
  onImported
}: {
  row: Row;
  owner: string;
  onImported(key: string): void;
}) {
  const [busy, setBusy] = useState(false);
  const [showRegistrations, setShowRegistrations] = useState(false);
  const [recovery, setRecovery] = useState<ArchivedMcpRegistration>();
  const registrations = useQuery({
    queryKey: ['plugin-archive-mcp', owner, row.digest],
    enabled: showRegistrations,
    retry: false,
    queryFn: ({ signal }) =>
      apiGet<ArchivedMcpRegistration[]>(
        archive + '/' + encodeURIComponent(row.digest) + '/mcp-registrations',
        { ...ownScope, signal }
      )
  });
  const [error, setError] = useState('');
  const [unsupported, setUnsupported] = useState(false);
  const [head, setHead] = useState<string>();
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  const read = async (operation: 'download' | 'import') => {
    if (pending.current) return;
    const request = new AbortController();
    pending.current = request;
    setBusy(true);
    setError('');
    const options = { ...ownScope, signal: request.signal };
    try {
      if (operation === 'import') await apiGet(root + '/capabilities', options);
      request.signal.throwIfAborted();
      const bytes = await apiGet<ArchivedPackageBytes>(
        archive + '/' + encodeURIComponent(row.digest),
        options
      );
      request.signal.throwIfAborted();
      if (operation === 'download') {
        downloadArtifactContent({
          name: 'package-' + row.digest.slice(7) + '.json',
          mediaType: 'application/json',
          content: JSON.stringify(bytes)
        });
        return;
      }
      const original = originalFiles(bytes);
      if (!original) {
        setUnsupported(true);
        setShowRegistrations(true);
        setError(copy('此安装包只能下载。可导入的格式为 Agent Plugins 和单个技能目录。'));
        return;
      }
      try {
        const { revision } = await apiCommand<{ revision: { packageKey: string } }>(
          root + '/imports',
          {
            format: original.format,
            files: original.files,
            idempotencyKey: ['restore', row.digest, head].filter(Boolean).join(':'),
            ...(head ? { expectedHeadDigest: head } : {})
          },
          options
        );
        request.signal.throwIfAborted();
        onImported(revision.packageKey);
      } catch (cause) {
        if (!(cause instanceof ApiError) || cause.status !== 409) throw cause;
        const current = (cause.body as { error?: { expectedHeadDigest?: string } } | null)?.error
          ?.expectedHeadDigest;
        if (!current || !/^sha256:[a-f0-9]{64}$/.test(current)) throw cause;
        request.signal.throwIfAborted();
        setHead(current);
        setError(copy('已有同名插件。确认后将归档内容导入为新版本。'));
      }
    } catch (cause) {
      if (!request.signal.aborted)
        setError(
          cause instanceof ApiError && apiProblemCode(cause) === 'personal_plugin_catalog_required'
            ? copy('请切换到此安装包所属的个人空间，再导入插件。')
            : cause instanceof ApiError && cause.status === 403
              ? copy('没有读取归档或导入插件的权限。')
              : copy('操作失败，请重试。你也可以下载原始安装包。')
        );
    } finally {
      pending.current = null;
      if (!request.signal.aborted) setBusy(false);
    }
  };
  return (
    <li>
      <span>
        {new Date(row.created).toLocaleDateString()} · {row.digest.slice(7, 19)}
      </span>
      <Button type="text" disabled={busy} onClick={() => void read('download')}>
        {copy('下载')}
      </Button>
      {!unsupported && (
        <Button type="text" disabled={busy} onClick={() => void read('import')}>
          {copy(head ? '导入新版本' : '导入为插件')}
        </Button>
      )}
      <Disclosure
        open={showRegistrations}
        onToggle={(event) => setShowRegistrations(event.currentTarget.open)}
      >
        <Disclosure.Summary>{copy('旧 MCP 登记')}</Disclosure.Summary>
        {registrations.isError && (
          <p role="alert">
            {copy('无法读取旧 MCP 登记。')}{' '}
            <Button onClick={() => void registrations.refetch()}>{copy('重试')}</Button>
          </p>
        )}
        {registrations.data?.length === 0 && <p>{copy('没有可恢复的 MCP 登记。')}</p>}
        {registrations.data?.map((record) => (
          <div key={record.id}>
            <strong>{record.name}</strong> ·{' '}
            {record.transport === 'stdio' ? 'stdio' : 'Streamable HTTP'}
            {record.transport === 'stdio' ? (
              record.command ? (
                <code>{record.command}</code>
              ) : (
                <span>{copy('请选择当前宿主已注册的程序。')}</span>
              )
            ) : record.url ? (
              <code>{record.url}</code>
            ) : (
              <span>
                {record.origin && <code>{record.origin} </code>}
                {copy('请重新填写完整服务地址。')}
              </span>
            )}
            <Button type="text" onClick={() => setRecovery(record)}>
              {copy('重新登记 MCP')}
            </Button>
          </div>
        ))}
      </Disclosure>
      {recovery && (
        <CustomConnectors
          key={recovery.id}
          open
          mcpOnly
          recovery={{ owner, registration: recovery }}
          onConnected={() => {}}
          onClose={() => setRecovery(undefined)}
        />
      )}
      {error && <p role="alert">{error}</p>}
    </li>
  );
}

export function ArchivedPackages({
  owner,
  onImported
}: {
  owner: string;
  onImported(key: string): void;
}) {
  const rows = useQuery({
    queryKey: ['plugin-package-archive', owner],
    retry: false,
    queryFn: ({ signal }) => apiGet<Row[]>(archive, { ...ownScope, signal })
  });
  if (rows.isError)
    return (
      <p role="alert">
        {copy('无法读取历史安装包。')}{' '}
        <Button type="text" onClick={() => void rows.refetch()}>
          {copy('重试')}
        </Button>
      </p>
    );
  if (!rows.data?.length) return null;
  return (
    <Disclosure>
      <Disclosure.Summary>{copy('历史安装包')}</Disclosure.Summary>
      <ul>
        {rows.data.map((row) => (
          <ArchivedPackageRow key={row.digest} row={row} owner={owner} onImported={onImported} />
        ))}
      </ul>
    </Disclosure>
  );
}
