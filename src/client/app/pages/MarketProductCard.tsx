import { Avatar, Button, Card, Flex, Tag, Typography } from 'antd';
import { ArrowUpRight, BookOpen, Plug, type LucideIcon } from 'lucide-react';
import { formatFullDateTime } from '@tlaic/shared/domain';
import type { TenantSkillView } from '@tlaic/shared/api';
import './MarketProductCard.css';

const { Paragraph, Text } = Typography;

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
  const operations = (product.operations ?? []).slice(0, 3);
  const extraOperations = (product.operations?.length ?? 0) - operations.length;
  const versionLabel =
    product.latestRevisionNumber > 0
      ? `v${product.latestRevisionNumber} · ${formatFullDateTime(product.updatedAt)}`
      : '尚未发布版本';

  return (
    <Card
      className={`market-product-card market-plugin-card${selected ? ' is-selected' : ''}${className ? ` ${className}` : ''}`}
      variant="outlined"
      styles={{ body: { padding: 0 } }}
      onClick={onOpen}
    >
      <div className="market-plugin-card-inner">
        <Flex className="market-plugin-head" gap={12} align="center">
          <Avatar
            className={`market-plugin-avatar market-plugin-avatar-${kind} market-product-avatar market-product-avatar-${kind}`}
            shape="square"
            size={48}
            icon={<Icon size={22} strokeWidth={1.75} />}
          />
          <div className="market-plugin-copy">
            <Flex className="market-plugin-title-row" gap={8} align="center">
              <Text className="market-plugin-name" strong ellipsis={{ tooltip: product.name }}>
                {product.name}
              </Text>
              <Tag
                className={`market-plugin-status market-plugin-status-${status.tone}`}
                variant="filled"
              >
                {status.label}
              </Tag>
              {openSkillSource ? (
                <Tag color="cyan" variant="filled">
                  开源·{openSkillSource}
                </Tag>
              ) : null}
            </Flex>
            {product.key ? (
              <Text
                className="market-plugin-key"
                type="secondary"
                ellipsis={{ tooltip: product.key }}
              >
                {product.key}
              </Text>
            ) : null}
          </div>
        </Flex>

        <div className="market-plugin-body">
          <Paragraph
            className="market-plugin-description"
            type="secondary"
            ellipsis={{ rows: 3, tooltip: product.description || '暂无描述' }}
          >
            {product.description || '暂无描述'}
          </Paragraph>
        </div>

        <div className="market-plugin-tags" aria-label={`${product.name}的标签`}>
          {operations.map((operation) => (
            <Tag key={operation} className="market-plugin-tag" variant="filled">
              <span className="market-plugin-tag-label">{operation}</span>
            </Tag>
          ))}
          {extraOperations > 0 ? (
            <Tag className="market-plugin-tag market-plugin-tag-more" variant="filled">
              +{extraOperations}
            </Tag>
          ) : null}
        </div>

        <Flex
          className="market-plugin-footer market-product-footer"
          justify="space-between"
          gap={12}
          align="center"
        >
          <Text className="market-plugin-meta" type="secondary">
            {versionLabel}
          </Text>
        </Flex>
        {actionLabel ? (
          <div className="market-plugin-actions market-product-actions">
            <Button
              className="market-plugin-open-button"
              type="primary"
              size="small"
              icon={<ArrowUpRight size={14} />}
              onClick={(event) => {
                event.stopPropagation();
                onOpen?.();
              }}
            >
              {actionLabel}
            </Button>
          </div>
        ) : null}
      </div>
    </Card>
  );
}
