import { useId, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Checkbox, Input, QRCode } from '@keeco/components/basic';
import { DisconnectAccountButton } from '@keeco/components/basic/ConnectionDialogTitle';
import { Disclosure } from '@keeco/components/basic/Disclosure';
import { apiGet, apiCommand } from '@keeco/shared/api/client';
import { interfaceCopy as copy } from '@keeco/shared/interfaceCopy';

type Access = { id: string; client: string; active: boolean; tools: string[]; url: string | null };
type Created = { id: string; url: string; token: string };
export function PluginMcpSharing({
  installationId,
  packageKey,
  readOnly = false
}: {
  installationId: string;
  packageKey: string;
  readOnly?: boolean;
}) {
  const clientInput = useId();
  const [name, setName] = useState('Codex');
  const [selected, setSelected] = useState<string[]>([]);
  const [created, setCreated] = useState<Created | null>(null);
  const client = useQueryClient();
  const key = ['plugin-mcp-sharing', installationId, packageKey];
  const path = '/api/v1/plugin-mcp/installations/' + encodeURIComponent(installationId);
  const access = useQuery({
    queryKey: key,
    queryFn: ({ signal }) =>
      apiGet<{
        tools: { name: string; title: string }[];
        clients: Access[];
        listenerError: string;
      }>(path, { signal, query: { key: packageKey } }),
    retry: false
  });
  const create = useMutation({
    gcTime: 0,
    mutationFn: () =>
      apiCommand<Created>(path, { client: name.trim(), key: packageKey, tools: selected }),
    onSuccess: async (result) => {
      setCreated(result);
      setSelected([]);
      await client.invalidateQueries({ queryKey: key });
    }
  });
  const revoke = useMutation({
    mutationFn: (id: string) =>
      apiCommand('/api/v1/plugin-mcp/clients/' + encodeURIComponent(id) + '/revoke', {}),
    onSuccess: async (_, id) => {
      if (created?.id === id) setCreated(null);
      await client.invalidateQueries({ queryKey: key });
    }
  });
  if (access.isLoading || (access.data && !access.data.tools.length && !access.data.clients.length))
    return null;
  const disconnect = (c: Access) => (
    <DisconnectAccountButton
      name={c.client}
      disabled={revoke.isPending}
      detail={copy('此客户端将无法继续调用已授权的 MCP 工具。')}
      onConfirm={() => revoke.mutateAsync(c.id)}
    />
  );
  if (readOnly) {
    if (access.isError)
      return (
        <p role="alert">
          {copy('无法读取连接配置')}{' '}
          <Button onClick={() => void access.refetch()}>{copy('重试')}</Button>
        </p>
      );
    if (!access.data) return null;
    return (
      <section>
        <h2>{copy('MCP 工具')}</h2>
        <ul className="plugin-tool-list">
          {access.data.tools.map((tool) => (
            <li key={tool.name}>
              {copy(tool.title)} <code>{tool.name}</code>
            </li>
          ))}
        </ul>
        {access.data.clients.map((c) => (
          <div className="plugin-service-account-heading" key={c.id}>
            <strong>{c.client}</strong>
            {disconnect(c)}
          </div>
        ))}
      </section>
    );
  }
  const error = access.error ?? create.error ?? revoke.error;
  return (
    <section className="plugin-setting-section">
      <h2>{copy('通过 MCP 共享工具')}</h2>
      {access.data && (
        <div className="application-form">
          {access.data.listenerError && <p role="alert">{access.data.listenerError}</p>}
          {access.data.tools.length > 0 && (
            <>
              <label htmlFor={clientInput}>{copy('客户端名称')}</label>
              <Input
                id={clientInput}
                value={name}
                maxLength={80}
                onChange={(e) => setName(e.target.value)}
              />
              <fieldset>
                <legend>{copy('授权工具')}</legend>
                {access.data.tools.map((t) => (
                  <Checkbox
                    key={t.name}
                    checked={selected.includes(t.name)}
                    onChange={(e) =>
                      setSelected((prev) =>
                        e.target.checked ? [...prev, t.name] : prev.filter((n) => n !== t.name)
                      )
                    }
                  >
                    {copy(t.title)}
                  </Checkbox>
                ))}
              </fieldset>
              <Button
                disabled={!name.trim() || !selected.length || create.isPending}
                loading={create.isPending}
                onClick={() => create.mutate()}
              >
                {copy('授权本机客户端')}
              </Button>
            </>
          )}
          {created && (
            <div role="status">
              <p>{copy('连接令牌仅显示一次。请在启动客户端的环境中设置以下变量。')}</p>
              <pre>
                {'export KEECO_MCP_' + created.id.replaceAll('-', '_') + '=' + created.token}
              </pre>
              <pre>
                {'codex mcp add keeco-' +
                  created.id +
                  ' --url ' +
                  created.url +
                  ' --bearer-token-env-var KEECO_MCP_' +
                  created.id.replaceAll('-', '_')}
              </pre>
              <Button
                onClick={() => {
                  setCreated(null);
                  create.reset();
                }}
              >
                {copy('隐藏令牌')}
              </Button>
            </div>
          )}
          {access.data.clients.map((c) => (
            <div key={c.id}>
              <strong>{c.client}</strong>
              {!c.active && <span>{copy('插件授权已失效')}</span>}
              <p>
                {c.tools
                  .map((n) => access.data.tools.find((t) => t.name === n)?.title ?? n)
                  .join('、')}
              </p>
              <code>{c.url}</code>
              {c.url && (
                <Disclosure>
                  <Disclosure.Summary>{copy('连接地址二维码')}</Disclosure.Summary>
                  <QRCode value={c.url} size={128} />
                </Disclosure>
              )}
              {disconnect(c)}
            </div>
          ))}
        </div>
      )}
      {error && (
        <p role="alert">
          {error.message}{' '}
          {access.isError && <Button onClick={() => void access.refetch()}>{copy('重试')}</Button>}
        </p>
      )}
    </section>
  );
}
