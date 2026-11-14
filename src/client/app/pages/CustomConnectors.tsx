import type { ArchivedMcpRegistration } from '@keeco/contracts';
import { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Button,
  Input,
  Modal,
  PrimaryActionButton,
  Select,
  MultilineInput
} from '@keeco/components/basic';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { apiCommand, apiGet } from '../../shared/api/client';
import { ApiError, apiProblemCode } from '../../shared/api/errors';
import { createClientIdempotencyKey } from '../../shared/api/idempotency';
import type { ProviderCatalogEntry } from '@keeco/plugins/builtin/connections/client/connectionAttempt';
import { StandardPluginManagement } from './StandardPluginManagement';
import { GenericConnectionDialog } from '@keeco/plugins/builtin/connections/client/GenericConnectionDialog';
import {
  connectionScopes,
  connectionScopeTitles
} from '@keeco/plugins/builtin/connections/client/connectionRows';
import './CustomConnectors.css';

type Connector = {
  installationId: string;
  packageId: string;
  packageKey: string;
  name: string;
  status: string;
};
const endpoint = '/api/v1/standard-plugins/custom-connectors';
const queryKey = ['custom-mcp-connectors'];
export function useCustomConnectorCatalog(owner?: string) {
  const options = owner ? { inheritTenantScope: false, query: { scope: 'own' } } : undefined;
  return useQuery({
    queryKey: owner ? [...queryKey, owner] : queryKey,
    retry: false,
    queryFn: () => apiGet<{ connectors: Connector[]; stdioPrograms?: string[] }>(endpoint, options)
  });
}
const statusLabels: Record<string, string> = {
  active: '已连接',
  installed_disabled: '未连接',
  failed: '连接失败',
  activating: '正在连接',
  releasing: '正在断开',
  unavailable: '连接不可用'
};

