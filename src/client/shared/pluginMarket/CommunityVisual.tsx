import { Plug } from 'lucide-react';
import {
  ProductDetail,
  type ProductCardProps,
  type ProductDetailProps,
  type ProductListProps
} from '@linkeedeck/plugin-ui';
import { CatalogItem } from '../ui/CatalogItem';
import './plugin-ui.css';

const statusLabels: Record<string, string> = {
  active: '已启用',
  activating: '启用中',
  available: '可用',
  bound: '已连接',
  degraded: '状态异常',
  disabled: '已停用',
  failed: '失败',
  healthy: '健康',
  installed: '已安装',
  installing: '安装中',
  pending: '等待中',
  released: '已释放',
  releasing: '释放中',
  unavailable: '不可用',
  unhealthy: '不健康',
  unknown: '待确认'
};

export function CommunityProductDetail({ document, ...props }: ProductDetailProps) {
  return (
    <ProductDetail
      {...props}
      document={{
        ...document,
        context: {
          ...document.context,
          installation: document.context.installation
            ? (statusLabels[document.context.installation] ?? document.context.installation)
            : undefined,
          health: document.context.health
            ? (statusLabels[document.context.health] ?? document.context.health)
            : undefined
        }
      }}
    />
  );
}

const sourceLabels = { bundled: '随平台', enterprise: '企业', community: '社区' } as const;

export function CommunityProductCard({
  document,
  href,
  onOpen,
  variant,
  ariaLabel
}: ProductCardProps) {
  const product = document.product;
  const open = onOpen ?? (href ? () => window.location.assign(href) : () => undefined);
  return (
    <CatalogItem
      className={`lk-card-button${variant === 'compact' ? ' is-compact' : ''}`}
      interactionRole="button"
      ariaLabel={ariaLabel ?? `${product.name} ${sourceLabels[product.distributionSource]}`}
      item={{
        title: product.name,
        description: product.summary,
        icon: product.icon ? <img src={product.icon} alt="" /> : <Plug size={21} />,
        source: sourceLabels[product.distributionSource],
        tags: product.sceneTags,
        status:
          product.distributionSource === 'bundled'
            ? document.context.health === 'available'
              ? '已装载'
              : '未装载'
            : undefined,
        meta: [
          product.publisher,
          document.release && !document.release.catalogOnly ? `v${document.release.version}` : ''
        ]
          .filter(Boolean)
          .join(' · ')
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
  emptyTitle = '暂无可用插件',
  emptyDetail = '企业目录还没有上架产品。',
  onRetry,
  onOpen,
  hrefFor,
  viewport = 'desktop',
  layout = 'list'
}: ProductListProps & { layout?: 'list' | 'grid' }) {
  if (loading)
    return (
      <div
        className="lk-list"
        data-viewport={viewport}
        aria-busy="true"
        aria-label="正在加载插件目录"
      />
    );
  if (error)
    return (
      <div className="lk-status" role="alert">
        <h3>目录加载失败</h3>
        <p>{error}</p>
        {onRetry && (
          <button type="button" onClick={onRetry}>
            重新加载
          </button>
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
  return (
    <div className="lk-list" data-viewport={viewport} data-layout={layout}>
      {visible.map((document) => (
        <CommunityProductCard
          key={`${document.product.sourceNamespace}:${document.product.packageKey}`}
          document={document}
          href={hrefFor?.(document)}
          onOpen={onOpen ? () => onOpen(document) : undefined}
        />
      ))}
    </div>
  );
}
