import { CordisInstallationControls, CordisPackageImport } from './CordisInstallationControls';
import { PluginOnlineConfiguration } from '@keeco/shared/pluginMarket/PluginOnlineConfiguration';
import {
  Alert,
  App as AntApp,
  Button,
  Drawer,
  Empty,
  Form,
  Select,
  Popconfirm,
  Space,
  Spin,
  Tag,
  Typography
} from '@keeco/components/basic';
import { PlugZap, Power, PowerOff, RefreshCw, Settings, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  createClientIdempotencyKey,
  pluginMarketApi,
  type InstalledPluginPackage,
  type PluginConfigurationTarget
} from '@keeco/shared/api';
import {
  useActivatePluginPackage,
  useDeletePluginConfiguration,
  useDisablePluginConfiguration,
  useInstalledPluginPackages,
  useInstallPluginPackage,
  usePluginConfiguration,
  useRevokePluginActivation,
  useSavePluginConfiguration,
  useValidatePluginConfiguration
} from '@keeco/shared/hooks';
import {
  CommunityProductCard,
  PluginProductDetail,
  installedPackageToDisplay,
  remoteDeploymentToDisplay,
  PluginConfigurationForm,
  PluginStatus
} from '@keeco/shared/pluginMarket';
import { useResponsiveDrawerWidth } from '@keeco/components/basic';

const { Paragraph, Text, Title } = Typography;

interface InstallFormValues {
  releaseHandle: string;
}

export interface PluginLifecycleSurfaceProps {
  tenantId: string;
}

