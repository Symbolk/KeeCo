import { ModelOriginMark } from '@keeco/components/basic/ModelOriginMark';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { EnterpriseResourceMark } from '../basic/EnterpriseResourceMark';
import { AssetIdentifier } from '../basic/AssetIdentifier';
import { createContext, useContext, type KeyboardEvent, type ReactNode } from 'react';
import './CatalogItem.css';
import { useSettingsLayout } from './SettingsLayout';

export interface CatalogItemData {
  modelOrigin?: import('@keeco/contracts').ModelOrigin;
  enterpriseProvided?: boolean;
  title: string;
  identifier?: string;
  description: string;
  icon: ReactNode;
  source: string;
  tags?: readonly string[];
  tagCounts?: Readonly<Record<string, number>>;
  status?: ReactNode;
  meta?: ReactNode;
}

export interface CatalogPresentation {
  layout?: 'list' | 'grid';
  surface?: 'plain' | 'outlined';
  density?: 'standard' | 'comfortable' | 'compact' | 'gallery';
  iconTone?: 'primary' | 'muted' | 'transparent';
}

const CatalogContext = createContext<CatalogPresentation>({});

/** Supplies presentation to rows through wrappers without changing business layout or navigation. */
export function CatalogLayout({
  children,
  ...presentation
}: CatalogPresentation & { children: ReactNode }) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  return <CatalogContext.Provider value={presentation}>{children}</CatalogContext.Provider>;
}

export function CatalogItem({
  item,
  className = '',
  actionsClassName = '',
  footerClassName = '',
  titleActionLabel,
  interactionRole = 'link',
  ariaLabel,
  onOpen,
  actions,
  layout: explicitLayout,
  surface: explicitSurface,
  density: explicitDensity,
  iconTone: explicitIconTone,
  selected = false,
  muted = false,
  resource = false,
  stackedMeta = false
}: CatalogPresentation & {
  item: CatalogItemData;
  selected?: boolean;
  muted?: boolean;
  resource?: boolean;
  stackedMeta?: boolean;
  className?: string;
  actionsClassName?: string;
  footerClassName?: string;
  titleActionLabel?: string;
  interactionRole?: 'link' | 'button';
  ariaLabel?: string;
  onOpen?: () => void;
  actions?: ReactNode;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const tags = (item.tags ?? []).filter((tag) => tag.trim());
  const inherited = useContext(CatalogContext);
  const settings = useSettingsLayout();
  const layout = settings ? 'list' : (explicitLayout ?? inherited.layout);
  const surface = settings ? 'plain' : (explicitSurface ?? inherited.surface ?? 'outlined');
  const density = settings ? 'compact' : (explicitDensity ?? inherited.density ?? 'standard');
  const iconTone = explicitIconTone ?? inherited.iconTone ?? 'primary';
  const openOnKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (
      event.target !== event.currentTarget ||
      !onOpen ||
      (event.key !== 'Enter' && event.key !== ' ')
    )
      return;
    event.preventDefault();
    onOpen();
  };

  return (
    <div
      className={`catalog-item ${className}`.trim()}
      data-layout={layout}
      data-surface={surface}
      data-density={density}
      data-icon-tone={iconTone}
      data-selected={selected || undefined}
      data-muted={muted || undefined}
      data-resource={resource || undefined}
      data-stacked-meta={stackedMeta || undefined}
      role={onOpen ? interactionRole : undefined}
      tabIndex={onOpen ? 0 : undefined}
      onClick={onOpen}
      onKeyDown={openOnKey}
      aria-label={
        onOpen ? (ariaLabel ?? interfaceCopy('查看{{v0}}', { v0: item.title })) : undefined
      }
    >
      <span className="catalog-item__icon" aria-hidden="true">
        {item.icon}
      </span>
      <div className="catalog-item__content">
        <div className="catalog-item__heading">
          {titleActionLabel && onOpen ? (
            <button
              type="button"
              className="catalog-item__title catalog-item__title-button"
              aria-label={titleActionLabel}
              onClick={(event) => {
                event.stopPropagation();
                onOpen();
              }}
            >
              {item.title}
            </button>
          ) : (
            <strong className="catalog-item__title">{item.title}</strong>
          )}
          {item.status ? <span className="catalog-item__status">{item.status}</span> : null}
          <span className="catalog-item__source">{item.source}</span>
        </div>
        <AssetIdentifier value={item.identifier} />
        {item.description && item.description !== '暂无描述' ? (
          <p className="catalog-item__description">{item.description}</p>
        ) : null}
        {tags.length || item.meta ? (
          <div className={`catalog-item__footer ${footerClassName}`.trim()}>
            <div
              className="catalog-item__tags"
              aria-label={interfaceCopy('{{v0}}的标签', { v0: item.title })}
            >
              {tags.slice(0, 4).map((tag) => (
                <span key={tag} className="catalog-item__tag">
                  {tag}
                  {(item.tagCounts?.[tag] ?? 0) > 1 ? (
                    <span className="catalog-item__tag-count">{item.tagCounts?.[tag]}</span>
                  ) : null}
                </span>
              ))}
              {tags.length > 4 ? (
                <span className="catalog-item__tag">+{tags.length - 4}</span>
              ) : null}
            </div>
            {item.meta ? <small className="catalog-item__meta">{item.meta}</small> : null}
          </div>
        ) : null}
      </div>
      {item.modelOrigin ? (
        <ModelOriginMark origin={item.modelOrigin} />
      ) : (
        <EnterpriseResourceMark enterprise={item.enterpriseProvided === true} />
      )}
      {actions ? (
        <div
          className={`catalog-item__actions ${actionsClassName}`.trim()}
          onClick={(event) => event.stopPropagation()}
        >
          {actions}
        </div>
      ) : null}
    </div>
  );
}
