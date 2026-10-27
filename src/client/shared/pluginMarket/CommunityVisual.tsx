import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { usePluginProductDisplay } from './productPresentation';
import { CatalogLayout } from '@keeco/components/advanced/CatalogItem';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import type { PluginDisplayDocument } from './display';
import { pluginServiceProvider, isLingjiPlugin } from './pluginCapabilities';
import { PluginIdentityIcon } from './PluginIdentityIcon';
import type {
  ProductCardProps,
  ProductDetailProps,
  ProductListProps
} from './localizedProductProps';
import { CatalogItem } from '@keeco/components/advanced/CatalogItem';
import './plugin-ui.css';
import { sessionAvailabilityLabel } from './sessionAvailability';
import { PluginProductDetail } from './PluginProductDetail';

import { pluginStatusLabels as statusLabels } from './statusLabels';

export function CommunityProductDetail({ viewport = 'desktop', ...props }: ProductDetailProps) {
  useInterfaceLanguage();
  return (
    <div className="plugin-product-detail" data-viewport={viewport}>
      <PluginProductDetail {...props} />
    </div>
  );
}

const sourceLabels = {
  get bundled() {
    return interfaceCopy('官方');
  },
  get enterprise() {
    return interfaceCopy('企业');
  },
  get community() {
    return interfaceCopy('社区');
  }
} as const;

export function CommunityProductCard({
  document,
  href,
  onOpen,
  variant,
  ariaLabel
}: ProductCardProps) {
  useInterfaceLanguage();
  const product = usePluginProductDisplay(document.product);
  const open = onOpen ?? (href ? () => window.location.assign(href) : () => undefined);
  return (
    <CatalogItem
      className={variant === 'compact' ? 'is-compact' : undefined}
      interactionRole="button"
      ariaLabel={ariaLabel ?? `${product.name} ${sourceLabels[product.distributionSource]}`}
      item={{
        title: product.name,
        enterpriseProvided: product.distributionSource === 'enterprise',
        description: product.summary,
        icon: <PluginIdentityIcon product={product} />,
        source: '',
        status:
          sessionAvailabilityLabel(document) ??
          (product.distributionSource === 'bundled'
            ? document.context.health === 'available'
              ? interfaceCopy('已安装')
              : interfaceCopy('暂不可用')
            : statusLabels[document.context.installation ?? ''])
      }}
      onOpen={open}
      actions={undefined}
    />
  );
}

export function CommunityProductList({
  documents,
  loading = false,
  error,
  emptyTitle = interfaceCopy('暂无可用插件'),
  emptyDetail = interfaceCopy('企业目录还没有上架产品。'),
  onRetry,
  onOpen,
  hrefFor,
  viewport = 'desktop',
  layout = 'list',
  groupByCapability = false
}: ProductListProps & { layout?: 'list' | 'grid'; groupByCapability?: boolean }) {
  useInterfaceLanguage();
  if (loading)
    return (
      <div
        className="lk-list"
        data-viewport={viewport}
        aria-busy="true"
        aria-label={interfaceCopy('正在加载插件目录')}
      />
    );
  if (error)
    return (
      <div className="lk-status" role="alert">
        <h3>{interfaceCopy('目录加载失败')}</h3>
        <p>{error}</p>
        {onRetry && (
          <ControlButton htmlType="button" onClick={onRetry}>
            {interfaceCopy('重新加载')}
          </ControlButton>
        )}
      </div>
    );
  const visible = documents.filter((document) => document?.product?.packageKey);
  if (!visible.length)
    return (
      <div className="lk-empty">
        <h3>{emptyTitle}</h3>
        <p>{emptyDetail}</p>
      </div>
    );
  const renderRows = (rows: PluginDisplayDocument[]) => (
    <div className="lk-list" data-viewport={viewport} data-layout={layout}>
      {rows.map((document) => (
        <CommunityProductCard
          key={`${document.product.sourceNamespace}:${document.product.packageKey}`}
          document={document}
          href={hrefFor?.(document)}
          onOpen={onOpen ? () => onOpen(document) : undefined}
        />
      ))}
    </div>
  );
  const groups = groupByCapability
    ? [
        { label: interfaceCopy('灵玑专区'), rows: visible.filter(isLingjiPlugin) },
        {
          label: interfaceCopy('应用服务'),
          rows: visible.filter((item) => pluginServiceProvider(item))
        },
        {
          label: interfaceCopy('工具与创作'),
          rows: visible.filter(
            (item) => item.product.sourceNamespace === 'bundled' && !pluginServiceProvider(item)
          )
        },
        {
          label: interfaceCopy('扩展插件'),
          rows: visible.filter(
            (item) => item.product.sourceNamespace !== 'bundled' && !isLingjiPlugin(item)
          )
        }
      ]
    : [];
  return (
    <CatalogLayout layout={layout} surface="plain" density="gallery" iconTone="transparent">
      {groupByCapability ? (
        <div className="plugin-catalog-groups">
          {groups
            .filter((group) => group.rows.length)
            .map((group) => (
              <section key={group.label}>
                <h2>{group.label}</h2>
                {renderRows(group.rows)}
              </section>
            ))}
        </div>
      ) : (
        renderRows(visible)
      )}
    </CatalogLayout>
  );
}
