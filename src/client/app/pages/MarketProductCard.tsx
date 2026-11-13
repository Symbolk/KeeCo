import { spectrumIcons } from '@keeco/shared/icons/SpectrumIcon';
import { localizedAssetTags } from '@keeco/contracts';
import { i18n } from '@keeco/shared/i18n';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { type LucideIcon } from 'lucide-react';
import type { TenantSkillView } from '@keeco/shared/api';
import { CatalogItem } from '@keeco/components/advanced';

const KIND_ICON: Record<'skill' | 'plugin', LucideIcon> = {
  skill: spectrumIcons.skill,
  plugin: spectrumIcons.plugin
};

export function marketProductStatus(
  product: Pick<
    TenantSkillView,
    'status' | 'latestRevisionId' | 'latestRevisionStatus' | 'latestRevisionRevoked'
  >
) {
  if (product.latestRevisionRevoked)
    return { label: interfaceCopy('已撤销'), tone: 'revoked' as const };
  if (product.status === 'archived')
    return { label: interfaceCopy('已归档'), tone: 'archived' as const };
  if (!product.latestRevisionId)
    return { label: interfaceCopy('未创建'), tone: 'pending' as const };
  if (product.latestRevisionStatus === 'needs_resolution') {
    return { label: interfaceCopy('待解析'), tone: 'pending' as const };
  }
  return { label: interfaceCopy('可用'), tone: 'ready' as const };
}

export function MarketProductCard({
  product,
  kind,
  selected = false,
  className,
  onOpen
}: {
  product: TenantSkillView;
  kind: 'skill' | 'plugin';
  selected?: boolean;
  className?: string;
  onOpen?: () => void;
}) {
  useInterfaceLanguage();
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
    if (market === 'url') return interfaceCopy('开源·URL');
    return market ? interfaceCopy('开源·{{v0}}', { v0: market }) : interfaceCopy('开源');
  })();

  return (
    <CatalogItem
      className={`market-product-card${className ? ` ${className}` : ''}`}
      selected={selected}
      item={{
        title: product.name,
        enterpriseProvided: product.enterpriseProvided,
        description: product.description,
        icon: <Icon size={24} strokeWidth={1.75} />,
        source: openSkillSource ?? '',
        tags: localizedAssetTags(product, i18n.language).map((tag) => tag.label),
        status: status.label
      }}
      onOpen={onOpen}
    />
  );
}
