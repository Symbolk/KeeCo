import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { localizedAsset, type AssetLocalization } from '@keeco/contracts';
import { useTranslation } from 'react-i18next';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Button, UnifiedSearchInput } from '@keeco/components/basic';
import { EnterpriseResourceMark } from '@keeco/components/basic/EnterpriseResourceMark';
import {
  Search,
  LayoutGrid,
  BookOpen,
  Users,
  Bot,
  Sparkles,
  Workflow,
  Globe,
  FileText,
  Folder,
  Terminal,
  Monitor,
  Brain,
  Clock,
  MessagesSquare,
  Compass,
  ShieldCheck,
  ChevronRight
} from 'lucide-react';
import './capabilities.css';
import { capabilityCopy, matchesCapability } from './capabilityCopy';
import { capabilityDetails } from './capabilityDetails';

export interface CapabilityItem extends Omit<AssetLocalization, 'description'> {
  id: string;
  title: string;
  description: import('@keeco/contracts').AssetText;
  domain: string;
  enterpriseProvided?: boolean;
  registered?: boolean;
  unavailableReason?: string;
  sideEffect?: string;
  provider?: { id: string; name: string; kind: 'builtin' | 'plugin' };
}
const domains = [
  ['日程', Clock, '本机个人日程；外部日历须另有有效授权。'],
  ['会话管理', MessagesSquare],
  ['知识', BookOpen],
  ['通讯录', Users],
  ['智能体', Bot],
  ['技能', Sparkles],
  ['工作流', Workflow],
  ['浏览器', Globe],
  ['办公文档', FileText],
  ['文件', Folder],
  ['项目', Folder],
  ['命令', Terminal],
  ['网页', Search],
  ['研究', Compass],
  ['自动化', Clock],
  ['记忆', Brain],
  ['会话与协作', MessagesSquare],
  ['计算机', Monitor]
] as const;
const domainSections = [
  {
    get title() {
      return interfaceCopy('查找资料');
    },
    domains: ['知识', '网页', '研究', '记忆']
  },
  {
    get title() {
      return interfaceCopy('沟通与办公');
    },
    domains: ['日程', '通讯录', '办公文档', '项目', '会话管理', '会话与协作']
  },
  {
    get title() {
      return interfaceCopy('创建与自动化');
    },
    domains: ['智能体', '技能', '工作流', '自动化']
  },
  {
    get title() {
      return interfaceCopy('文件与设备');
    },
    domains: ['文件', '命令', '浏览器', '计算机']
  }
];
export function CapabilityIcon({ domain, size = 19 }: { domain: string; size?: number }) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const Icon = domains.find((d) => d[0] === domain)?.[1] ?? ShieldCheck;
  return <Icon size={size} aria-hidden />;
}
export function CapabilityStatus({
  children,
  tone = 'neutral'
}: {
  children: ReactNode;
  tone?: 'neutral' | 'success' | 'muted' | 'warning';
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  return (
    <span className={`cap-status cap-status--${tone}`}>
      <span aria-hidden />
      {children}
    </span>
  );
}
/** The same explanation is shown in personal authorization and enterprise policy. */
export function CapabilityDetails({
  capability,
  securityConfigured = false,
  showIdentifier = true
}: {
  capability: CapabilityItem;
  securityConfigured?: boolean;
  showIdentifier?: boolean;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const { i18n } = useTranslation();
  const text = localizedAsset(capability, i18n.language || 'zh-CN');
  const detail = capabilityDetails(capability);
  return (
    <>
      <header className="cap-detail-identity">
        <div className="cap-detail-title">
          <span className="cap-domain-icon">
            <CapabilityIcon domain={capability.domain} size={24} />
          </span>
          <h2>{text.name}</h2>
          <EnterpriseResourceMark
            enterprise={capability.enterpriseProvided === true}
            securityConfigured={securityConfigured}
          />
        </div>
        {showIdentifier && (
          <dl className="cap-detail-code">
            <dt>{interfaceCopy('权限标识')}</dt>
            <dd>
              <code>{capability.id}</code>
            </dd>
          </dl>
        )}
        {capability.provider && (
          <p className="cap-provider">
            {interfaceCopy('由')}
            {capability.provider.kind === 'builtin'
              ? interfaceCopy(' KeeCo 内置插件')
              : interfaceCopy('插件')}
            「{capability.provider.name}
            {interfaceCopy('」提供')}
          </p>
        )}
      </header>
      {capability.unavailableReason && (
        <StatusNotice as="section" tone="warning" className="cap-detail-section" role="status">
          <h3>{interfaceCopy('当前不可用')}</h3>
          <p>{capability.unavailableReason}</p>
        </StatusNotice>
      )}
      <section className="cap-detail-section">
        <h3>{interfaceCopy('权限范围')}</h3>
        <p>{i18n.language?.startsWith('en') ? text.description : detail.description}</p>
      </section>
      <section className="cap-detail-section cap-detail-impact">
        <h3>{interfaceCopy('操作影响')}</h3>
        <p>{detail.impact}</p>
      </section>
    </>
  );
}
export function CapabilityEmpty({ title, children }: { title: string; children?: ReactNode }) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  return (
    <div className="cap-empty">
      <Search size={25} aria-hidden />
      <h3>{title}</h3>
      {children && <p>{children}</p>}
    </div>
  );
}
/** Shared personal/enterprise navigation and information hierarchy. Decisions
 * and mutations remain in their respective permission owners. */
export function CapabilityDirectory<T extends CapabilityItem>({
  capabilities,
  renderRow,
  searchLabel = '搜索系统能力',
  search,
  authorizationNavigation,
  renderGroupAction,
  scoped = false
}: {
  scoped?: boolean;
  capabilities: readonly T[];
  renderRow: (capability: T) => ReactNode;
  searchLabel?: string;
  renderGroupAction?: (domain: string) => ReactNode;
  /** A host toolbar may own the search input and query. */
  search?: { query: string; onChange: (query: string) => void };
  /** Account-wide counts stay stable across search and the granted-only tab. */
  authorizationNavigation?: { capabilities: readonly T[]; isAllowed: (capability: T) => boolean };
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const [localQuery, setLocalQuery] = useState('');
  const query = search?.query ?? localQuery;
  const setQuery = search?.onChange ?? setLocalQuery;
  const [domain, setDomain] = useState('all');
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (list.current) list.current.scrollTop = 0;
  }, [query, domain]);
  const navigationItems = authorizationNavigation?.capabilities ?? capabilities;
  const match = (c: T) => matchesCapability(c, query);
  const matchingNavigationItems = navigationItems.filter(match);
  const knownDomains = domainSections.flatMap((section) => section.domains);
  const extraDomains = [...new Set(navigationItems.map((c) => c.domain))].filter(
    (d) => !knownDomains.includes(d)
  );
  const sections = [...domainSections, { title: interfaceCopy('其他能力'), domains: extraDomains }]
    .map((section) => ({
      ...section,
      domains: section.domains.filter((d) => matchingNavigationItems.some((c) => c.domain === d))
    }))
    .filter((section) => section.domains.length);
  const ordered = sections.flatMap((section) => section.domains);
  const activeDomain = ordered.includes(domain) ? domain : 'all';
  const count = (items: readonly T[]) =>
    authorizationNavigation
      ? `${items.filter(authorizationNavigation.isAllowed).length}/${items.length}`
      : items.length;
  const filtered = capabilities.filter(
    (c) => (activeDomain === 'all' || c.domain === activeDomain) && match(c)
  );
  const groups = ordered.filter((d) => filtered.some((c) => c.domain === d));
  return (
    <div className={`cap-directory${scoped ? ' cap-directory-scoped' : ''}`}>
      {!scoped && (
        <aside className="cap-directory-nav">
          {authorizationNavigation && (
            <div className="cap-nav-caption">
              <small>{interfaceCopy('已授权 / 全部')}</small>
            </div>
          )}
          <nav aria-label={interfaceCopy('能力分类')}>
            <Button
              htmlType="button"
              aria-current={activeDomain === 'all' ? 'true' : undefined}
              onClick={() => setDomain('all')}
            >
              <LayoutGrid size={17} aria-hidden />
              <span>{interfaceCopy('全部能力')}</span>
              <small>{count(navigationItems)}</small>
            </Button>
            {sections.map((section) => (
              <div
                className="cap-nav-section"
                key={section.title}
                role="group"
                aria-label={section.title}
              >
                <span className="cap-nav-section-title">{section.title}</span>
                {section.domains.map((d) => (
                  <Button
                    htmlType="button"
                    key={d}
                    aria-current={activeDomain === d ? 'true' : undefined}
                    onClick={() => setDomain(d)}
                  >
                    <CapabilityIcon domain={d} size={17} />
                    <span>{d?.trim() || interfaceCopy('其他能力')}</span>
                    <small>{count(navigationItems.filter((c) => c.domain === d))}</small>
                  </Button>
                ))}
              </div>
            ))}
          </nav>
        </aside>
      )}
      <div className="cap-directory-main">
        {scoped ? null : search ? (
          <StatusNotice as="span" tone="info" className="cap-search-announcement" role="status">
            {filtered.length}
            {interfaceCopy(' 项能力')}
          </StatusNotice>
        ) : (
          <div className="cap-directory-search">
            <UnifiedSearchInput
              allowClear

              aria-label={searchLabel}
              placeholder={interfaceCopy('搜索名称或用途')}
              value={query}
              onChange={(e) => setQuery(e)}
            />
            <StatusNotice as="span" tone="info" role="status">
              {filtered.length}
              {interfaceCopy(' 项能力')}
            </StatusNotice>
          </div>
        )}
        <div
          className="cap-directory-list"
          ref={list}
          role="region"
          aria-label={interfaceCopy('能力列表')}
          tabIndex={0}
        >
          {groups.map((d) => (
            <section
              className="cap-group"
              key={d}
              aria-label={d?.trim() || interfaceCopy('其他能力')}
            >
              <div className={scoped ? 'cap-scoped-toolbar' : 'cap-group-heading'}>
                {!scoped && (
                  <span className="cap-group-icon">
                    <CapabilityIcon domain={d} size={21} />
                  </span>
                )}
                {!scoped && (
                  <div>
                    <h3>
                      {d?.trim() || interfaceCopy('其他能力')}
                      <small>{filtered.filter((c) => c.domain === d).length}</small>
                    </h3>
                    {domains.find((entry) => entry[0] === d)?.[2] && (
                      <p>{domains.find((entry) => entry[0] === d)?.[2]}</p>
                    )}
                  </div>
                )}
                {renderGroupAction && (
                  <div className="cap-group-action">{renderGroupAction(d)}</div>
                )}
              </div>
              <div className="cap-rows">
                {filtered
                  .filter((c) => c.domain === d)
                  .map((c) => (
                    <div key={c.id} className="cap-row">
                      {renderRow(c)}
                    </div>
                  ))}
              </div>
            </section>
          ))}
          {!filtered.length && (
            <CapabilityEmpty
              title={interfaceCopy(query.trim() ? '没有找到匹配的能力' : '暂无权限项')}
            >
              {query.trim() || activeDomain !== 'all' ? (
                <Button
                  type="text"
                  onClick={() => {
                    setDomain('all');
                    setQuery('');
                  }}
                >
                  {interfaceCopy('清除筛选')}
                </Button>
              ) : null}
            </CapabilityEmpty>
          )}
        </div>
      </div>
    </div>
  );
}
export function CapabilityRowInfo({
  capability,
  description,
  securityConfigured = false,
  onClick
}: {
  capability: CapabilityItem;
  description?: string;
  securityConfigured?: boolean;
  onClick: () => void;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const { i18n } = useTranslation();
  const text = localizedAsset(capability, i18n.language || 'zh-CN');
  return (
    <div className="cap-row-info">
      <div className="cap-row-heading">
        <Button
          htmlType="button"
          className="cap-row-name"
          onClick={onClick}
          aria-label={interfaceCopy('查看{{v0}}详情', { v0: text.name })}
        >
          {text.name}
        </Button>
        <EnterpriseResourceMark
          enterprise={capability.enterpriseProvided === true}
          securityConfigured={securityConfigured}
        />
      </div>
      <span className="cap-row-description">
        {description ?? capabilityCopy(capability, i18n.language).purpose}
      </span>
    </div>
  );
}
export function CapabilityDetailAction({
  onClick,
  children = '查看说明'
}: {
  onClick: () => void;
  children?: ReactNode;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  return (
    <Button type="text" className="cap-detail-action" onClick={onClick}>
      {children}
      <ChevronRight size={15} aria-hidden />
    </Button>
  );
}
