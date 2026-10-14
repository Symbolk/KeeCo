import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { Alert, Button, Drawer, Skeleton } from '@keeco/components/basic';
import { ArrowLeft, Check, LockKeyhole, Plug } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import {
  createClientIdempotencyKey,
  type ExecutionPluginCatalogItemView,
  type PluginConfigurationTarget
} from '@keeco/shared/api';
import {
  useDeletePluginConfiguration,
  useDisablePluginConfiguration,
  usePluginConfiguration,
  useSavePluginConfiguration,
  useValidatePluginConfiguration
} from '@keeco/shared/hooks';
import {
  PluginConfigurationForm,
  PluginProductDetail,
  executionItemToDisplay
} from '@keeco/shared/pluginMarket';
import {
  pluginAvailabilityLabel,
  pluginSupportsConfiguration
} from './pluginConfigurationPresentation';
import './CollaborationPluginModal.css';

export function PluginDetailDrawer({
  plugin,
  onClose
}: {
  plugin?: ExecutionPluginCatalogItemView | null;
  onClose: () => void;
}) {
  return (
    <Drawer
      className="plugin-detail-drawer"
      open={Boolean(plugin)}
      onClose={onClose}
      overlaySize="standard"
      destroyOnHidden
      title="插件详情"
    >
      {plugin ? <PluginDetailPanel plugin={plugin} onClose={onClose} /> : null}
    </Drawer>
  );
}

export function PluginDetailPanel({
  plugin,
  onClose,
  executionRecord = false
}: {
  plugin: ExecutionPluginCatalogItemView;
  onClose: () => void;
  executionRecord?: boolean;
}) {
  const back = useRef<HTMLButtonElement>(null);
  const configurable = pluginSupportsConfiguration(plugin);
  useEffect(() => {
    back.current?.focus();
  }, [plugin.id]);

  return (
    <section className="plugin-detail-panel" aria-label={`${plugin.name} · 插件详情`}>
      <div className="plugin-detail-panel__navigation">
        <ControlButton
          ref={back}
          htmlType="button"
          onClick={onClose}
          className="plugin-detail-back"
        >
          <ArrowLeft size={16} aria-hidden />
          返回插件目录
        </ControlButton>
        <span>插件详情</span>
      </div>
      <PluginProductDetail
        document={executionItemToDisplay(plugin)}
        documentationFiles={plugin.documentationFiles}
      >
        <div className="plugin-detail-settings">
          {plugin.workbench?.kind === 'office' &&
            plugin.workbench.href === '/office' &&
            plugin.availability === 'ready' && (
              <Link to="/office" onClick={onClose}>
                打开 Office 工作台
              </Link>
            )}
          {!executionRecord && pluginAvailabilityLabel(plugin) ? (
            <Alert
              type="warning"
              showIcon
              title={pluginAvailabilityLabel(plugin)}
              description="该插件暂不可用，不影响其他任务。启用状态请联系管理员处理。"
            />
          ) : null}
          {executionRecord ? (
            <div className="plugin-detail-ready">
              <h3>本轮装载的能力</h3>
              <p>这里保留任务执行时的能力记录。下一次任务可在“下一轮搭配”中调整。</p>
              <Button onClick={onClose}>返回本轮记录</Button>
            </div>
          ) : configurable ? (
            (plugin.installationHandle || plugin.packageKey) && plugin.pluginKey ? (
              <SelfPluginConfigurationSection
                key={`${plugin.installationHandle || plugin.packageKey}:${plugin.pluginKey}`}
                plugin={plugin}
              />
            ) : (
              <>
                <ConfigurationHeading />
                <Alert
                  type="warning"
                  showIcon
                  title="插件配置服务尚未就绪"
                  description="配置服务暂时无法连接，请稍后重试。"
                />
              </>
            )
          ) : (
            <div className="plugin-detail-ready">
              <span>
                <Check size={24} aria-hidden />
              </span>
              <h3>无需额外配置</h3>
              <p>
                {plugin.selectable
                  ? '返回目录，将此插件添加到当前会话即可使用。'
                  : '插件目前不可添加，请等待服务就绪。'}
              </p>
              <Button onClick={onClose} icon={<Plug size={15} aria-hidden />}>
                返回目录
              </Button>
            </div>
          )}
        </div>
      </PluginProductDetail>
    </section>
  );
}

function ConfigurationHeading() {
  return (
    <header className="plugin-configuration-heading">
      <div>
        <h3>我的配置</h3>
        <span>
          <LockKeyhole size={12} aria-hidden />
          仅自己可见
        </span>
      </div>
      <p>设置连接信息，以便任务调用这项能力。</p>
    </header>
  );
}

function SelfPluginConfigurationSection({ plugin }: { plugin: ExecutionPluginCatalogItemView }) {
  const target: PluginConfigurationTarget = {
    scope: plugin.configurationScope === 'tenant' ? 'tenant' : 'self',
    ...(plugin.installationHandle ? { installationHandle: plugin.installationHandle } : {}),
    packageKey: plugin.packageKey,
    pluginKey: plugin.pluginKey ?? ''
  };
  const configuration = usePluginConfiguration(target);
  const validate = useValidatePluginConfiguration(target);
  const onError = (error: { status?: number }) => {
    if (error.status === 409) void configuration.refetch();
  };
  const save = useSavePluginConfiguration(target, { onError });
  const disable = useDisablePluginConfiguration(target, { onError });
  const remove = useDeletePluginConfiguration(target, { onError });
  const pending = validate.isPending || save.isPending || disable.isPending || remove.isPending;

  return (
    <>
      {plugin.configurationScope === 'tenant' ? (
        <Alert
          type="info"
          showIcon
          title="租户共享插件配置"
          description="仅管理员可以修改，变更会影响本租户后续执行。"
        />
      ) : (
        <ConfigurationHeading />
      )}
      {configuration.isLoading ? (
        <div role="status" aria-label="正在加载配置">
          <Skeleton active paragraph={{ rows: 4 }} />
        </div>
      ) : null}
      {configuration.error ? (
        <Alert
          type="warning"
          showIcon
          title="暂时无法读取插件配置"
          description={configuration.error.message}
          action={
            <Button size="small" onClick={() => void configuration.refetch()}>
              重试
            </Button>
          }
        />
      ) : null}
      {configuration.data ? (
        <PluginConfigurationForm
          configuration={configuration.data}
          scope={plugin.configurationScope === 'tenant' ? 'tenant' : 'self'}
          pending={pending}
          onValidate={(values) =>
            validate.mutateAsync({
              values,
              idempotencyKey: createClientIdempotencyKey('self-plugin-config-validate')
            })
          }
          onSave={(values) =>
            save.mutateAsync({
              values,
              expectedControlVersion: configuration.data?.configuration.controlVersion ?? 0,
              idempotencyKey: createClientIdempotencyKey('self-plugin-config-save')
            })
          }
          onDisable={() =>
            disable.mutateAsync({
              expectedControlVersion: configuration.data?.configuration.controlVersion ?? 0,
              idempotencyKey: createClientIdempotencyKey('self-plugin-config-disable')
            })
          }
          onDelete={() =>
            remove.mutateAsync({
              expectedControlVersion: configuration.data?.configuration.controlVersion ?? 0,
              idempotencyKey: createClientIdempotencyKey('self-plugin-config-delete')
            })
          }
        />
      ) : null}
    </>
  );
}
