import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { localizedAsset, type AssetLocalization } from '@keeco/contracts';
import { useTranslation } from 'react-i18next';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Input, Button } from '@keeco/components/basic';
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
  ['会话管理', MessagesSquare, '查找、查看和整理会话，了解任务进度。'],
  ['知识', BookOpen, '查找知识库，检索并阅读有权访问的资料。'],
  ['通讯录', Users, '在有权访问的组织中查找同事和团队。'],
  ['智能体', Bot, '创建、测试和优化智能体。'],
  ['技能', Sparkles, '编写技能、运行评测并管理版本。'],
  ['工作流', Workflow, '创建和维护工作流草稿。'],
  ['浏览器', Globe, '访问网页、处理页面内容和文件。'],
  ['办公文档', FileText, '创建、阅读和编辑文档、表格与演示文稿。'],
  ['文件', Folder, '浏览、读取和修改项目中的文件。'],
  ['项目', Folder, '查阅项目资料，管理代码和版本。'],
  ['命令', Terminal, '在获准的项目环境中执行命令。'],
  ['网页', Search, '搜索互联网并读取网页。'],
  ['研究', Compass, '收集资料并整理研究报告。'],
  ['自动化', Clock, '创建和查看定时执行的任务。'],
  ['记忆', Brain, '使用与保存有助于后续协作的信息。'],
  ['会话与协作', MessagesSquare, '规划任务、关联资料，与其他智能体协作。'],
  ['计算机', Monitor, '连接并操作已配置的计算机。']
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
    domains: ['通讯录', '办公文档', '项目', '会话管理', '会话与协作']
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
  securityConfigured = false
}: {
  capability: CapabilityItem;
  securityConfigured?: boolean;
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
        <dl className="cap-detail-code">
          <dt>{interfaceCopy('KeeCo 能力标识')}</dt>
          <dd>
            <code>{capability.id}</code>
          </dd>
        </dl>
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
        <section className="cap-detail-section" role="status">
          <h3>{interfaceCopy('当前不可用')}</h3>
          <p>{capability.unavailableReason}</p>
        </section>
      )}
      <section className="cap-detail-section">
        <h3>{interfaceCopy('KeeCo 能力说明')}</h3>
        <p>{i18n.language?.startsWith('en') ? text.description : detail.description}</p>
      </section>
      <section className="cap-detail-section cap-detail-impact">
        <h3>{interfaceCopy('可能产生的影响')}</h3>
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
  renderGroupAction
}: {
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
    <div className="cap-directory">
      <aside className="cap-directory-nav">
        <div className="cap-nav-caption">
          <span className="cap-eyebrow">{interfaceCopy('能力分类')}</span>
          {authorizationNavigation && <small>{interfaceCopy('已授权 / 全部')}</small>}
        </div>
        <nav aria-label={interfaceCopy('能力分类')}>
          <button
            type="button"
            aria-current={activeDomain === 'all' ? 'true' : undefined}
            onClick={() => setDomain('all')}
          >
            <LayoutGrid size={17} aria-hidden />
            <span>{interfaceCopy('全部能力')}</span>
            <small>{count(navigationItems)}</small>
          </button>
          {sections.map((section) => (
            <div
              className="cap-nav-section"
              key={section.title}
              role="group"
              aria-label={section.title}
            >
              <span className="cap-nav-section-title">{section.title}</span>
              {section.domains.map((d) => (
                <button
                  type="button"
                  key={d}
                  aria-current={activeDomain === d ? 'true' : undefined}
                  onClick={() => setDomain(d)}
                >
                  <CapabilityIcon domain={d} size={17} />
                  <span>{d?.trim() || interfaceCopy('其他能力')}</span>
                  <small>{count(navigationItems.filter((c) => c.domain === d))}</small>
                </button>
              ))}
            </div>
          ))}
        </nav>
      </aside>
      <div className="cap-directory-main">
        {search ? (
          <span className="cap-search-announcement" role="status">
            {filtered.length}
            {interfaceCopy(' 项能力')}
          </span>
        ) : (
          <div className="cap-directory-search">
            <Input
              allowClear
              prefix={<Search size={17} aria-hidden />}
              aria-label={searchLabel}
              placeholder={interfaceCopy('搜索能力名称或用途，例如：查找同事、读取文档')}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <span role="status">
              {filtered.length}
              {interfaceCopy(' 项能力')}
            </span>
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
            <section className="cap-group" key={d} aria-label={d?.trim() || interfaceCopy('其他能力')}>
              <div className="cap-group-heading">
                <span className="cap-group-icon">
                  <CapabilityIcon domain={d} size={21} />
                </span>
                <div>
                  <h3>
                    {d?.trim() || interfaceCopy('其他能力')}
                    <small>{filtered.filter((c) => c.domain === d).length}</small>
                  </h3>
                  <p>
                    {domains.find((entry) => entry[0] === d)?.[2] ??
                      interfaceCopy('使用已安装工具提供的扩展能力。')}
                  </p>
                </div>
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
            <CapabilityEmpty title={interfaceCopy('没有找到匹配的能力')}>
              {interfaceCopy('试试其他关键词，或')}
              <Button
                type="text"
                onClick={() => {
                  setDomain('all');
                  setQuery('');
                }}
              >
                {interfaceCopy('清除筛选')}
              </Button>
              {interfaceCopy('查看全部能力。')}
            </CapabilityEmpty>
          )}
        </div>
      </div>
    </div>
  );
}
export function CapabilityRowInfo({
  capability,
  securityConfigured = false,
  onClick
}: {
  capability: CapabilityItem;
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
        <button
          type="button"
          className="cap-row-name"
          onClick={onClick}
          aria-label={interfaceCopy('查看{{v0}}详情', { v0: text.name })}
        >
          {text.name}
        </button>
        <EnterpriseResourceMark
          enterprise={capability.enterpriseProvided === true}
          securityConfigured={securityConfigured}
        />
      </div>
      <span className="cap-row-description">
        {capabilityCopy(capability, i18n.language).purpose}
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