export function PluginLifecycleSurface({ tenantId }: PluginLifecycleSurfaceProps) {
  const { message } = AntApp.useApp();
  const [form] = Form.useForm<InstallFormValues>();
  const [installOpen, setInstallOpen] = useState(false);
  const [selectedInstallation, setSelectedInstallation] = useState('');
  const [selectedRemote, setSelectedRemote] = useState('');
  const detailWidth = useResponsiveDrawerWidth('72vw');
  const packages = useInstalledPluginPackages(tenantId);
  const installable = useQuery({
    queryKey: ['installable-plugins', tenantId],
    queryFn: ({ signal }) => pluginMarketApi.listInstallablePlugins(signal),
    enabled: Boolean(tenantId)
  });
  const remotes = useQuery({
    queryKey: ['remote-plugin-deployments', tenantId],
    queryFn: ({ signal }) => pluginMarketApi.listRemoteDeployments(signal),
    enabled: Boolean(tenantId)
  });
  const install = useInstallPluginPackage(tenantId, {
    onSuccess: (operation) => {
      if (operation.state === 'succeeded') {
        form.resetFields();
        message.success('插件已安装，可继续启用。');
        return;
      }
      message.info('正在安装插件。');
    },
    onError: (error) => message.error(error.message)
  });
  const activate = useActivatePluginPackage(tenantId, {
    onSuccess: (operation) => {
      if (operation.state === 'succeeded') {
        message.success('插件已启用。');
        return;
      }
      message.info('正在启用插件。');
    },
    onError: (error) => message.error(error.message)
  });
  const revoke = useRevokePluginActivation(tenantId, {
    onSuccess: () => message.success('插件已停用。'),
    onError: (error) => message.error(error.message)
  });
  const [retiring, setRetiring] = useState('');

  const onRetire = (plugin: InstalledPluginPackage) => {
    if (!plugin.evidence.installationControlDigest) {
      message.error('安装控制摘要缺失，请刷新后重试。');
      return;
    }
    setRetiring(plugin.installationHandle);
    void pluginMarketApi
      .retireInstallation(
        plugin.installationHandle,
        plugin.evidence.installationControlDigest,
        createClientIdempotencyKey('plugin-retire')
      )
      .then(
        () => {
          message.success('插件安装已退役。');
          void packages.refetch();
        },
        (error: unknown) =>
          message.error(error instanceof Error ? error.message : '退役失败，请检查清理状态')
      )
      .finally(() => setRetiring(''));
  };

  const onInstall = async () => {
    const values = await form.validateFields();
    install.mutate({
      request: {
        releaseHandle: values.releaseHandle.trim(),
        scope: { kind: 'tenant' }
      },
      idempotencyKey: createClientIdempotencyKey('plugin-install')
    });
  };

  return (
    <section className="plugin-lifecycle-surface" aria-labelledby="installed-plugins-title">
      <div className="plugin-lifecycle-heading">
        <div>
          <Title id="installed-plugins-title" level={3}>
            已安装插件
          </Title>
          <Paragraph type="secondary">查看已安装插件，进入详情配置和管理。</Paragraph>
        </div>
        <Space>
          <Button type="primary" onClick={() => setInstallOpen(true)}>
            添加插件
          </Button>
          <Button
            type="text"
            icon={<RefreshCw size={15} />}
            loading={packages.isFetching}
            onClick={() => {
              void packages.refetch();
              void remotes.refetch();
            }}
          >
            刷新
          </Button>
        </Space>
      </div>

      <Drawer
        open={installOpen}
        onClose={() => setInstallOpen(false)}
        title="添加插件"
        width={detailWidth}
      >
        <section className="plugin-install-card" aria-label="添加插件">
          {!tenantId ? (
            <Alert type="warning" showIcon title="请先选择租户，再管理插件生命周期。" />
          ) : null}
          {installable.error ? (
            <Alert
              type="error"
              title="插件目录暂时无法读取"
              action={<Button onClick={() => void installable.refetch()}>重试</Button>}
            />
          ) : null}
          <CordisPackageImport
            onImported={() => {
              void installable.refetch();
              void packages.refetch();
            }}
          />
          <Form form={form} layout="inline" onFinish={() => void onInstall()}>
            <Form.Item
              name="releaseHandle"
              label="添加插件"
              rules={[{ required: true, message: '请选择插件' }]}
            >
              <Select
                showSearch
                optionFilterProp="label"
                placeholder="选择插件"
                aria-label="选择插件"
                loading={installable.isLoading}
                options={installable.data?.data.map((item) => ({
                  value: item.releaseHandle,
                  label: item.name
                }))}
                style={{ minWidth: 260 }}
              />
            </Form.Item>
            <Form.Item>
              <Button
                type="primary"
                htmlType="submit"
                icon={<PlugZap size={15} />}
                loading={install.isPending}
                disabled={!tenantId}
              >
                安装到当前租户
              </Button>
            </Form.Item>
          </Form>
          <Text type="secondary">目录由平台维护，安装时使用当前登记的插件内容。</Text>
        </section>
      </Drawer>

      {packages.error ? (
        <Alert
          type="error"
          showIcon
          title="无法读取已安装插件"
          description={packages.error.message}
          action={<Button onClick={() => void packages.refetch()}>重试</Button>}
        />
      ) : null}

      {packages.isLoading ? (
        <div className="plugin-lifecycle-loading">
          <Spin />
        </div>
      ) : null}

      {(remotes.data?.items ?? []).length > 0 ? (
        <div className="plugin-package-list" aria-label="远程绑定">
          {remotes.data?.items.map((item) => (
            <div className="plugin-package-list__item lk-plugin" key={item.operationHandle}>
              <CommunityProductCard
                document={remoteDeploymentToDisplay(item)}
                onOpen={() => setSelectedRemote(item.operationHandle)}
              />
              <Drawer
                open={selectedRemote === item.operationHandle}
                onClose={() => setSelectedRemote('')}
                width={detailWidth}
                title="插件详情"
                destroyOnHidden
              >
                <PluginProductDetail document={remoteDeploymentToDisplay(item)}>
                  <Space>
                    <Button
                      size="small"
                      onClick={() => {
                        void pluginMarketApi.observeRemote(item.operationHandle).then(
                          () => {
                            message.success('已重新探测远程健康。');
                            void remotes.refetch();
                          },
                          (error: unknown) =>
                            message.error(error instanceof Error ? error.message : '探测失败')
                        );
                      }}
                    >
                      探测健康
                    </Button>
                    <Popconfirm
                      title="只撤销本地绑定，不会关闭对方服务"
                      onConfirm={() => {
                        void pluginMarketApi.uninstallRemote(item.operationHandle).then(
                          () => {
                            message.success('本地远程绑定已撤销。');
                            void remotes.refetch();
                          },
                          (error: unknown) =>
                            message.error(error instanceof Error ? error.message : '卸载失败')
                        );
                      }}
                    >
                      <Button size="small" danger>
                        卸载本地绑定
                      </Button>
                    </Popconfirm>
                  </Space>
                </PluginProductDetail>
              </Drawer>
            </div>
          ))}
        </div>
      ) : null}

      {!packages.isLoading && !packages.error ? (
        <div className="plugin-package-list">
          {(packages.data ?? []).length === 0 ? (
            <Empty description="当前租户还没有安装插件" />
          ) : (
            packages.data?.map((plugin) => (
              <div className="plugin-package-list__item lk-plugin" key={plugin.installationHandle}>
                <CommunityProductCard
                  document={installedPackageToDisplay(plugin)}
                  onOpen={() => setSelectedInstallation(plugin.installationHandle)}
                />
                <Drawer
                  open={selectedInstallation === plugin.installationHandle}
                  onClose={() => setSelectedInstallation('')}
                  width={detailWidth}
                  title="插件详情"
                  destroyOnHidden
                >
                  <PluginProductDetail
                    document={installedPackageToDisplay(plugin)}
                    documentationFiles={plugin.documentationFiles}
                  >
                    <InstalledPluginCard
                      tenantId={tenantId}
                      plugin={plugin}
                      activating={
                        activate.isPending &&
                        activate.variables?.request.installationHandle === plugin.installationHandle
                      }
                      revoking={
                        revoke.isPending &&
                        revoke.variables?.leaseHandle === plugin.activation.leaseHandle
                      }
                      onActivate={() =>
                        activate.mutate({
                          request: {
                            installationHandle: plugin.installationHandle
                          },
                          idempotencyKey: createClientIdempotencyKey('plugin-activate')
                        })
                      }
                      onRevoke={() => {
                        if (!plugin.activation.leaseHandle || !plugin.activation.recordDigest)
                          return;
                        revoke.mutate({
                          leaseHandle: plugin.activation.leaseHandle,
                          expectedRecordDigest: plugin.activation.recordDigest,
                          reason: 'operator_requested'
                        });
                      }}
                      retiring={retiring === plugin.installationHandle}
                      onRetire={() => onRetire(plugin)}
                    />
                  </PluginProductDetail>
                </Drawer>
              </div>
            ))
          )}
        </div>
      ) : null}
    </section>
  );
}

