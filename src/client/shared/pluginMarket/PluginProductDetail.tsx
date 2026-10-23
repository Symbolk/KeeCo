import { useAssetDisplay } from '../assetLocalization';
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
  install: '安装',
  'preview-install': '预检安装',
  'install-and-import': '引入并安装',
  enable: '启用',
  manage: '管理',
  import: '引入目录',
  configure: '配置',
  activate: '启用',
  deactivate: '停用',
  update: '更新',
  upgrade: '升级',
  uninstall: '卸载',
  select: '选择',
  view: '查看'
};
const sourceLabels = { bundled: '随平台', enterprise: '企业', community: '社区' };
const deliveryLabels = {
  'builtin-static': '平台内置',
  remote: '远程服务',
  'container-managed': '受管容器',
  'deploy-authorized-local': '授权本地部署'
};
const blockerLabels: Record<string, string> = {
  already_installed: '已安装，可在下方管理。',
  explicit_upgrade_required: '已安装其他版本，可在下方切换版本。',
  permission_denied: '没有安装此插件的权限。',
  standard_package_binding_unavailable: '此目录项尚未提供可执行的安装内容。'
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
  const displayAsset = useAssetDisplay();
  const { release, context } = document;
  const product = displayAsset(document.product);
  const actions = document.actions.filter((action) => action.code !== 'view' && onAction);
  return (
    <MarketDetailLayout
      name={product.name}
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
        { label: '发布者', value: product.publisher },
        {
          label: '来源',
          value: (
            <>
              {sourceLabels[product.distributionSource]}{' '}
              <EnterpriseResourceMark enterprise={product.distributionSource === 'enterprise'} />
            </>
          )
        },
        { label: '交付', value: deliveryLabels[product.delivery] },
        {
          label: '版本',
          value: release
            ? `v${release.version}`
            : product.distributionSource === 'bundled'
              ? '随平台更新'
              : '未提供'
        },
        ...(release
          ? [
              { label: '协议', value: release.protocol },
              { label: '发布', value: formatFullDateTime(release.publishedAt) }
            ]
          : []),
        ...(context.installation
          ? [{ label: '安装', value: stateLabels[context.installation] ?? context.installation }]
          : []),
        ...(context.health
          ? [
              {
                label: '状态',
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
              label: '介绍',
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
                      <h2>使用方式</h2>
                      <p>
                        {product.distributionSource === 'bundled'
                          ? '此插件由平台统一提供，无需单独安装。在对应功能中使用，运行状态可在“信息”中查看。'
                          : product.delivery === 'remote'
                            ? '安装后配置远程服务地址，并在需要的智能体中启用。'
                            : '安装后在智能体配置中选择此插件。'}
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
                    label: '配置说明',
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
              label: '能力与权限',
              children: (
                <ResourceDocument className="market-skill-overview" markdown="">
                  <h2>提供的能力</h2>
                  {product.distributionSource === 'bundled' ? (
                    <p>{product.summary}</p>
                  ) : product.contracts.length ? (
                    <ul>
                      {product.contracts.map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  ) : (
                    <p>当前目录未提供能力清单。</p>
                  )}
                  <h2>权限要求</h2>
                  {release?.permissionSummary.length ? (
                    <ul>
                      {release.permissionSummary.map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  ) : (
                    <p>
                      {product.distributionSource === 'bundled'
                        ? '访问范围由当前账号及所用功能的权限控制。'
                        : '当前目录未提供权限清单，安装时以实际确认内容为准。'}
                    </p>
                  )}
                  {release?.compatibility.platforms?.length ? (
                    <>
                      <h2>运行环境</h2>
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