export function CustomConnectors({
  open,
  recovery,
  onClose,
  httpProvider,
  onConnected,
  mcpOnly = false,
  httpLoading = false
}: {
  open: boolean;
  recovery?: { owner: string; registration: ArchivedMcpRegistration };
  onClose(): void;
  httpProvider?: ProviderCatalogEntry | undefined;
  onConnected(): void;
  httpLoading?: boolean;
  mcpOnly?: boolean;
}) {
  useInterfaceLanguage();
  const client = useQueryClient();
  const catalog = useCustomConnectorCatalog(recovery?.owner);
  const registration = recovery?.registration;
  const [protocol, setProtocol] = useState(mcpOnly ? 'mcp' : 'http');
  const [name, setName] = useState(registration?.name ?? '');
  const [url, setUrl] = useState(
    registration?.transport === 'streamable-http' ? (registration.url ?? '') : ''
  );
  const [transport, setTransport] = useState<'streamable-http' | 'stdio'>(
    registration?.transport ?? 'streamable-http'
  );
  const [program, setProgram] = useState(
    registration?.transport === 'stdio' ? (registration.command ?? '') : ''
  );
  const [argumentsJson, setArgumentsJson] = useState('');
  const programs = catalog.data?.stdioPrograms ?? [];
  const stdio = mcpOnly && transport === 'stdio';
  const ready = Boolean(name.trim() && (stdio ? programs.includes(program) : url.trim()));
  const [busy, setBusy] = useState(false);
  const [httpBusy, setHttpBusy] = useState(false);
  const [error, setError] = useState('');
  const [managed, setManaged] = useState<Connector | null>(null);
  const pending = useRef(false);
  // A retry uses exactly the same receipt, including after a lost response.
  const submission = useRef<{ input: string; key: string } | null>(null);
  const unavailable =
    catalog.error instanceof ApiError && [403, 404].includes(catalog.error.status);
  const refresh = () => client.invalidateQueries({ queryKey });
  async function create() {
    if (pending.current) return;
    if (!ready || catalog.isError || catalog.isPending) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      let input;
      if (stdio) {
        let args: unknown;
        try {
          args = JSON.parse(argumentsJson.trim() || '[]');
        } catch {
          throw new Error('请将参数填写为 JSON 字符串数组。');
        }
        if (
          !Array.isArray(args) ||
          args.length > 64 ||
          args.some((arg) => typeof arg !== 'string' || arg.length > 1024 || arg.includes('\0'))
        )
          throw new Error('请输入最多 64 个字符串参数，每个参数最多 1024 个字符。');
        input = { name: name.trim(), transport: 'stdio', command: program, args };
      } else {
        const parsed = new URL(url.trim());
        if (
          !['https:', 'http:'].includes(parsed.protocol) ||
          parsed.username ||
          parsed.password ||
          parsed.hash
        )
          throw new Error('请输入 HTTP(S) 服务地址，不要在地址中包含账号、密码或片段。');
        input = { name: name.trim(), url: url.trim(), transport: 'streamable-http' };
      }
      const serialized = JSON.stringify(input);
      if (submission.current?.input !== serialized)
        submission.current = { input: serialized, key: createClientIdempotencyKey('custom-mcp') };
      const result = await apiCommand<{ connector: Connector }>(
        endpoint,
        {
          ...input,
          idempotencyKey: submission.current.key
        },
        ...(recovery ? ([{ inheritTenantScope: false, query: { scope: 'own' } }] as const) : [])
      );
      setManaged(result.connector);
      onConnected();
      setName('');
      setUrl('');
      setProgram('');
      setArgumentsJson('');
      setTransport('streamable-http');
      submission.current = null;
      if (!recovery) onClose();
      void refresh();
    } catch (cause) {
      setError(
        cause instanceof ApiError
          ? recovery && apiProblemCode(cause) === 'personal_plugin_catalog_required'
            ? '请切换到此归档所属的个人空间，再重新登记 MCP。'
            : cause.status === 403
              ? '没有权限新建 MCP 连接器。'
              : cause.status === 400
                ? stdio
                  ? '程序或参数不可用，请刷新后选择已注册的程序。'
                  : '地址无效：远程服务须使用 HTTPS；HTTP 仅支持本机回环地址。'
                : '连接器保存失败，请重试。'
          : cause instanceof Error
            ? cause.message
            : '连接器保存失败，请重试。'
      );
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  return (
    <>
      {!mcpOnly && catalog.data?.connectors.length ? (
        <ul className="profile-connections-list" aria-label={interfaceCopy('自定义连接器')}>
          {catalog.data.connectors.map((row) => (
            <li className="profile-connections-row" key={row.installationId}>
              <div className="profile-connections-row-head">
                <span>
                  {row.name}
                  <span className="profile-connections-status">
                    MCP · {interfaceCopy(statusLabels[row.status] ?? '状态待确认')}
                  </span>
                </span>
                <Button type="text" onClick={() => setManaged(row)}>
                  {interfaceCopy('管理连接')}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      ) : null}
      {!mcpOnly &&
        catalog.isError &&
        !(catalog.error instanceof ApiError && catalog.error.status === 404) &&
        !open && (
          <Alert
            type="error"
            title={interfaceCopy('自定义连接器暂时无法加载。')}
            action={
              <Button type="text" loading={catalog.isFetching} onClick={() => void refresh()}>
                {interfaceCopy('重试')}
              </Button>
            }
          />
        )}
      <Modal
        forceRender
        open={open || !!managed}
        title={managed ? managed.name : interfaceCopy('新建自定义连接器')}
        overlaySize="standard"
        footer={null}
        closable={!busy}
        maskClosable={!busy}
        keyboard={!busy}
        onCancel={() => {
          if (pending.current) return;
          if (managed) {
            setManaged(null);
            if (recovery) onClose();
            void refresh();
          } else onClose();
        }}
      >
        {managed ? (
          <StandardPluginManagement
            packageKey={managed.packageKey}
            packageId={managed.packageId}
            connectionOnly
          />
        ) : (
          <div className="custom-connector-form">
            {mcpOnly && catalog.isError && (
              <Alert
                type="error"
                title={interfaceCopy('自定义连接器暂时无法加载。')}
                action={<Button onClick={() => void refresh()}>{interfaceCopy('重试')}</Button>}
              />
            )}
            {!mcpOnly && (
              <label>
                {interfaceCopy('协议')}
                <Select
                  aria-label={interfaceCopy('协议')}
                  value={protocol}
                  disabled={busy || httpBusy}
                  options={[
                    { value: 'http', label: 'HTTP' },
                    { value: 'mcp', label: 'MCP' }
                  ]}
                  onChange={(value) => {
                    setProtocol(value);
                    setError('');
                  }}
                />
              </label>
            )}
            {httpProvider?.available ? (
              <GenericConnectionDialog
                contentOnly
                open={open && protocol === 'http'}
                preserveDraftOnClose={open && protocol !== 'http'}
                providerId={httpProvider.providerId}
                providerTitle={httpProvider.title}
                requestedScopes={connectionScopes(httpProvider)}
                scopeTitles={connectionScopeTitles(httpProvider)}
                returnToKind="settings"
                onClose={onClose}
                onBusyChange={setHttpBusy}
                fieldHints={{
                  audience: { placeholder: 'https://api.example.com', help: '仅支持 HTTPS 地址' }
                }}
                onConnected={() => {
                  onConnected();
                  onClose();
                }}
              />
            ) : protocol === 'http' ? (
              <>
                {httpLoading ? (
                  <p role="status">{interfaceCopy('正在加载连接方式…')}</p>
                ) : (
                  <Alert
                    type="warning"
                    title={interfaceCopy(httpProvider?.reason || '此设备暂不可用。')}
                  />
                )}
                <div className="custom-connector-actions">
                  <Button type="text" onClick={onClose}>
                    {interfaceCopy('取消')}
                  </Button>
                </div>
              </>
            ) : null}
            {protocol === 'mcp' && (
              <form
                className="custom-connector-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  void create();
                }}
              >
                <label>
                  {interfaceCopy('名称')}
                  <Input
                    aria-label={interfaceCopy('名称')}
                    value={name}
                    maxLength={100}
                    disabled={busy}
                    onChange={(event) => setName(event.target.value)}
                  />
                </label>
                {mcpOnly && (
                  <label>
                    {interfaceCopy('传输方式')}
                    <Select
                      aria-label={interfaceCopy('传输方式')}
                      value={transport}
                      disabled={busy}
                      options={[
                        { value: 'streamable-http', label: 'Streamable HTTP' },
                        { value: 'stdio', label: interfaceCopy('本机程序（stdio）') }
                      ]}
                      onChange={(value) => {
                        setTransport(value);
                        setError('');
                      }}
                    />
                  </label>
                )}
                {stdio ? (
                  <>
                    {programs.length ? (
                      <label>
                        {interfaceCopy('已注册的程序')}
                        <Select
                          aria-label={interfaceCopy('已注册的程序')}
                          value={programs.includes(program) ? program : undefined}
                          disabled={busy}
                          options={programs.map((id) => ({ value: id, label: id }))}
                          onChange={setProgram}
                        />
                      </label>
                    ) : (
                      <p role="status">{interfaceCopy('此宿主尚无可用的已注册程序。')}</p>
                    )}
                    <label>
                      {interfaceCopy('程序参数（JSON 数组）')}
                      <MultilineInput
                        aria-label={interfaceCopy('程序参数（JSON 数组）')}
                        value={argumentsJson}
                        placeholder='["--mode", "read only"]'
                        disabled={busy || !programs.length}
                        onChange={(event) => setArgumentsJson(event.target.value)}
                      />
                    </label>
                  </>
                ) : (
                  <label>
                    {interfaceCopy('服务地址')}
                    <Input
                      aria-label={interfaceCopy('服务地址')}
                      value={url}
                      maxLength={2048}
                      disabled={busy}
                      placeholder="https://example.com/mcp"
                      onChange={(event) => setUrl(event.target.value)}
                    />
                  </label>
                )}
                {!mcpOnly && <p>{interfaceCopy('传输方式：Streamable HTTP')}</p>}
                <p>{interfaceCopy('保存后确认访问范围和工具权限，再启用连接。')}</p>
                {!mcpOnly && catalog.isError && (
                  <Alert
                    type="error"
                    title={interfaceCopy(
                      unavailable
                        ? '此设备不可用或没有 MCP 连接管理权限。'
                        : 'MCP 连接管理暂时无法加载。'
                    )}
                    action={
                      <Button
                        type="text"
                        loading={catalog.isFetching}
                        onClick={() => void refresh()}
                      >
                        {interfaceCopy('重试')}
                      </Button>
                    }
                  />
                )}
                {error && <Alert type="error" title={interfaceCopy(error)} />}
                <div className="custom-connector-actions">
                  <Button type="text" disabled={busy} onClick={onClose}>
                    {interfaceCopy('取消')}
                  </Button>
                  <PrimaryActionButton
                    htmlType="submit"
                    loading={busy}
                    disabled={!ready || catalog.isPending || catalog.isError}
                  >
                    {interfaceCopy('保存并配置授权')}
                  </PrimaryActionButton>
                </div>
              </form>
            )}
          </div>
        )}
      </Modal>
    </>
  );
}
