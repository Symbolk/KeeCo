import { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Input, Modal, PrimaryActionButton, Select } from '@keeco/components/basic';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { apiCommand, apiGet } from '../../shared/api/client';
import { ApiError } from '../../shared/api/errors';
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
export function useCustomConnectorCatalog() {
  return useQuery({
    queryKey,
    retry: false,
    queryFn: () => apiGet<{ connectors: Connector[] }>(endpoint)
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
  onClose,
  httpProvider,
  onConnected,
  httpLoading = false
}: {
  open: boolean;
  onClose(): void;
  httpProvider?: ProviderCatalogEntry | undefined;
  onConnected(): void;
  httpLoading?: boolean;
}) {
  useInterfaceLanguage();
  const client = useQueryClient();
  const catalog = useCustomConnectorCatalog();
  const [protocol, setProtocol] = useState('http');
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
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
    if (!name.trim() || !url.trim() || catalog.isError || catalog.isPending) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      const parsed = new URL(url.trim());
      if (
        !['https:', 'http:'].includes(parsed.protocol) ||
        parsed.username ||
        parsed.password ||
        parsed.hash
      )
        throw new Error('请输入 HTTP(S) 服务地址，不要在地址中包含账号、密码或片段。');
      const input = { name: name.trim(), url: url.trim(), transport: 'streamable-http' };
      const serialized = JSON.stringify(input);
      if (submission.current?.input !== serialized)
        submission.current = { input: serialized, key: createClientIdempotencyKey('custom-mcp') };
      const result = await apiCommand<{ connector: Connector }>(endpoint, {
        ...input,
        idempotencyKey: submission.current.key
      });
      setManaged(result.connector);
      setName('');
      setUrl('');
      submission.current = null;
      onClose();
      void refresh();
    } catch (cause) {
      setError(
        cause instanceof ApiError
          ? cause.status === 403
            ? '没有权限新建 MCP 连接器。'
            : cause.status === 400
              ? '地址无效：远程服务须使用 HTTPS；HTTP 仅支持本机回环地址。'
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
      {catalog.data?.connectors.length ? (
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
      {catalog.isError &&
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
                <p>{interfaceCopy('传输方式：Streamable HTTP')}</p>
                <p>{interfaceCopy('保存后确认访问范围和工具权限，再启用连接。')}</p>
                {catalog.isError && (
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
                    disabled={!name.trim() || !url.trim() || catalog.isPending || catalog.isError}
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
