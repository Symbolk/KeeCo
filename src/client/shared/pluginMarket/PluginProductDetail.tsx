import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { usePluginProductDisplay } from './productPresentation';
import { EnterpriseResourceMark } from '@keeco/components/basic/EnterpriseResourceMark';
import type { ReactNode } from 'react';
import { Button, type TabsProps } from '@keeco/components/basic';
import { Plug } from 'lucide-react';
import type { PluginDocumentationFile } from '@keeco/contracts';
import { PluginDocumentation } from './PluginDocumentation';
import type { ProductDetailProps } from './localizedProductProps';
import { formatFullDateTime } from '@keeco/shared/domain';
import { MarketDetailLayout } from '@keeco/components/advanced/market/MarketDetailLayout';
import { ResourceDocument } from '@keeco/components/advanced/resourceDocument/ResourceDocument';
import { sessionAvailabilityLabel } from './sessionAvailability';
import { pluginStatusLabels as stateLabels } from './statusLabels';

const actionLabels: Record<string, string> = {
  get install() {
    return interfaceCopy('安装');
  },
  get 'preview-install'() {
    return interfaceCopy('预检安装');
  },
  get 'install-and-import'() {
    return interfaceCopy('引入并安装');
  },
  get enable() {
    return interfaceCopy('启用');
  },
  get manage() {
    return interfaceCopy('管理');
  },
  get import() {
    return interfaceCopy('引入目录');
  },
  get configure() {
    return interfaceCopy('配置');
  },
  get activate() {
    return interfaceCopy('启用');
  },
  get deactivate() {
    return interfaceCopy('停用');
  },
  get update() {
    return interfaceCopy('更新');
  },
  get upgrade() {
    return interfaceCopy('升级');
  },
  get uninstall() {
    return interfaceCopy('卸载');
  },
  get select() {
    return interfaceCopy('选择');
  },
  get view() {
    return interfaceCopy('查看');
  }
};
const sourceLabels = {
  get bundled() {
    return interfaceCopy('随平台');
  },
  get enterprise() {
    return interfaceCopy('企业');
  },
  get community() {
    return interfaceCopy('社区');
  }
};
const deliveryLabels = {
  get 'builtin-static'() {
    return interfaceCopy('平台内置');
  },
  get remote() {
    return interfaceCopy('远程服务');
  },
  get 'container-managed'() {
    return interfaceCopy('受管容器');
  },
  get 'deploy-authorized-local'() {
    return interfaceCopy('授权本地部署');
  }
};
const blockerLabels: Record<string, string> = {
  get already_installed() {
    return interfaceCopy('已安装，可在下方管理。');
  },
  get explicit_upgrade_required() {
    return interfaceCopy('已安装其他版本，可在下方切换版本。');
  },
  get permission_denied() {
    return interfaceCopy('没有安装此插件的权限。');
  },
  get standard_package_binding_unavailable() {
    return interfaceCopy('此目录项尚未提供可执行的安装内容。');
  }
};

