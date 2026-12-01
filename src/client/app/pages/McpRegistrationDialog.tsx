import { CapabilityRecordHeader } from '@keeco/components/advanced/market/PluginDetailLayout';
import { capabilityMarks } from '@keeco/shared/assets/logos/capabilities';
import {
  mcpRegistrationCredentialDraft,
  mcpRegistrationWithoutCredentials,
  parseMcpRegistrationDocument,
  type DiscoveredMcpService,
  type McpRegisteredConnection,
  type McpRegistrationResult,
  type McpRegistrationCredentialDraft
} from '@keeco/contracts';
import { useId, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Alert,
  Button,
  Drawer,
  Tag,
  PrimaryActionButton,
  MultilineInput,
  Select
} from '@keeco/components/basic';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { apiCommand, apiGet } from '../../shared/api/client';
import { ApiError, apiProblemCode } from '../../shared/api/errors';
import { createClientIdempotencyKey } from '../../shared/api/idempotency';
import { StandardPluginManagement } from './StandardPluginManagement';
import './McpRegistrationDialog.css';

type ManagedConnection = McpRegisteredConnection & {
  credentials: McpRegistrationCredentialDraft | undefined;
};
const endpoint = '/api/v1/standard-plugins/mcp-registrations';
const example = JSON.stringify(
  {
    mcpServers: { example: { type: 'streamable-http', url: 'https://example.com/mcp' } }
  },
  null,
  2
);

export function McpRegistrationDialog({
  open,
  discovered,
  onClose,
  onConnected
}: {
  open: boolean;
  discovered?: DiscoveredMcpService;
  onClose(): void;
  onConnected(): void;
}) {
  useInterfaceLanguage();
  const formId = useId();
  const [config, setConfig] = useState(() =>
    discovered
      ? JSON.stringify(
          { mcpServers: { [discovered.name]: { type: 'streamable-http', url: discovered.url } } },
          null,
          2
        )
      : ''
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [connections, setConnections] = useState<ManagedConnection[]>([]);
  const [selected, setSelected] = useState(0);
  const managed = connections[selected];
  const catalog = useQuery({
    queryKey: ['mcp-registration-options'],
    enabled: open && !managed,
    retry: false,
    queryFn: () => apiGet<{ stdioPrograms: string[] }>(endpoint)
  });
  const programs = catalog.data?.stdioPrograms ?? [];
  const pending = useRef(false);
  const submission = useRef<{ input: string; key: string } | null>(null);

  async function create() {
    if (pending.current || !config.trim()) return;
    const document = parseMcpRegistrationDocument(config);
    if (!document) {
      setError('请输入包含 mcpServers 对象的有效 JSON。');
      return;
    }
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      const configOnly = mcpRegistrationWithoutCredentials(document);
      const serialized = JSON.stringify(configOnly);
      if (submission.current?.input !== serialized)
        submission.current = { input: serialized, key: createClientIdempotencyKey('custom-mcp') };
      const result = await apiCommand<McpRegistrationResult>(endpoint, {
        ...configOnly,
        idempotencyKey: submission.current.key
      });
      setConnections(
        result.plugins.map((plugin) => ({
          ...plugin,
          credentials: mcpRegistrationCredentialDraft(document, plugin)
        }))
      );
      setConfig('');
      submission.current = null;
      onConnected();
    } catch (cause) {
      setError(
        cause instanceof ApiError
          ? cause.status === 403
            ? '没有权限添加 MCP 服务。'
            : apiProblemCode(cause) === 'mcp_program_unavailable'
              ? '请选择宿主中已注册的程序 ID。'
              : cause.status === 400
                ? 'MCP 配置无效。请检查服务地址和传输配置。'
                : 'MCP 服务保存失败，请重试。'
          : cause instanceof Error
            ? cause.message
            : 'MCP 服务保存失败，请重试。'
      );
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return (
    <Drawer
      open={open || !!managed}
      title={
        <CapabilityRecordHeader
          compact
          name={managed?.name ?? interfaceCopy('添加 MCP 服务')}
          icon={<img src={capabilityMarks.mcp} alt="" />}
          titleTags={
            <Tag variant="filled" color="purple">
              Client
            </Tag>
          }
          {...(managed ? { publisher: interfaceCopy('连接设置') } : {})}
        />
      }
      rootClassName="mcp-registration-drawer"
      overlaySize="standard"
      footer={
        managed ? null : (
          <div className="mcp-registration-actions">
            <Button disabled={busy} onClick={onClose}>
              {interfaceCopy('取消')}
            </Button>
            <PrimaryActionButton
              form={formId}
              htmlType="submit"
              loading={busy}
              disabled={!config.trim()}
            >
              {interfaceCopy('保存并配置授权')}
            </PrimaryActionButton>
          </div>
        )
      }
      closable={{ placement: 'end', disabled: busy }}
      mask={{ closable: !busy }}
      keyboard={!busy}
      onClose={() => {
        if (!pending.current) onClose();
      }}
    >
      {managed ? (
        <>
          {connections.length > 1 && (
            <Select
              aria-label={interfaceCopy('选择要授权的 MCP 连接')}
              value={selected}
              options={connections.map(({ name }, index) => ({ label: name, value: index }))}
              onChange={setSelected}
            />
          )}
          <StandardPluginManagement
            key={managed.installationId}
            packageKey={managed.packageKey}
            packageId={managed.packageId}
            installationId={managed.installationId}
            mcpCredentialDraft={managed.credentials}
            registrySettings={{}}
            connectionOnly
          />
        </>
      ) : (
        <form
          id={formId}
          className="mcp-registration-form"
          onSubmit={(event) => {
            event.preventDefault();
            void create();
          }}
        >
          <label>
            {interfaceCopy('MCP 配置（JSON）')}
            <MultilineInput
              value={config}
              placeholder={example}
              rows={10}
              monospace
              spellCheck={false}
              disabled={busy}
              aria-invalid={!!error}
              onChange={(event) => {
                setConfig(event.target.value);
                setError('');
              }}
            />
          </label>
          <p>{interfaceCopy('粘贴包含 mcpServers 的 JSON。请求头会填入连接授权。')}</p>
          {!!programs.length && (
            <p>
              {interfaceCopy('已注册的程序')} · <code>{programs.join(', ')}</code>
            </p>
          )}
          {catalog.isError && (
            <Alert
              type="error"
              title={interfaceCopy('MCP 连接管理暂时无法加载。')}
              action={
                <Button onClick={() => void catalog.refetch()}>{interfaceCopy('重试')}</Button>
              }
            />
          )}
          {error && <Alert type="error" title={interfaceCopy(error)} />}
        </form>
      )}
    </Drawer>
  );
}