interface InstalledPluginCardProps {
  tenantId: string;
  plugin: InstalledPluginPackage;
  activating: boolean;
  revoking: boolean;
  onActivate: () => void;
  onRevoke: () => void;
  retiring: boolean;
  onRetire: () => void;
}

function InstalledPluginCard({
  tenantId,
  plugin,
  activating,
  revoking,
  onActivate,
  onRevoke,
  retiring,
  onRetire
}: InstalledPluginCardProps) {
  const [configuringPluginKey, setConfiguringPluginKey] = useState('');
  const configurationDrawerWidth = useResponsiveDrawerWidth('56vw');
  const active = plugin.activation.status === 'active';
  const unavailable = plugin.activation.status === 'unavailable';
  const hasActiveLease = active || unavailable || plugin.activation.recordedState === 'active';
  const pluginSummary = pluginContractLabels(plugin);
  const configurablePlugins =
    plugin.managedBy === 'composition' ? [] : configurablePluginKeys(plugin);

  if (plugin.managedBy === 'cordis-native' && plugin.native)
    return (
      <section className="plugin-package-card">
        <CordisInstallationControls plugin={plugin} tenantId={tenantId} />
      </section>
    );
  return (
    <section className="plugin-package-card">
      <div className="plugin-package-card__header">
        <Space>
          <Text strong>安装管理</Text>
          <PluginStatus tone={active ? 'success' : unavailable ? 'warning' : 'neutral'}>
            {activationLabel(plugin.activation.status)}
          </PluginStatus>
        </Space>
        {plugin.managedBy === 'composition' ? (
          <Text type="secondary">由运行组合管理</Text>
        ) : hasActiveLease ? (
          <Popconfirm
            title="撤销插件激活？"
            description="撤销后，新运行计划将不再装配这个插件。"
            okText="确认撤销"
            cancelText="取消"
            onConfirm={onRevoke}
          >
            <Button danger icon={<PowerOff size={15} />} loading={revoking}>
              撤销激活
            </Button>
          </Popconfirm>
        ) : (
          <Button
            type="primary"
            icon={<Power size={15} />}
            loading={activating}
            onClick={onActivate}
          >
            启用
          </Button>
        )}
        {!hasActiveLease && plugin.managedBy !== 'composition' ? (
          <Popconfirm
            title="退役插件安装？"
            description="完成后将从已安装列表移除，并保留历史记录。仍有资源或实例待清理时会拒绝退役。"
            okText="确认退役"
            cancelText="取消"
            onConfirm={onRetire}
          >
            <Button
              danger
              icon={<Trash2 size={15} />}
              loading={retiring}
              disabled={!plugin.evidence.installationControlDigest}
            >
              退役安装
            </Button>
          </Popconfirm>
        ) : null}
      </div>
      {unavailable ? (
        <Alert
          type="warning"
          showIcon
          title="插件依赖不可用，新的调用已停止"
          description={
            plugin.activation.unavailableDependency
              ? `请先恢复依赖 ${plugin.activation.unavailableDependency}，或撤销当前激活。`
              : '请检查依赖状态，或撤销当前激活。'
          }
        />
      ) : null}
      <Space size={[6, 6]} wrap>
        <Tag>{plugin.scope.kind === 'tenant' ? '租户范围' : plugin.scope.kind}</Tag>
        <Tag>{plugin.evidence.releaseHandle}</Tag>
        {pluginSummary.map((label) => (
          <Tag key={label}>{label}</Tag>
        ))}
      </Space>
      {plugin.onlineConfigurationKey && (
        <PluginOnlineConfiguration
          configurationKey={plugin.onlineConfigurationKey}
          tenantId={tenantId}
        />
      )}
      {configurablePlugins.length ? (
        <Space size={[6, 6]} wrap>
          {configurablePlugins.map((pluginKey) => (
            <Button
              key={pluginKey}
              size="small"
              icon={<Settings size={14} />}
              onClick={() => setConfiguringPluginKey(pluginKey)}
            >
              {configurablePlugins.length === 1 ? '租户配置' : `${pluginKey} · 租户配置`}
            </Button>
          ))}
        </Space>
      ) : null}
      <Drawer
        open={Boolean(configuringPluginKey)}
        title={`${plugin.displayName} · 租户配置`}
        width={configurationDrawerWidth}
        destroyOnHidden
        onClose={() => setConfiguringPluginKey('')}
      >
        {configuringPluginKey ? (
          <TenantPluginConfiguration
            tenantId={tenantId}
            installationHandle={plugin.installationHandle}
            pluginKey={configuringPluginKey}
          />
        ) : null}
      </Drawer>
    </section>
  );
}