export function PluginProductDetail({
  document,
  documentationFiles,
  onBack,
  backLabel,
  onAction,
  children,
  installationContent,
  tabs
}: ProductDetailProps & {
  installationContent?: ReactNode;
  tabs?: TabsProps;
  documentationFiles?: PluginDocumentationFile[];
}) {
  useInterfaceLanguage();
  const { release, context } = document;
  const product = usePluginProductDisplay(document.product);
  const actions = document.actions.filter((action) => action.code !== 'view' && onAction);
  return (
    <MarketDetailLayout
      name={product.name}
      identifier={product.packageKey}
      description={product.summary}
      icon={
        product.icon ? (
          <img
            src={product.icon}
            alt=""
            style={{ width: '100%', height: '100%', objectFit: 'contain' }}
          />
        ) : (
          <Plug size={24} />
        )
      }
      tags={product.sceneTags}
      onBack={onBack}
      backLabel={backLabel}
      facts={[
        { label: interfaceCopy('发布者'), value: product.publisher },
        {
          label: interfaceCopy('来源'),
          value: (
            <>
              {sourceLabels[product.distributionSource]}{' '}
              <EnterpriseResourceMark enterprise={product.distributionSource === 'enterprise'} />
            </>
          )
        },
        { label: interfaceCopy('交付'), value: deliveryLabels[product.delivery] },
        {
          label: interfaceCopy('版本'),
          value: release
            ? `v${release.version}`
            : product.distributionSource === 'bundled'
              ? interfaceCopy('随平台更新')
              : interfaceCopy('未提供')
        },
        ...(release
          ? [
              { label: interfaceCopy('协议'), value: release.protocol },
              { label: interfaceCopy('发布'), value: formatFullDateTime(release.publishedAt) }
            ]
          : []),
        ...(context.installation
          ? [
              {
                label: interfaceCopy('安装'),
                value: stateLabels[context.installation] ?? context.installation
              }
            ]
          : []),
        ...(context.health
          ? [
              {
                label: interfaceCopy('状态'),
                value:
                  sessionAvailabilityLabel(document) ??
                  stateLabels[context.health] ??
                  context.health
              }
            ]
          : [])
      ]}
      actions={
        actions.length
          ? actions.map((action) => (
              <div key={action.code}>
                <Button
                  autoInsertSpace={false}
                  type={action.code === 'install' || action.code === 'import' ? 'primary' : 'text'}
                  disabled={!action.executable}
                  onClick={() => onAction?.(action.code)}
                >
                  {actionLabels[action.code] ?? action.code}
                </Button>
                {action.blockers.length > 0 && (
                  <p>{action.blockers.map((code) => blockerLabels[code] ?? code).join('；')}</p>
                )}
              </div>
            ))
          : undefined
      }
      tabs={
        tabs ?? {
          items: [
            {
              key: 'overview',
              label: interfaceCopy('介绍'),
              children: (
                <div className="market-skill-overview">
                  {documentationFiles?.length ||
                  (product.documentation?.trim() &&
                    product.documentation.trim() !== product.summary?.trim()) ? (
                    <PluginDocumentation
                      key={`${product.sourceNamespace}:${product.packageKey}:${release?.releaseDigest ?? 'current'}`}
                      files={documentationFiles ?? []}
                      markdown={product.documentation}
                      documentTitle={product.name}
                    />
                  ) : (
                    <ResourceDocument markdown="">
                      <h2>{interfaceCopy('使用方式')}</h2>
                      <p>
                        {product.distributionSource === 'bundled'
                          ? interfaceCopy(
                              '此插件由平台统一提供，无需单独安装。在对应功能中使用，运行状态可在“信息”中查看。'
                            )
                          : product.delivery === 'remote'
                            ? interfaceCopy('安装后配置远程服务地址，并在需要的智能体中启用。')
                            : interfaceCopy('安装后在智能体配置中选择此插件。')}
                      </p>
                    </ResourceDocument>
                  )}
                </div>
              )
            },
            ...(documentationFiles?.some((file) => file.path === 'configuration.md')
              ? [
                  {
                    key: 'configuration',
                    label: interfaceCopy('配置说明'),
                    children: (
                      <PluginDocumentation
                        files={documentationFiles}
                        initialPath="configuration.md"
                        documentTitle={product.name}
                      />
                    )
                  }
                ]
              : []),
            {
              key: 'capabilities',
              label: interfaceCopy('能力与权限'),
              children: (
                <ResourceDocument className="market-skill-overview" markdown="">
                  <h2>{interfaceCopy('提供的能力')}</h2>
                  {product.distributionSource === 'bundled' ? (
                    <p>{product.summary}</p>
                  ) : product.contracts.length ? (
                    <ul>
                      {product.contracts.map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  ) : (
                    <p>{interfaceCopy('当前目录未提供能力清单。')}</p>
                  )}
                  <h2>{interfaceCopy('权限要求')}</h2>
                  {release?.permissionSummary.length ? (
                    <ul>
                      {release.permissionSummary.map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  ) : (
                    <p>
                      {product.distributionSource === 'bundled'
                        ? interfaceCopy('访问范围由当前账号及所用功能的权限控制。')
                        : interfaceCopy('当前目录未提供权限清单，安装时以实际确认内容为准。')}
                    </p>
                  )}
                  {release?.compatibility.platforms?.length ? (
                    <>
                      <h2>{interfaceCopy('运行环境')}</h2>
                      <p>{release.compatibility.platforms.join('、')}</p>
                    </>
                  ) : null}
                </ResourceDocument>
              )
            }
          ]
        }
      }
    >
      {installationContent}
      {children}
    </MarketDetailLayout>
  );
}
