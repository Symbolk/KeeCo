import { useRef } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { AppInstallationDetail } from '@keeco/contracts';
import { Button, ContentState, Form, Input } from '@keeco/components/basic';
import { applicationsApi } from '@keeco/shared/api/applications';
import { interfaceCopy as copy } from '@keeco/shared/interfaceCopy';
import { applicationError } from './presentation';

export function McpQuickInstall({
  scope,
  onInstalled
}: {
  scope: readonly string[];
  onInstalled(detail: AppInstallationDetail): void;
}) {
  const client = useQueryClient();
  const intent = useRef<{ name: string; key: string } | null>(null);
  const create = useMutation({
    mutationFn: async ({ name }: { name: string }) => {
      name = name.trim();
      if (!intent.current || intent.current.name !== name)
        intent.current = {
          name,
          key: `mcp-${Date.now().toString(36)}-${Array.from(crypto.getRandomValues(new Uint8Array(8)), (byte) => byte.toString(16).padStart(2, '0')).join('')}`
        };
      const source = await applicationsApi.createMcp(name);
      await applicationsApi.inspectPackage(source);
      return applicationsApi.installPackage({
        package: source,
        requestKey: intent.current.key,
        configuration: {}
      });
    },
    onSuccess: async (detail) => {
      await client.invalidateQueries({ queryKey: scope });
      onInstalled(detail);
    }
  });
  return (
    <section className="application-contributions">
      <h2>{copy('添加 MCP 服务')}</h2>
      <p>{copy('先为服务命名，再配置服务器地址或本机程序。无需准备安装包。')}</p>
      <Form<{ name: string }>
        layout="vertical"
        className="application-form"
        onFinish={(values) => create.mutate(values)}
      >
        <Form.Item
          name="name"
          label={copy('服务名称')}
          rules={[{ required: true, whitespace: true }]}
        >
          <Input disabled={create.isPending} maxLength={160} />
        </Form.Item>
        <Button type="primary" htmlType="submit" loading={create.isPending}>
          {copy('继续配置连接')}
        </Button>
      </Form>
      {create.isError && <ContentState tone="error" title={applicationError(create.error)} />}
    </section>
  );
}
