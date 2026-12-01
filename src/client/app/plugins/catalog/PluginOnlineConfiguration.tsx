import { ContentState } from '@keeco/components/basic/ContentState';
import { Alert, Button } from '@keeco/components/basic';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useQuery } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { ChevronDown, Settings2 } from 'lucide-react';
import { apiCommand, apiGet } from '../../../shared/api/client';
import type {
  PluginConfigurationSchema,
  PluginConfigurationView
} from '../../../shared/api/pluginConfigurationTypes';
import { PluginConfigurationForm } from './PluginConfigurationForm';

export interface OnlinePluginConfiguration {
  scope: 'platform' | 'tenant';
  callbackPath?: string;
  writable: boolean;
  configured?: boolean;
  title: string;
  schema: PluginConfigurationSchema;
  values: Record<string, unknown>;
  effectiveValues: Record<string, unknown>;
  configuredFields: string[];
  secretFieldsSet: string[];
  controlVersion: number;
  applyOutcome: 'applied' | 'restart-required';
}

/** One form and submission contract across enterprise catalog and installed details. */
export function PluginOnlineConfiguration({
  configurationKey,
  tenantId
}: {
  configurationKey: string;
  tenantId: string;
}) {
  useInterfaceLanguage();
  const panelId = useId();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const path = `/api/v1/plugin-configuration/online/${encodeURIComponent(configurationKey)}`;
  const query = useQuery({
    queryKey: ['plugin-online-configuration', tenantId, configurationKey],
    queryFn: ({ signal }) =>
      apiGet<OnlinePluginConfiguration>(path, { signal, query: { tenantId } }),
    enabled: open
  });
  async function save(values: Record<string, unknown>, validateOnly: boolean) {
    if (!query.data) throw new Error(interfaceCopy('请先读取配置。'));
    setBusy(true);
    try {
      const result = await apiCommand<OnlinePluginConfiguration>(
        path,
        {
          values,
          expectedControlVersion: query.data.controlVersion,
          validateOnly
        },
        { query: { tenantId } }
      );
      if (!validateOnly) await query.refetch();
      return result;
    } finally {
      setBusy(false);
    }
  }
  const data = query.data;
  const configuration: PluginConfigurationView | undefined = data && {
    valuesAvailable: true,
    installationHandle: '',
    packageKey: configurationKey,
    pluginKey: configurationKey,
    schemaDigest: '',
    schema: data.schema,
    bindings: [],
    configuration: {
      values: data.values,
      present: true,
      scope: 'tenant',
      status: data.applyOutcome === 'applied' ? 'active' : 'checking',
      controlVersion: data.controlVersion,
      configuredFields: [...new Set([...data.configuredFields, ...data.secretFieldsSet])]
    },
    effective: {
      values: data.effectiveValues,
      source: 'tenant',
      resolutionDigest: '',
      configuredFields: data.configuredFields,
      overrideFields: [],
      inheritedFields: []
    }
  };
  return (
    <section className="plugin-online-configuration">
      <header className="plugin-configuration-entry">
        <span className="plugin-configuration-mark" aria-hidden>
          <Settings2 size={20} />
        </span>
        <h2>{interfaceCopy('应用配置')}</h2>
        <Button
          variant="outlined"
          icon={<ChevronDown size={16} />}
          onClick={() => setOpen((value) => !value)}
          aria-controls={panelId}
          aria-expanded={open}
        >
          {interfaceCopy('在线配置')}
        </Button>
      </header>
      <div id={panelId} hidden={!open} className="plugin-configuration-editor">
        {open && query.isLoading && <ContentState busy title={interfaceCopy('读取中')} />}
        {open && query.isError && (
          <Alert
            type="warning"
            showIcon
            title={interfaceCopy('无法读取配置')}
            description={query.error.message}
            action={
              <Button variant="outlined" onClick={() => void query.refetch()}>
                {interfaceCopy('重试')}
              </Button>
            }
          />
        )}
        {open && data && configuration && (
          <>
            {!data.writable && (
              <Alert
                type="warning"
                title={interfaceCopy('配置存储尚不可写，请先配置受控密钥与持久化目录。')}
              />
            )}
            {data.callbackPath && (
              <p className="plugin-callback-address">
                <span>{interfaceCopy('消息回调地址')}</span>
                <code>{new URL(data.callbackPath, window.location.origin).href}</code>
              </p>
            )}
            <PluginConfigurationForm
              configuration={configuration}
              scope="tenant"
              scopeLabel={
                data.scope === 'platform' ? interfaceCopy('平台配置') : interfaceCopy('应用配置')
              }
              configurationHint={
                data.scope === 'platform'
                  ? interfaceCopy(
                      '平台范围：影响使用同一配置文件的服务。加密保存后，重启相关服务才会生效；请按发布流程操作。清除字段可恢复部署文件中的值，不会迁移数据库。'
                    )
                  : interfaceCopy(
                      '企业资源范围：保存到该应用的加密凭据库，后续应用操作读取新值。密钥不回显；未修改的字段保持原值。验证检查字段完整性，不代表第三方连接已测试。'
                    )
              }
              statusLabel={
                data.configured === false
                  ? interfaceCopy('尚未配置')
                  : data.applyOutcome === 'restart-required'
                    ? interfaceCopy('已保存 · 当前进程待重启')
                    : data.scope === 'tenant'
                      ? interfaceCopy('凭据已保存 · 后续操作使用')
                      : interfaceCopy('当前进程配置已生效')
              }
              lifecycleActions={false}
              pending={busy || !data.writable}
              onValidate={(values) => save(values, true)}
              onSave={(values) => save(values, false)}
              onDisable={async () => {}}
              onDelete={async () => {}}
            />
          </>
        )}
      </div>
    </section>
  );
}
