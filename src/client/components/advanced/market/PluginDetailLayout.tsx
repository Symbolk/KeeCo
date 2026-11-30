import { useLayoutEffect, useRef, useState, type Ref, type ReactNode } from 'react';
import { Button, IconButton } from '@keeco/components/basic';
import { pluginReferencesSchema, type PluginReference } from '@keeco/contracts';
import { ChevronLeft, FileText, Settings2 } from 'lucide-react';
import { Disclosure } from '@keeco/components/basic/Disclosure';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { MarketDetailBack } from './MarketDetailBack';
import './PluginDetailLayout.css';

import type { PluginDetailSection } from '@keeco/shared/pluginUI/catalogDetail';
export type { PluginDetailSection } from '@keeco/shared/pluginUI/catalogDetail';

export function PluginDetailSectionHeading({
  title,
  actions
}: {
  title: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="plugin-section-toolbar">
      {title && <h2>{title}</h2>}
      {actions && <div className="plugin-detail-action-group">{actions}</div>}
    </header>
  );
}

export function PluginDetailSectionView({ section }: { section: PluginDetailSection }) {
  return (
    <section
      className="plugin-detail-section"
      data-kind={section.key}
      aria-label={typeof section.label === 'string' ? section.label : undefined}
    >
      {section.collapsible && section.label && !section.action ? (
        <Disclosure className="plugin-detail-disclosure">
          <Disclosure.Summary>
            <h2>
              <FileText size={18} aria-hidden />
              {section.label}
            </h2>
          </Disclosure.Summary>
          <div className="plugin-detail-disclosure-body">{section.children}</div>
        </Disclosure>
      ) : (
        <>
          {(section.action || (section.key !== 'overview' && section.label)) && (
            <PluginDetailSectionHeading title={section.label} actions={section.action} />
          )}
          {section.children}
        </>
      )}
    </section>
  );
}

/** Shared identity and action positions for capability details and settings. */
export function CapabilityRecordHeader({
  name,
  icon,
  titleTags,
  publisher,
  description,
  status,
  actions,
  back,
  headingRef,
  compact = false
}: {
  name: string;
  icon: ReactNode;
  titleTags?: ReactNode;
  publisher?: ReactNode;
  description?: string | undefined;
  status?: ReactNode;
  actions?: ReactNode;
  back?: ReactNode;
  headingRef?: Ref<HTMLHeadingElement>;
  compact?: boolean;
}) {
  const Heading = compact ? 'h2' : 'h1';
  return (
    <header className="plugin-detail-header" data-compact={compact || undefined}>
      {back}
      <div className="plugin-detail-icon" aria-hidden>
        {icon}
      </div>
      <div className="plugin-detail-identity">
        <div className="plugin-detail-title">
          <Heading ref={headingRef} tabIndex={-1}>
            {name}
          </Heading>
          {titleTags}
        </div>
        {(publisher || description || status) && (
          <div className="plugin-detail-summary">
            {publisher && <span className="plugin-publisher">{publisher}</span>}
            {description && <p className="plugin-detail-description">{description}</p>}
            {status && <div className="plugin-detail-status">{status}</div>}
          </div>
        )}
      </div>
      {actions && <div className="plugin-detail-actions plugin-detail-action-group">{actions}</div>}
    </header>
  );
}

