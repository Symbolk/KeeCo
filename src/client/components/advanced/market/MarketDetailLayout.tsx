import { ModelOriginMark } from '@keeco/components/basic/ModelOriginMark';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import type { ReactNode } from 'react';
import { Tag, Tabs, type TabsProps } from '@keeco/components/basic';
import { MarketDetailBack } from './MarketDetailBack';
import './marketDetail.css';
import { EnterpriseResourceMark } from '../../basic/EnterpriseResourceMark';
import { AssetIdentifier } from '../../basic/AssetIdentifier';
import { useSettingsLayout } from '../SettingsLayout';

export function MarketDetailLayout({
  name,
  identifier,
  enterpriseProvided,
  modelOrigin,
  description,
  icon,
  status,
  tags = [],
  onBack,
  backLabel = interfaceCopy('返回目录'),
  actions,
  facts,
  tabs,
  children
}: {
  name: string;
  identifier?: string;
  enterpriseProvided?: boolean;
  modelOrigin?: import('@keeco/contracts').ModelOrigin;
  description?: string;
  icon: ReactNode;
  status?: string;
  tags?: string[];
  onBack?: () => void;
  backLabel?: string;
  actions?: ReactNode;
  facts: Array<{ label: string; value: ReactNode }>;
  tabs: TabsProps;
  children?: ReactNode;
}) {
  useInterfaceLanguage();
  const Title = useSettingsLayout() ? 'h2' : 'h1';
  return (
    <div className="market-skill-detail">
      {onBack && <MarketDetailBack onBack={onBack} label={backLabel} />}
      <section className="market-skill-hero is-skill" aria-label={name}>
        <div className="market-skill-hero-identity">
          <div className="market-skill-hero-icon is-skill" aria-hidden>
            {icon}
          </div>
        </div>
        <div className="market-skill-hero-copy">
          <div className="market-skill-hero-title">
            <Title>{name}</Title>
            {modelOrigin ? (
              <ModelOriginMark origin={modelOrigin} />
            ) : (
              <EnterpriseResourceMark enterprise={enterpriseProvided === true} />
            )}
            {status && (
              <Tag variant="filled" className="market-skill-status">
                {status}
              </Tag>
            )}
          </div>
          <AssetIdentifier value={identifier} />
          {description && <p className="market-skill-hero-description">{description}</p>}
          {tags.length > 0 && (
            <ul className="market-skill-scenario-tags">
              {tags.map((tag) => (
                <li key={tag}>{tag}</li>
              ))}
            </ul>
          )}
        </div>
        {actions && (
          <div className="market-detail-actions market-detail-hero-actions">{actions}</div>
        )}
      </section>
      <div className="market-skill-detail-layout">
        <section
          className="market-skill-product-content is-skill"
          aria-label={interfaceCopy('{{v0}}详情', { v0: name })}
        >
          {children}
          <Tabs
            {...tabs}
            className="market-skill-product-tabs"
            items={[
              ...(tabs.items ?? []),
              {
                key: 'information',
                label: interfaceCopy('信息'),
                children: (
                  <dl className="market-detail-facts" aria-label={interfaceCopy('资源信息')}>
                    {facts.map(({ label, value }) => (
                      <div key={label}>
                        <dt>{label}</dt>
                        <dd>{value ?? interfaceCopy('未提供')}</dd>
                      </div>
                    ))}
                  </dl>
                )
              }
            ]}
          />
        </section>
      </div>
    </div>
  );
}