function TenantPluginConfiguration({
  tenantId,
  installationHandle,
  pluginKey
}: {
  tenantId: string;
  installationHandle: string;
  pluginKey: string;
}) {
  const target: PluginConfigurationTarget = {
    scope: 'tenant',
    tenantId,
    installationHandle,
    pluginKey
  };
  const configuration = usePluginConfiguration(target);
  const validate = useValidatePluginConfiguration(target);
  const save = useSavePluginConfiguration(target, {
    onError: (error) => {
      if (error.status === 409) void configuration.refetch();
    }
  });
  const disable = useDisablePluginConfiguration(target, {
    onError: (error) => {
      if (error.status === 409) void configuration.refetch();
    }
  });
  const remove = useDeletePluginConfiguration(target, {
    onError: (error) => {
      if (error.status === 409) void configuration.refetch();
    }
  });
  const pending = validate.isPending || save.isPending || disable.isPending || remove.isPending;

  if (configuration.isLoading) return <Spin />;
  if (configuration.error) {
    return (
      <Alert
        type="error"
        showIcon
        title="无法读取租户插件配置"
        description={configuration.error.message}
      />
    );
  }
  if (!configuration.data) return null;
  return (
    <PluginConfigurationForm
      configuration={configuration.data}
      scope="tenant"
      pending={pending}
      onValidate={(values) =>
        validate.mutateAsync({
          values,
          idempotencyKey: createClientIdempotencyKey('tenant-plugin-config-validate')
        })
      }
      onSave={(values) =>
        save.mutateAsync({
          values,
          expectedControlVersion: configuration.data?.configuration.controlVersion ?? 0,
          idempotencyKey: createClientIdempotencyKey('tenant-plugin-config-save')
        })
      }
      onDisable={() =>
        disable.mutateAsync({
          expectedControlVersion: configuration.data?.configuration.controlVersion ?? 0,
          idempotencyKey: createClientIdempotencyKey('tenant-plugin-config-disable')
        })
      }
      onDelete={() =>
        remove.mutateAsync({
          expectedControlVersion: configuration.data?.configuration.controlVersion ?? 0,
          idempotencyKey: createClientIdempotencyKey('tenant-plugin-config-delete')
        })
      }
    />
  );
}

function configurablePluginKeys(plugin: InstalledPluginPackage) {
  const declarations = plugin.manifest.plugins;
  if (!Array.isArray(declarations)) return [];
  return declarations.flatMap((value): string[] => {
    if (!value || typeof value !== 'object') return [];
    const declaration = value as Record<string, unknown>;
    const configuration = declaration.configuration;
    if (!configuration || typeof configuration !== 'object') return [];
    if (typeof (configuration as Record<string, unknown>).schema !== 'string') return [];
    return typeof declaration.key === 'string' ? [declaration.key] : [];
  });
}

function pluginContractLabels(plugin: InstalledPluginPackage): string[] {
  if (!plugin.activation.plugins.length) return [`插件 × ${plugin.pluginCount}`];
  return plugin.activation.plugins.map((item) => `${item.contract} · ${item.implementation}`);
}

function activationLabel(status: InstalledPluginPackage['activation']['status']) {
  return { inactive: '未启用', active: '已启用', unavailable: '依赖不可用', revoked: '已停用' }[
    status
  ];
}
