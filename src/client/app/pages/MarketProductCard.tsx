import { Button } from 'antd';
import { BookOpen, Plug, type LucideIcon } from 'lucide-react';
import { formatFullDateTime } from '@tlaic/shared/domain';
import type { TenantSkillView } from '@tlaic/shared/api';
import { CatalogItem } from '@tlaic/shared/ui';

const KIND_ICON: Record<'skill' | 'plugin', LucideIcon> = {
  skill: BookOpen,
  plugin: Plug
};

export function marketProductStatus(
  product: Pick<
    TenantSkillView,
    'status' | 'latestRevisionId' | 'latestRevisionStatus' | 'latestRevisionRevoked'
  >
) {
  if (product.latestRevisionRevoked) return { label: '已撤销', tone: 'revoked' as const };
  if (product.status === 'archived') return { label: '已归档', tone: 'archived' as const };
  if (!product.latestRevisionId) return { label: '未创建', tone: 'pending' as const };
  if (product.latestRevisionStatus === 'needs_resolution') {
    return { label: '待解析', tone: 'pending' as const };
  }
  return { label: '可用', tone: 'ready' as const };
}

export function MarketProductCard({
  product,
  kind,
  selected = false,
  actionLabel,
  className,
  onOpen
}: {
  product: TenantSkillView;
  kind: 'skill' | 'plugin';
  selected?: boolean;
  actionLabel?: string;
  className?: string;
  onOpen?: () => void;
}) {
  const Icon = KIND_ICON[kind];
  const status = marketProductStatus(product);
  const openSkillSource = (() => {
    if (kind !== 'skill' || !product.key?.startsWith('oss.')) return null;
    const parts = product.key.split('.');
    const market = parts[1];
    if (market === 'skillhub') return 'SkillHub';
    if (market === 'clawhub') return 'ClawHub';
    if (market === 'skillssh') return 'Skills.sh';
    if (market === 'skillsmp') return 'SkillsMP';
    if (market === 'url') return '开源·URL';
    return market ? `开源·${market}` : '开源';
  })();
  const versionLabel =
    product.latestRevisionNumber > 0
      ? `v${product.latestRevisionNumber} · ${formatFullDateTime(product.updatedAt)}`
      : '尚未发布版本';

  return (
    <CatalogItem
      className={`market-product-card${selected ? ' is-selected' : ''}${className ? ` ${className}` : ''}`}
      actionsClassName="market-product-actions"
      footerClassName="market-product-footer"
      item={{
        title: product.name,
        description: product.description,
        icon: <Icon size={22} strokeWidth={1.75} />,
        source: openSkillSource ?? (kind === 'skill' ? '技能' : '插件'),
        tags: [...(product.key ? [product.key] : []), ...(product.operations ?? [])],
        status: status.label,
        meta: versionLabel
      }}
      onOpen={onOpen}
      actions={
        actionLabel && onOpen ? (
          <Button size="small" onClick={onOpen}>
            {actionLabel}
          </Button>
        ) : undefined
      }
    />
  );
}
