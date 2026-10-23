import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Button, Input } from '@keeco/components/basic';
import { apiCommand, apiGet } from '../../shared/api/client';
import { queryKeys } from '../../shared/hooks/queryKeys';
import { useAuth } from '../../shared/auth';
import { pluginStatusLabels } from '../../shared/pluginMarket/statusLabels';
import './StandardPluginManagement.css';

type Component = {
  id: string;
  name: string;
  kind: string;
  descriptor: {
    config?: {
      type?: string;
      url?: string;
      command?: string;
      args?: string[];
      cwd?: string;
      executableId?: string;
    };
  };
};
type Snapshot = {
  installation: { id: string; packageId: string; controlVersion: number; observedState: string };
  revision: {
    packageId: string;
    packageKey: string;
    digest: string;
    originalVersion: string | null;
    components: Component[];
  };
  control: { phase: string };
};
type Approval = {
  componentId: string;
  installationId: string;
  packageDigest: string;
  revision: number;
  status: string;
  addresses: string[];
  allowPrivateNetwork: boolean;
  tools: string[];
};

/** The same installation and approval controls are used on every host. */
export function StandardPluginManagement({
  packageKey,
  packageId
}: {
  packageKey: string;
  packageId?: string | undefined;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const { user } = useAuth();
  const client = useQueryClient();
  const key = ['standard-plugin-management', user?.accountId, packageKey];
  const state = useQuery({
    queryKey: key,
    queryFn: async ({ signal }) => {
      const installations = await apiGet<Snapshot[]>('/api/v1/standard-plugins/installations', {
        signal
      });
      const approvals = await apiGet<{ data: Approval[] }>('/api/v1/mcp/approvals', { signal });
      return {
        installations: installations.filter((row) => row.revision.packageKey === packageKey),
        approvals: approvals.data
      };
    },
    retry: false
  });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const refresh = async () => {
    await client.invalidateQueries({ queryKey: key });
    await client.invalidateQueries({
      queryKey: queryKeys.pluginMarket.catalog(user?.tenantId ?? '')
    });
    await client.invalidateQueries({ queryKey: queryKeys.sessionPluginCatalog.current });
  };
  const action = async (
    row: Snapshot,
    kind: 'enable' | 'disable' | 'recover' | 'upgrade' | 'revoke'
  ) => {
    setBusy(true);
    setError('');
    try {
      await apiCommand(`/api/v1/standard-plugins/installations/${row.installation.id}/${kind}`, {
        expectedControlVersion: row.installation.controlVersion,
        ...(kind === 'upgrade' ? { targetPackageId: packageId } : {})
      });
      await refresh();
    } catch {
      setError('操作未完成。请刷新检查当前版本、连接授权及运行状态后重试。');
    } finally {
      setBusy(false);
    }
  };
  if (state.isPending) return <p role="status">{interfaceCopy('正在读取插件安装和授权…')}</p>;
  if (state.isError)
    return (
      <p role="alert">
        {interfaceCopy('无法读取插件管理。')}
        <Button type="text" onClick={() => void state.refetch()}>
          {interfaceCopy('重试')}
        </Button>
      </p>
    );
  if (!state.data.installations.length) return null;
  return (
    <section className="standard-plugin-management" aria-label={interfaceCopy('插件安装管理')}>
      <h2>
        {state.data.installations.some((row) =>
          row.revision.components.some((c) => c.kind === 'mcp-server')
        )
          ? interfaceCopy('安装与连接')
          : interfaceCopy('安装与启停')}
      </h2>
      {error && <p role="alert">{error}</p>}
      {state.data.installations
        .filter((row) => row.installation.observedState !== 'tombstoned')
        .map((row) => {
          const active = row.installation.observedState === 'active';
          const transitioning = row.control.phase !== 'idle';
          return (
            <article key={row.installation.id}>
              <p>
                {interfaceCopy('安装版本：')}
                {row.revision.originalVersion ?? row.revision.digest} ·{' '}
                {pluginStatusLabels[row.installation.observedState] ?? interfaceCopy('状态待确认')}
              </p>
              <Button
                type="text"
                disabled={
                  busy ||
                  transitioning ||
                  (!active && row.installation.observedState !== 'installed_disabled')
                }
                onClick={() => void action(row, active ? 'disable' : 'enable')}
              >
                {active ? interfaceCopy('停用插件') : interfaceCopy('启用插件')}
              </Button>
              {(row.installation.observedState === 'failed' || transitioning) && (
                <Button type="text" disabled={busy} onClick={() => void action(row, 'recover')}>
                  {interfaceCopy('恢复安装')}
                </Button>
              )}
              {packageId && packageId !== row.installation.packageId && (
                <>
                  <Button
                    type="text"
                    disabled={busy || active || transitioning}
                    onClick={() => void action(row, 'upgrade')}
                  >
                    {interfaceCopy('切换到此版本')}
                  </Button>
                  {active && (
                    <p>{interfaceCopy('切换版本前请先停用，再核对新版本的连接和工具授权。')}</p>
                  )}
                </>
              )}
              {!row.revision.components.some((c) => c.kind === 'session-command') && (
                <Button
                  type="text"
                  disabled={busy || active || transitioning}
                  onClick={() => void action(row, 'revoke')}
                >
                  {interfaceCopy('移除安装')}
                </Button>
              )}
              {row.revision.components
                .filter((c) => c.kind === 'mcp-server')
                .map((component) => {
                  const approval = state.data.approvals.find(
                    (a) =>
                      a.installationId === row.installation.id &&
                      a.componentId === component.id &&
                      a.packageDigest === row.revision.digest
                  );
                  return (
                    <McpApprovalForm
                      key={`${component.id}:${approval?.revision ?? 0}`}
                      component={component}
                      snapshot={row}
                      approval={approval}
                      changed={refresh}
                    />
                  );
                })}
            </article>
          );
        })}
      <p>
        {state.data.installations.some((row) =>
          row.revision.components.some((c) => c.kind === 'session-command')
        )
          ? interfaceCopy('启停后，输入框的 / 和 + 菜单会同步更新。')
          : interfaceCopy('授权后可在会话中选择此插件。')}
        <Link to="/authorizations">{interfaceCopy('查看能力与授权')}</Link>
      </p>
    </section>
  );
}

function McpApprovalForm({
  component,
  snapshot,
  approval,
  changed
}: {
  component: Component;
  snapshot: Snapshot;
  approval?: Approval | undefined;
  changed(): Promise<void>;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const active = snapshot.installation.observedState === 'active';
  const config = component.descriptor.config;
  const stdio = config?.type === 'stdio' || !!config?.command;
  const endpoint = stdio ? '' : (config?.url ?? '');
  const [addresses, setAddresses] = useState(approval?.addresses.join(', ') ?? '');
  const [tools, setTools] = useState(approval?.tools.join(', ') ?? '');
  const [privateNetwork, setPrivateNetwork] = useState(approval?.allowPrivateNetwork ?? false);
  const [credential, setCredential] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const list = (value: string) =>
    value
      .split(/[,，\n]/)
      .map((part) => part.trim())
      .filter(Boolean);
  const run = async (kind: 'approve' | 'revoke' | 'resolve') => {
    setBusy(true);
    setError('');
    try {
      if (kind === 'resolve') {
        const result = await apiCommand<{ data: { addresses: string[] } }>(
          '/api/v1/mcp/endpoint-addresses',
          { url: endpoint }
        );
        setAddresses(result.data.addresses.join(', '));
        return;
      }
      const identity = {
        installationId: snapshot.installation.id,
        componentId: component.id,
        packageDigest: snapshot.revision.digest,
        expectedRevision: approval?.revision ?? null
      };
      if (kind === 'revoke') await apiCommand('/api/v1/mcp/approvals/revoke', identity);
      else {
        const values: unknown = credential ? JSON.parse(credential) : {};
        if (
          !values ||
          typeof values !== 'object' ||
          Array.isArray(values) ||
          Object.values(values).some((v) => typeof v !== 'string')
        )
          throw new Error('Invalid credentials');
        await apiCommand('/api/v1/mcp/approvals', {
          ...identity,
          url: endpoint,
          addresses: stdio ? [] : list(addresses),
          allowPrivateNetwork: stdio ? false : privateNetwork,
          tools: list(tools),
          headers: stdio ? {} : values,
          ...(stdio ? { environment: values } : {}),
          ...(!credential && approval?.status === 'approved' ? { preserveCredentials: true } : {})
        });
        setCredential('');
      }
      await changed();
    } catch {
      setError('授权未完成，请核对地址、IP、工具名和凭据格式，并检查该版本是否仍然有效。');
    } finally {
      setBusy(false);
    }
  };
  return (
    <section
      className="mcp-connection-form"
      aria-label={interfaceCopy('MCP 连接 {{v0}}', { v0: component.name })}
    >
      <h3>{component.name}</h3>
      <p>
        {approval?.status === 'approved'
          ? interfaceCopy('连接已授权')
          : interfaceCopy('连接尚未授权或已撤销')}
      </p>
      <p>
        {stdio
          ? interfaceCopy('宿主程序：{{v0}}（仅可使用宿主明确批准的程序）', {
              v0: config?.executableId ?? config?.command ?? ''
            })
          : interfaceCopy('服务地址：{{v0}}', { v0: endpoint })}
      </p>
      {stdio && config?.command && (
        <p>
          {interfaceCopy('参数：')}
          {config.args?.map((value) => JSON.stringify(value)).join(' ') || interfaceCopy('无')}
          <br />
          {interfaceCopy('工作目录：')}
          {config.cwd ?? '${PLUGIN_ROOT}'}
          <br />
          {interfaceCopy('启用后将以当前系统账号运行该版本的插件程序；插件数据在升级后保留。')}
        </p>
      )}
      {!stdio && (
        <>
          <label>
            {interfaceCopy('允许的 IP 地址')}
            <Input
              aria-label={interfaceCopy('{{v0}} 允许的 IP 地址', { v0: component.name })}
              value={addresses}
              onChange={(e) => setAddresses(e.target.value)}
              disabled={busy}
            />
          </label>
          <Button type="text" disabled={busy} onClick={() => void run('resolve')}>
            {interfaceCopy('解析地址')}
          </Button>
          <label className="mcp-network-toggle">
            <input
              type="checkbox"
              checked={privateNetwork}
              disabled={busy}
              onChange={(e) => setPrivateNetwork(e.target.checked)}
            />
            {interfaceCopy('允许访问私有网络')}
          </label>
        </>
      )}
      <label>
        {interfaceCopy('允许的工具名（逗号分隔）')}
        <Input
          aria-label={interfaceCopy('{{v0}} 允许的工具名', { v0: component.name })}
          value={tools}
          disabled={busy}
          onChange={(e) => setTools(e.target.value)}
        />
      </label>
      <label>
        {stdio ? interfaceCopy('程序环境变量') : interfaceCopy('出站请求头')}（JSON）
        <Input.Password
          aria-label={interfaceCopy('{{v0}} 连接凭据', { v0: component.name })}
          value={credential}
          disabled={busy}
          autoComplete="off"
          placeholder={
            approval?.status === 'approved'
              ? interfaceCopy('留空保留已加密的凭据；填写 {} 清空')
              : interfaceCopy('例如 {"Authorization":"Bearer …"}')
          }
          onChange={(e) => setCredential(e.target.value)}
        />
      </label>
      {error && <p role="alert">{error}</p>}
      {active && <p>{interfaceCopy('修改连接授权前请先停用插件；已有任务的绑定不会自动更换。')}</p>}
      <div className="mcp-connection-actions">
        <Button
          type="text"
          disabled={busy || active || !list(tools).length || (!stdio && !list(addresses).length)}
          onClick={() => void run('approve')}
        >
          {interfaceCopy('保存连接授权')}
        </Button>
        <Button
          type="text"
          disabled={busy || approval?.status !== 'approved'}
          onClick={() => void run('revoke')}
        >
          {interfaceCopy('撤销连接授权')}
        </Button>
      </div>
    </section>
  );
}
