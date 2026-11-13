import { McpToolSelection } from './McpToolSelection';
import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Button,
  Checkbox,
  ConfirmActionButton,
  ContentState,
  Form,
  Input,
  Select
} from '@keeco/components/basic';
import {
  applicationMcpEndpointSchema,
  externalAgentNames,
  externalAgentProviderSchema,
  type AppConnection,
  type AppInstallation,
  type AppVersion,
  type ApplicationMcpApprovalView,
  type ApplicationMcpInspection,
  type ApplicationMcpOptions
} from '@keeco/contracts';
import { applicationsApi } from '@keeco/shared/api/applications';
import { interfaceCopy as copy } from '@keeco/shared/interfaceCopy';
import { applicationError } from './presentation';

export function ApplicationConnections({
  installation,
  version,
  scope,
  showInstallationFailure = true
}: {
  installation: AppInstallation;
  version: AppVersion;
  scope: readonly string[];
  showInstallationFailure?: boolean;
}) {
  const connections = useQuery({
    queryKey: [...scope, 'connections', installation.id, installation.controlRevision],
    queryFn: ({ signal }) => applicationsApi.connections(installation.id, signal),
    enabled:
      !version.revokedAt && !['uninstalled', 'uninstalling'].includes(installation.desiredState)
  });
  if (version.revokedAt || ['uninstalled', 'uninstalling'].includes(installation.desiredState))
    return <ContentState title={copy('此安装无法配置连接')} />;
  if (connections.isPending) return <ContentState title={copy('读取连接状态')} busy />;
  if (connections.isError)
    return (
      <ContentState
        tone="error"
        title={copy('连接状态读取失败')}
        actions={<Button onClick={() => void connections.refetch()}>{copy('重试')}</Button>}
      />
    );
  return (
    <section
      className="application-section application-management-connections"
      aria-label={copy('服务连接')}
    >
      <h2>{copy('服务连接')}</h2>
      {version.definition.components
        .filter((component) => component.driver === 'agent-adapter')
        .map((component) => (
          <AgentConnection
            key={component.key}
            installation={installation}
            adapter={component.adapter}
            connectionKey={component.connection}
            binding={connections.data.find((row) => row.key === component.connection)}
            scope={scope}
          />
        ))}
      {version.definition.components
        .filter((component) => component.driver === 'mcp')
        .map((component) => (
          <McpConnection
            key={component.key}
            installation={installation}
            version={version}
            showInstallationFailure={showInstallationFailure}
            componentKey={component.key}
            connectionKey={component.connection}
            binding={connections.data.find((row) => row.key === component.connection)}
            scope={scope}
          />
        ))}
    </section>
  );
}
function AgentConnection({
  installation,
  adapter,
  connectionKey,
  binding,
  scope
}: {
  installation: AppInstallation;
  adapter: string;
  connectionKey: string;
  binding?: AppConnection;
  scope: readonly string[];
}) {
  const client = useQueryClient();
  const provider = externalAgentProviderSchema.safeParse(adapter);
  const linked = binding?.state === 'connected';
  const control = useMutation({
    mutationFn: (disconnect: boolean) =>
      disconnect
        ? applicationsApi.unbindConnection(
            installation.id,
            connectionKey,
            installation.controlRevision
          )
        : applicationsApi.bindConnection(installation.id, {
            expectedRevision: installation.controlRevision,
            key: connectionKey,
            authority: { service: 'keeco.external-agents', reference: adapter },
            configuration: {}
          }),
    onSettled: () => client.invalidateQueries({ queryKey: scope })
  });
  return (
    <section className="application-section application-connection-panel">
      <div className="application-section-heading">
        <h2>{provider.success ? externalAgentNames[provider.data] : adapter}</h2>
        <span role="status">{copy(linked ? '已关联' : '未连接')}</span>
      </div>
      <p>{copy('关联本机已配置的智能体。实际运行继续使用该智能体的账号、项目和文件权限。')}</p>
      <Button
        loading={control.isPending}
        disabled={!provider.success || provider.data === 'kimi-work'}
        onClick={() => control.mutate(linked)}
      >
        {copy(linked ? '断开连接' : '连接智能体')}
      </Button>
      {control.isError && (
        <ContentState
          tone="error"
          title={applicationError(control.error)}
          description={copy('请在智能体设置中完成本机安装和账号配置后重试。')}
        />
      )}
    </section>
  );
}
function McpConnection({
  installation,
  version,
  componentKey,
  showInstallationFailure,
  connectionKey,
  binding,
  scope
}: {
  installation: AppInstallation;
  version: AppVersion;
  componentKey: string;
  showInstallationFailure: boolean;
  connectionKey: string;
  binding?: AppConnection;
  scope: readonly string[];
}) {
  const client = useQueryClient();
  const refresh = () => client.invalidateQueries({ queryKey: scope });
  const approval = useQuery({
    queryKey: [...scope, 'mcp', installation.id, componentKey],
    queryFn: ({ signal }) => applicationsApi.mcpConfiguration(installation.id, componentKey, signal)
  });
  const options = useQuery({
    queryKey: [...scope, 'mcp-options', installation.id, componentKey],
    queryFn: ({ signal }) => applicationsApi.mcpOptions(installation.id, componentKey, signal)
  });
  const [editing, setEditing] = useState(false);
  const [saveFailure, setSaveFailure] = useState('');
  const control = useMutation({
    mutationFn: async (
      command:
        | { action: 'connect'; reference: string }
        | { action: 'disconnect' }
        | { action: 'revoke' }
        | { action: 'retry' }
    ) => {
      if (command.action === 'retry')
        return applicationsApi.retry(installation.id, installation.controlRevision);
      if (command.action === 'disconnect')
        return applicationsApi.unbindConnection(
          installation.id,
          connectionKey,
          installation.controlRevision
        );
      if (command.action === 'revoke') {
        const current = approval.data;
        if (!current) throw new Error('connection_configuration_required');
        return applicationsApi.revokeMcp(installation.id, componentKey, current.revision);
      }
      return applicationsApi.bindConnection(installation.id, {
        expectedRevision: installation.controlRevision,
        key: connectionKey,
        authority: { service: 'keeco.mcp', reference: command.reference },
        configuration: {}
      });
    },
    onSettled: refresh
  });
  if (approval.isPending || options.isPending)
    return <ContentState title={copy('读取服务配置')} busy />;
  if (approval.isError || options.isError)
    return (
      <ContentState
        tone="error"
        title={copy('服务配置暂不可用')}
        description={applicationError(approval.error ?? options.error)}
        actions={
          <Button
            onClick={() => {
              void approval.refetch();
              void options.refetch();
            }}
          >
            {copy('重试')}
          </Button>
        }
      />
    );
  const current = approval.data;
  const linked =
    current?.status === 'approved' &&
    binding?.authority.reference === current.id &&
    binding.authority.revision === String(current.revision) &&
    binding.state === 'connected';
  const label = !current
    ? '未配置'
    : current.status === 'revoked'
      ? '已撤销'
      : linked && installation.observedState === 'ready'
        ? '已连接'
        : linked
          ? '已关联'
          : '待连接';
  return (
    <section className="application-section application-connection-panel">
      <div className="application-section-heading">
        <h2>
          {version.definition.components.filter((item) => item.driver === 'mcp').length === 1
            ? 'MCP'
            : connectionKey}
        </h2>
        <span role="status">{copy(label)}</span>
      </div>
      {current && (
        <>
          <p className="application-connection-address">
            {current.transport.kind === 'http'
              ? current.transport.url
              : current.transport.executableId}
          </p>
          <p>
            {copy('允许的功能')}：{current.tools.join('、') || copy('未选择')}
          </p>
        </>
      )}
      {control.isError && (
        <Alert
          type="error"
          title={
            control.variables?.action === 'connect'
              ? copy('配置已保存，连接未完成。') + applicationError(control.error)
              : applicationError(control.error)
          }
          showIcon
        />
      )}
      {saveFailure && <Alert type="error" title={saveFailure} showIcon />}
      {showInstallationFailure && linked && installation.failure && (
        <Alert type="error" title={installation.failure.message} showIcon />
      )}
      {current && !editing && (
        <div className="application-actions">
          <Button disabled={control.isPending} onClick={() => setEditing(true)}>
            {copy('修改连接')}
          </Button>
          {current.status === 'approved' && !linked && (
            <Button
              type="primary"
              loading={control.isPending}
              onClick={() => control.mutate({ action: 'connect', reference: current.id })}
            >
              {copy('连接')}
            </Button>
          )}
          {linked &&
            installation.desiredState === 'enabled' &&
            installation.observedState === 'failed' && (
              <Button
                loading={control.isPending}
                onClick={() => control.mutate({ action: 'retry' })}
              >
                {copy('重试连接')}
              </Button>
            )}
          {binding && (
            <Button
              disabled={control.isPending}
              onClick={() => control.mutate({ action: 'disconnect' })}
            >
              {copy('断开关联')}
            </Button>
          )}
          {current.status === 'approved' && (
            <ConfirmActionButton
              disabled={control.isPending}
              confirmTitle={copy('撤销此连接授权？')}
              confirmContent={copy('此应用将无法继续通过这份配置连接服务。')}
              describeError={applicationError}
              onConfirm={() => control.mutateAsync({ action: 'revoke' })}
            >
              {copy('撤销授权')}
            </ConfirmActionButton>
          )}
        </div>
      )}
      {linked && current && !editing && installation.observedState === 'ready' && (
        <McpToolSelection
          installation={installation}
          componentKey={componentKey}
          connectionKey={connectionKey}
          approval={current}
          scope={scope}
          requiredTools={version.definition.capabilities.flatMap((cap) =>
            cap.kind === 'discovery'
              ? cap.component === componentKey && cap.exports.mode === 'allowlist'
                ? cap.exports.names
                : []
              : cap.implementation.component === componentKey
                ? [cap.implementation.export]
                : []
          )}
        />
      )}
      {(!current || editing) && (
        <McpConfiguration
          key={`${installation.id}:${componentKey}:${current?.revision ?? 0}`}
          installation={installation}
          version={version}
          componentKey={componentKey}
          current={current}
          options={options.data}
          scope={scope}
          onSaveFailure={setSaveFailure}
          onSaved={async (saved) => {
            client.setQueryData([...scope, 'mcp', installation.id, componentKey], saved);
            setEditing(false);
            // The form can unmount after saving. Keep the connection result in this
            // parent so a failed binding remains visible and can retry by reference.
            await control.mutateAsync({ action: 'connect', reference: saved.id }).catch(() => {});
          }}
          onCancel={current ? () => setEditing(false) : undefined}
        />
      )}
    </section>
  );
}
interface Fields {
  transport: 'http' | 'stdio';
  url?: string;
  program?: string;
  profile: '2026-07-28' | '2025-11-25';
  tools: string[];
  authentication?: 'none' | 'bearer' | 'api-key';
  secret?: string;
  allowPrivateNetwork?: boolean;
  environment?: { name: string; value: string }[];
}
function McpConfiguration({
  installation,
  version,
  componentKey,
  current,
  options,
  scope,
  onSaveFailure,
  onSaved,
  onCancel
}: {
  installation: AppInstallation;
  version: AppVersion;
  componentKey: string;
  current: ApplicationMcpApprovalView | null;
  options: ApplicationMcpOptions;
  scope: readonly string[];
  onSaveFailure(message: string): void;
  onSaved(approval: ApplicationMcpApprovalView): Promise<void>;
  onCancel?: () => void;
}) {
  const [form] = Form.useForm<Fields>();
  const [inspection, setInspection] = useState<ApplicationMcpInspection | null>(null);
  const [localFailure, setLocalFailure] = useState('');
  const client = useQueryClient();
  const busy = useRef(false);
  const transport = Form.useWatch('transport', form) ?? 'http';
  const authentication = Form.useWatch('authentication', form);
  const declared = [
    ...new Set(
      version.definition.capabilities.flatMap((capability) =>
        capability.kind === 'discovery'
          ? capability.component === componentKey && capability.exports.mode === 'allowlist'
            ? capability.exports.names
            : []
          : capability.implementation.component === componentKey
            ? [capability.implementation.export]
            : []
      )
    )
  ];
  const discover = version.definition.capabilities.some(
    (capability) =>
      capability.kind === 'discovery' &&
      capability.component === componentKey &&
      capability.exports.mode === 'discover'
  );
  const inspect = useMutation({
    mutationFn: (url: string) =>
      applicationsApi.inspectMcp(installation.id, componentKey, url, installation.controlRevision),
    onSuccess: (result, requested) => {
      if (form.getFieldValue('url')?.trim() === requested) setInspection(result);
    }
  });
  const save = useMutation({
    onMutate: () => onSaveFailure(''),
    mutationFn: async () => {
      const values = await form.validateFields().catch(() => {
        // Ant Form's rejection contains every field value, including secrets.
        // Keep only the inline diagnostics and a safe mutation error.
        throw new Error(copy('请检查表单中标出的内容。'));
      });
      const endpoint =
        values.transport === 'http' ? applicationMcpEndpointSchema.parse(values.url?.trim()) : null;
      if (endpoint && (!inspection || new URL(endpoint).href !== inspection.url))
        throw new Error(copy('请先检查当前服务器地址。'));
      if (inspection?.privateNetwork && values.transport === 'http' && !values.allowPrivateNetwork)
        throw new Error(copy('请确认是否允许访问本机或局域网服务。'));
      const program = options.programs.find((entry) => JSON.stringify(entry) === values.program);
      if (values.transport === 'stdio' && !program)
        throw new Error(copy('请选择宿主提供的本机程序。'));
      const credentials: Record<string, string> = Object.create(null);
      if (values.transport === 'http') {
        if (values.authentication === 'bearer')
          credentials.authorization = `Bearer ${values.secret}`;
        if (values.authentication === 'api-key') credentials['x-api-key'] = values.secret!;
      } else
        for (const entry of values.environment ?? []) {
          if (Object.hasOwn(credentials, entry.name))
            throw new Error(copy('环境变量名称不能重复。'));
          credentials[entry.name] = entry.value;
        }
      const approval = await applicationsApi
        .configureMcp(installation.id, componentKey, {
          expectedInstallationRevision: installation.controlRevision,
          expectedRevision: current?.revision ?? null,
          transport:
            values.transport === 'http'
              ? {
                  kind: 'http',
                  url: inspection!.url,
                  addresses: inspection!.addresses,
                  allowPrivateNetwork: Boolean(values.allowPrivateNetwork)
                }
              : { kind: 'stdio', ...program! },
          profile: values.profile,
          tools: values.tools ?? [],
          credentials
        })
        .catch((error: unknown) => {
          onSaveFailure(applicationError(error));
          throw error;
        });
      // Never keep secret values in query data or mutation variables. Once saved, retries use the reference.
      form.setFieldsValue({ secret: undefined, environment: [], authentication: undefined });
      await onSaved(approval);
    },
    onSettled: () => client.invalidateQueries({ queryKey: scope })
  });
  return (
    <Form
      className="application-form"
      form={form}
      layout="vertical"
      initialValues={{
        transport: current?.transport.kind ?? 'http',
        url: current?.transport.kind === 'http' ? current.transport.url : '',
        program:
          current?.transport.kind === 'stdio'
            ? JSON.stringify({
                executableId: current.transport.executableId,
                isolationProfile: current.transport.isolationProfile
              })
            : undefined,
        profile: current?.profile ?? '2026-07-28',
        tools: current?.tools ?? declared,
        allowPrivateNetwork: false
      }}
      onValuesChange={(changed) => {
        if ('url' in changed || 'transport' in changed) {
          setInspection(null);
          form.setFieldValue('allowPrivateNetwork', false);
        }
        setLocalFailure('');
      }}
      onFinish={async () => {
        if (busy.current) return;
        busy.current = true;
        setLocalFailure('');
        try {
          await save.mutateAsync();
        } catch (error) {
          if (error instanceof Error && !(error && 'status' in error))
            setLocalFailure(error.message);
        } finally {
          busy.current = false;
        }
      }}
    >
      <Form.Item name="transport" label={copy('连接方式')}>
        <Select
          disabled={save.isPending}
          options={[
            { value: 'http', label: copy('服务器地址') },
            ...(options.programs.length || current?.transport.kind === 'stdio'
              ? [{ value: 'stdio', label: copy('本机程序') }]
              : [])
          ]}
        />
      </Form.Item>
      {transport === 'http' ? (
        <>
          <Form.Item
            name="url"
            label={copy('服务器地址')}
            rules={[
              { required: true, message: copy('请填写服务器地址') },
              {
                validator: async (_rule, value) => {
                  if (!applicationMcpEndpointSchema.safeParse(value?.trim()).success)
                    throw new Error(copy('请输入不含登录凭据的 HTTP 或 HTTPS 地址。'));
                }
              }
            ]}
          >
            <Input
              disabled={save.isPending}
              placeholder="https://example.com/mcp"
              autoComplete="url"
            />
          </Form.Item>
          <Button
            loading={inspect.isPending}
            disabled={save.isPending}
            onClick={async () => {
              try {
                await form.validateFields(['url']);
                inspect.mutate(form.getFieldValue('url')!.trim());
              } catch {
                /* Inline field diagnostics. */
              }
            }}
          >
            {copy('检查地址')}
          </Button>
          {inspect.isError && (
            <Alert type="error" title={copy('地址检查失败，请确认地址和网络后重试。')} showIcon />
          )}
          {inspection && (
            <>
              <p role="status">
                {copy('服务器地址已检查')} · {inspection.addresses.join('、')}
              </p>
              {inspection.privateNetwork && (
                <Form.Item name="allowPrivateNetwork" valuePropName="checked">
                  <Checkbox>{copy('允许此应用连接本机或局域网中的此服务')}</Checkbox>
                </Form.Item>
              )}
            </>
          )}
          <Form.Item
            name="authentication"
            label={copy('认证方式')}
            extra={current ? copy('修改连接会替换认证信息，请重新选择并填写。') : undefined}
            rules={[{ required: true, message: copy('请选择认证方式') }]}
          >
            <Select
              disabled={save.isPending}
              options={[
                { value: 'none', label: copy('无需认证') },
                { value: 'bearer', label: 'Bearer Token' },
                { value: 'api-key', label: 'API Key' }
              ]}
            />
          </Form.Item>
          {authentication && authentication !== 'none' && (
            <Form.Item
              name="secret"
              label={copy('访问密钥')}
              rules={[{ required: true, whitespace: true, message: copy('请填写访问密钥') }]}
            >
              <Input.Password disabled={save.isPending} autoComplete="off" />
            </Form.Item>
          )}
        </>
      ) : (
        <>
          <Form.Item
            name="program"
            label={copy('本机程序')}
            rules={[{ required: true, message: copy('请选择本机程序') }]}
          >
            <Select
              disabled={save.isPending}
              options={options.programs.map((program) => ({
                value: JSON.stringify(program),
                label: program.executableId
              }))}
            />
          </Form.Item>
          {current && (
            <p>{copy('修改连接会替换环境变量，请重新填写。仅调整工具范围可在连接后完成。')}</p>
          )}
          <Form.List name="environment">
            {(fields, { add, remove }) => (
              <>
                <p>{copy('程序所需的环境变量')}</p>
                {fields.map((field) => (
                  <div className="application-environment" key={field.key}>
                    <Form.Item
                      name={[field.name, 'name']}
                      rules={[
                        {
                          required: true,
                          pattern: /^[A-Za-z_][A-Za-z0-9_]{0,255}$/,
                          message: copy('请填写有效的环境变量名称')
                        }
                      ]}
                    >
                      <Input aria-label={copy('环境变量名称')} disabled={save.isPending} />
                    </Form.Item>
                    <Form.Item
                      name={[field.name, 'value']}
                      rules={[{ required: true, message: copy('请填写环境变量值') }]}
                    >
                      <Input.Password
                        aria-label={copy('环境变量值')}
                        disabled={save.isPending}
                        autoComplete="off"
                      />
                    </Form.Item>
                    <Button disabled={save.isPending} onClick={() => remove(field.name)}>
                      {copy('移除')}
                    </Button>
                  </div>
                ))}
                <Button disabled={save.isPending || fields.length >= 64} onClick={() => add()}>
                  {copy('添加环境变量')}
                </Button>
              </>
            )}
          </Form.List>
        </>
      )}
      <Form.Item
        name="tools"
        label={copy('允许的功能')}
        extra={
          discover
            ? copy('可以先不选择。连接后读取服务工具，再选择允许的功能。')
            : copy('仅选择此应用声明的功能；连接本身不会批准功能调用。')
        }
        rules={
          discover
            ? []
            : [{ required: true, type: 'array', min: 1, message: copy('请选择至少一项功能') }]
        }
      >
        <Select
          disabled={save.isPending}
          mode={discover ? 'tags' : 'multiple'}
          options={declared.map((name) => ({ value: name, label: name }))}
        />
      </Form.Item>
      <Form.Item name="profile" label={copy('协议版本')}>
        <Select
          disabled={save.isPending}
          options={['2026-07-28', '2025-11-25'].map((value) => ({ value, label: value }))}
        />
      </Form.Item>
      {localFailure && <Alert type="error" title={localFailure} showIcon />}
      <div className="application-actions">
        <Button
          type="primary"
          htmlType="submit"
          loading={save.isPending}
          disabled={inspect.isPending || (transport === 'http' && !inspection)}
        >
          {copy('保存并连接')}
        </Button>
        {onCancel && (
          <Button disabled={save.isPending} onClick={onCancel}>
            {copy('取消')}
          </Button>
        )}
      </div>
    </Form>
  );
}
