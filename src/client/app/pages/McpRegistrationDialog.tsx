import { linKeeMemConnection } from '@keeco/plugins/builtin/memory/public';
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
import { StandardPluginManagement } from './StandardPluginManagement';
import './McpRegistrationDialog.css';

type RegisteredPlugin = {
  installationId: string;
  packageId: string;
  packageKey: string;
  name: string;
  status: string;
};
const endpoint = '/api/v1/standard-plugins/mcp-registrations';
const queryKey = ['mcp-registration-options'];
function useMcpRegistrationOptions(owner?: string) {
  const options = owner ? { inheritTenantScope: false, query: { scope: 'own' } } : undefined;
  return useQuery({
    queryKey: owner ? [...queryKey, owner] : queryKey,
    retry: false,
    queryFn: () => apiGet<{ stdioPrograms?: string[] }>(endpoint, options)
  });
}
export function McpRegistrationDialog({
  open,
  recovery,
  integration,
  onClose,
  onConnected
}: {
  open: boolean;
  integration?: typeof linKeeMemConnection.serverName;
  recovery?: { owner: string; registration: ArchivedMcpRegistration };
  onClose(): void;
  onConnected(): void;
}) {
  useInterfaceLanguage();
  const client = useQueryClient();
  const catalog = useMcpRegistrationOptions(recovery?.owner);
  const registration = recovery?.registration;
  const library = integration === linKeeMemConnection.serverName;
  const initialName = registration?.name ?? (library ? 'LinKeeMem' : '');
  const [name, setName] = useState(initialName);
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
  const stdio = transport === 'stdio';
  const ready = Boolean(name.trim() && (stdio ? programs.includes(program) : url.trim()));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [managed, setManaged] = useState<RegisteredPlugin | null>(null);
  const pending = useRef(false);
  // A retry uses exactly the same receipt, including after a lost response.
  const submission = useRef<{ input: string; key: string } | null>(null);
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
        if (library && parsed.search)
          throw new Error('服务地址不能包含查询参数，请在授权时填写令牌。');
        input = {
          name: name.trim(),
          url: url.trim(),
          transport: 'streamable-http',
          ...(integration ? { integration } : {})
        };
      }
      const serialized = JSON.stringify(input);
      if (submission.current?.input !== serialized)
        submission.current = { input: serialized, key: createClientIdempotencyKey('custom-mcp') };
      const result = await apiCommand<{ plugin: RegisteredPlugin }>(
        endpoint,
        {
          ...input,
          idempotencyKey: submission.current.key
        },
        ...(recovery ? ([{ inheritTenantScope: false, query: { scope: 'own' } }] as const) : [])
      );
      setManaged(result.plugin);
      onConnected();
      setName(initialName);
      setUrl('');
      setProgram('');
      setArgumentsJson('');
      setTransport('streamable-http');
      submission.current = null;
      if (!recovery && !library) onClose();
      void refresh();
    } catch (cause) {
      setError(
        cause instanceof ApiError
          ? recovery && apiProblemCode(cause) === 'personal_plugin_catalog_required'
            ? '请切换到此归档所属的个人空间，再重新登记 MCP。'
            : cause.status === 403
              ? '没有权限添加 MCP 服务。'
              : cause.status === 400
                ? stdio
                  ? '程序或参数不可用，请刷新后选择已注册的程序。'
                  : '地址无效：远程服务须使用 HTTPS；HTTP 仅支持本机回环地址。'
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
    <>
      <Modal
        forceRender
        open={open || !!managed}
        title={managed ? managed.name : interfaceCopy(library ? '连接独立记忆库' : '添加 MCP 服务')}
        overlaySize="standard"
        footer={null}
        closable={!busy}
        maskClosable={!busy}
        keyboard={!busy}
        onCancel={() => {
          if (pending.current) return;
          if (managed) {
            setManaged(null);
            if (recovery || library) onClose();
            void refresh();
          } else onClose();
        }}
      >
        {managed ? (
          <StandardPluginManagement
            packageKey={managed.packageKey}
            packageId={managed.packageId}
            installationId={managed.installationId}
            connectionOnly
          />
        ) : (
          <div className="mcp-registration-form">
            {catalog.isError && (
              <Alert
                type="error"
                title={interfaceCopy('MCP 连接管理暂时无法加载。')}
                action={<Button onClick={() => void refresh()}>{interfaceCopy('重试')}</Button>}
              />
            )}
            <form
              className="mcp-registration-form"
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
              {!library && (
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
              <p>
                {interfaceCopy(
                  library
                    ? '会话使用此连接时，工具参数会发送到该记忆库。共用该库的其他智能体可能读到写入的内容。'
                    : '保存后确认访问范围和工具权限，再启用连接。'
                )}
              </p>
              {error && <Alert type="error" title={interfaceCopy(error)} />}
              <div className="mcp-registration-actions">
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
          </div>
        )}
      </Modal>
    </>
  );
}