/** A continuous product document with a separate, retained management view. */
export function PluginDetailLayout({
  name,
  titleTags,
  publisher,
  description,
  icon,
  onBack,
  backLabel,
  actions,
  facts = [],
  references,
  factsHeading,
  factsRef,
  sections = [],
  management,
  showcase,
  status,
  resourceKind = 'plugin',
  backInlineLabel,
  children
}: {
  name: string;
  titleTags?: ReactNode;
  publisher?: ReactNode;
  description?: string;
  icon: ReactNode;
  onBack?: () => void;
  backLabel?: string;
  actions?: ReactNode;
  factsHeading?: string;
  factsRef?: Ref<HTMLElement>;
  facts?: { label: string; value: ReactNode }[];
  references?: PluginReference[] | undefined;
  sections?: PluginDetailSection[];
  management?: ReactNode;
  showcase?: ReactNode;
  status?: ReactNode;
  resourceKind?: 'plugin' | 'skill' | 'agent' | 'mcp';
  backInlineLabel?: string;
  children?: ReactNode;
}) {
  const language = useInterfaceLanguage();
  const labels = {
    plugin: ['插件详情', '插件详情正文'],
    skill: ['技能详情', '技能详情正文'],
    mcp: ['MCP 服务', 'MCP 服务详情'],
    agent: ['智能体详情', '智能体详情正文']
  } as const;
  const [detailTitle, bodyTitle] = labels[resourceKind];
  const lead =
    resourceKind === 'plugin' && description && typeof Intl.Segmenter === 'function'
      ? new Intl.Segmenter(language, { granularity: 'sentence' }).segment(description).containing(0)
          ?.segment
      : undefined;
  const about = lead ? description?.slice(lead.length).trim() : undefined;
  const links = references && pluginReferencesSchema.safeParse(references).data;
  const [managing, setManaging] = useState(false);
  const [visited, setVisited] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const changed = useRef(false);
  const positions = useRef({ detail: 0, management: 0 });
  function scroller() {
    let parent = root.current?.parentElement;
    while (parent) {
      if (/(auto|scroll)/.test(getComputedStyle(parent).overflowY)) return parent;
      parent = parent.parentElement;
    }
    return document.scrollingElement;
  }
  function switchView(next: boolean) {
    const element = scroller();
    positions.current[managing ? 'management' : 'detail'] = element?.scrollTop ?? 0;
    changed.current = true;
    if (next) setVisited(true);
    setManaging(next);
  }
  useLayoutEffect(() => {
    if (backInlineLabel === undefined) return;
    const scroller = root.current?.closest('.capabilities-content');
    if (scroller) scroller.scrollTop = 0;
    title.current?.focus({ preventScroll: true });
  }, [name, backInlineLabel]);
  useLayoutEffect(() => {
    if (!changed.current) return;
    changed.current = false;
    const element = scroller();
    if (element) element.scrollTop = positions.current[managing ? 'management' : 'detail'];
    title.current?.focus({ preventScroll: true });
  }, [managing]);
  const back = managing ? (
    <IconButton
      label={interfaceCopy(detailTitle)}
      icon={<ChevronLeft size={20} aria-hidden />}
      onClick={() => switchView(false)}
    />
  ) : onBack ? (
    <MarketDetailBack placement="heading" onBack={onBack} label={backLabel} />
  ) : null;
  return (
    <div className="plugin-detail-document" ref={root}>
      <CapabilityRecordHeader
        back={back ? <div className="plugin-detail-return">{back}</div> : undefined}
        name={name}
        icon={icon}
        titleTags={titleTags}
        publisher={publisher}
        description={lead?.trim() || description}
        status={status}
        headingRef={title}
        actions={
          management || actions ? (
            <>
              {management && !managing && (
                <Button
                  variant="outlined"
                  icon={<Settings2 size={16} />}
                  onClick={() => switchView(true)}
                >
                  {interfaceCopy('管理')}
                </Button>
              )}
              {actions}
            </>
          ) : undefined
        }
      />

      {children}
      <div
        hidden={managing}
        className="plugin-detail-reading"
        aria-label={interfaceCopy(bodyTitle)}
      >
        {showcase}
        {sections.map((section) => (
          <PluginDetailSectionView key={section.key} section={section} />
        ))}
        {(about || facts.length > 0 || !!links?.length) && (
          <footer
            className="plugin-detail-metadata"
            ref={factsRef}
            tabIndex={factsRef ? -1 : undefined}
          >
            {(factsHeading || about || !!links?.length) && (
              <h2>{factsHeading ?? interfaceCopy('关于')}</h2>
            )}
            {about && <p className="plugin-detail-about-description">{about}</p>}
            {(facts.length > 0 || !!links?.length) && (
              <dl className="plugin-detail-facts" aria-label={interfaceCopy('资源信息')}>
                {facts.map(({ label, value }) => (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd>{value ?? interfaceCopy('未提供')}</dd>
                  </div>
                ))}
                {!!links?.length && (
                  <div>
                    <dt>{interfaceCopy('相关链接')}</dt>
                    <dd>
                      <ul className="plugin-detail-references">
                        {links.map(({ url, label }, index) => (
                          <li key={index}>
                            <a href={url} target="_blank" rel="noopener noreferrer">
                              {label ?? url}
                            </a>
                          </li>
                        ))}
                      </ul>
                    </dd>
                  </div>
                )}
              </dl>
            )}
          </footer>
        )}
      </div>
      {visited && (
        <div hidden={!managing} className="plugin-detail-management">
          {management}
        </div>
      )}
    </div>
  );
}
