import { isLinKeeMemRegistration } from '@keeco/plugins/builtin/memory/public';
import { CommunityHome } from '@keeco/plugins/builtin/lingji-community/client';
import { hasMobileNativeCarrier } from '@keeco/shared/api/mobileNativeTransport';
import { KnowledgePlanManager } from '../plugins/catalog/KnowledgeSubscriptionPlans';
import { PluginMemberList } from './PluginMemberList';
import { catalogCopy, type CatalogCategory } from '../workspace/capabilitySections';
import { PluginCatalogStatus, catalogStatus } from './PluginCatalogStatus';
import { FrameworkSkills } from './FrameworkSkills';
import { MemoryCoreServer } from './MemoryCoreServer';
import { AppweaveServerPanel } from './AppweaveServerPanel';
import { MemoryPluginOverview } from './MemoryPluginOverview';
import { PluginMcpAccessSummary } from './PluginMcpAccessSummary';
import { PluginMcpSharing } from './PluginMcpSharing';
import { useAuth } from '@keeco/shared/auth';
import { useLayoutEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Cable, Workflow, ChevronLeft, ChevronRight, MessageCircle, Settings2 } from 'lucide-react';
import { PluginSurface } from '@keeco/components/advanced/PluginSurface';
import { Button, ProductTags } from '@keeco/components/basic';
import { officeActions } from '@keeco/shared/domain/officeActions';
import { Disclosure } from '@keeco/components/basic/Disclosure';
import {
  PluginDetailLayout,
  type PluginDetailSection
} from '@keeco/components/advanced/market/PluginDetailLayout';
import { interfaceCopy as copy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { PluginServiceAccounts } from '@keeco/plugins/builtin/connections/client/PluginServiceAccounts';
import { PluginScenarioShowcase } from '../plugins/catalog/PluginScenarioShowcase';
import { bundledAccountProvider } from '../plugins/catalog/pluginCapabilities';
import { pluginScenarios } from '../plugins/catalog/pluginScenarios';
import { PluginOnlineConfiguration } from '../plugins/catalog/PluginOnlineConfiguration';
import { LocalPeerConnections } from '@keeco/plugins/builtin/connections/client/LocalPeerConnections';
import { ProfileUnifiedConnection } from './ProfileUnifiedConnection';
import { FeishuCalendarSources } from './FeishuCalendarSources';
import { FeishuPluginPermissions } from './FeishuPluginPermissions';
import { PluginAccountSlot } from './PluginAccountSlot';
import { PluginDocumentation } from './PluginDocumentation';
import { StandardPluginManagement } from './StandardPluginManagement';
import { PluginMark } from './PluginLibraryMark';
import { productTagLabel } from '@keeco/components/basic/ProductTags';
import {
  componentMembers,
  pluginMembers,
  groups,
  localText,
  packageProductTags,
  packageKeywords,
  pluginCategory,
  pluginGroup,
  pluginName,
  type PluginPackage
} from './pluginLibraryPresentation';

type Install = { installation: { id: string; observedState: string }; revision: PluginPackage };
export function PluginLibraryRecord({
  pkg,
  installations,
  management,
  category,
  onBack,
  onDetail,
  onManage,
  onInstall,
  busy
}: {
  pkg: PluginPackage;
  installations: Install[];
  management: boolean;
  category: CatalogCategory;
  onBack: () => void;
  onDetail: () => void;
  onManage: () => void;
  onInstall: (endpoint?: string) => void;
  busy: boolean;
}) {
  const labels = catalogCopy[category];
  const language = useInterfaceLanguage();
  const { user } = useAuth();
  const go = useNavigate();
  const [uninstallSlot, setUninstallSlot] = useState<HTMLSpanElement | null>(null);
  const root = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!management) return;
    const scroller = root.current?.closest('.capabilities-content');
    if (scroller) scroller.scrollTop = 0;
    root.current?.querySelector('h1')?.focus({ preventScroll: true });
  }, [management]);
  const name = pluginName(pkg, language),
    summary = localText(pkg.summary, language);
  const matching = installations.filter((row) => row.revision.digest === pkg.digest);
  const active = matching.find((row) => row.installation.observedState === 'active');
  const enabled = matching.find((row) =>
    ['active', 'partially_active'].includes(row.installation.observedState)
  );
  const features = pkg.features ?? [];
  const examples = pkg.command
    ? [pkg.command]
    : features.flatMap((feature) =>
        pluginScenarios({ sourceNamespace: 'bundled', packageKey: feature.key })
      );
  const draft = (launchPrompt: string) => go('/session', { state: { launchPrompt } });
  const keywords = packageKeywords(pkg, category);
  const categoryLabel =
    category === 'plugins' ? productTagLabel(pluginCategory(pkg)) : copy(groups[pluginGroup(pkg)]);
  const facts = [
    { label: copy('类别'), value: categoryLabel },
    ...(keywords.length ? [{ label: copy('标签'), value: keywords.join(' · ') }] : []),
    ...(pkg.publisher ? [{ label: copy('发布者'), value: pkg.publisher }] : []),
    { label: copy('版本'), value: pkg.originalVersion ?? copy('未声明版本') }
  ];
  const mark = <PluginMark pkg={pkg} />;
  const install = (
    <Button type="primary" disabled={busy} onClick={() => onInstall()}>
      {copy('安装插件')}
    </Button>
  );
  const coreMemory = pkg.builtin === 'memory';
  const coreAppweave = pkg.builtin === 'appweave-mcp';
  const status = <PluginCatalogStatus state={catalogStatus(installations, pkg)} />;
  const provider = bundledAccountProvider(pkg.hostKey ?? pkg.builtin ?? '');
  const repositoryProvider = provider === 'github' || provider === 'gitee';
  const accountSettings = repositoryProvider || provider === 'tencent-meeting';
  const link = pkg.hostKey ?? pkg.builtin;
  const community = link === 'lingji-community' ? <CommunityHome /> : null;
  const subscriptionPlans =
    link === 'knowledge-subscription' && enabled && user?.kind === 'local-owner' ? (
      <KnowledgePlanManager />
    ) : null;
  const nativeLink = link === 'enterprise-link' || link === 'device-link';
  const connection = (inSettings: boolean) =>
    nativeLink ? (
      !enabled ? (
        <p>{copy('启用插件后可管理连接。')}</p>
      ) : link === 'enterprise-link' || user?.kind !== 'local-owner' ? (
        <ProfileUnifiedConnection />
      ) : (
        <LocalPeerConnections />
      )
    ) : (
      <PluginConnection pkg={pkg} provider={provider} enabled={enabled} management={inSettings} />
    );
  const skills = pluginMembers(pkg, 'skills');
  const agents = pluginMembers(pkg, 'agents');
  const servers = componentMembers(pkg, ['mcp-server']);
  const memoryWorkspace =
    !hasMobileNativeCarrier() &&
    servers.some((s) => isLinKeeMemRegistration(pkg.packageKey, s.key));
  const listedServers = memoryWorkspace
    ? servers.filter((s) => !isLinKeeMemRegistration(pkg.packageKey, s.key))
    : servers;
  const workflows = componentMembers(pkg, ['workflow']);
  const components = pkg.components.filter(
    (c) =>
      !['agent', 'agent-adapter', 'agent-skill', 'skill', 'mcp-server', 'workflow'].includes(c.kind)
  );
  const sections: PluginDetailSection[] = [];
  if (community) sections.push({ key: 'community', children: community });
  if (subscriptionPlans) sections.push({ key: 'subscription-plans', children: subscriptionPlans });
  if (provider || nativeLink) {
    sections.push({ key: 'connection', children: connection(false) });
  }
  const coreServer = coreMemory && (
    <MemoryCoreServer installed={matching.length > 0} busy={busy} start={onInstall} />
  );
  if (coreServer && !management) sections.push({ key: 'memory-server', children: coreServer });
  const appweavePanel = coreAppweave && (
    <AppweaveServerPanel installed={matching.length > 0} busy={busy} start={onInstall} />
  );
  if (appweavePanel && !management)
    sections.push({ key: 'appweave-server', children: appweavePanel });
  if (memoryWorkspace && !management && !coreMemory) {
    const library = (
      <MemoryPluginOverview
        digest={pkg.digest}
        installationIds={matching.map((r) => r.installation.id)}
        installed={installations.length > 0}
        onInstall={onInstall}
        onManage={onManage}
        busy={busy}
      />
    );
    sections.push({
      key: 'memory-workspace',
      children: library
    });
  }
  if (listedServers.length)
    sections.push({
      key: 'mcp-access',
      children: (
        <PluginMcpAccessSummary
          servers={listedServers}
          installationIds={matching.map((row) => row.installation.id)}
          digest={pkg.digest}
        />
      )
    });
  for (const [key, kind, rows] of [
    ['agents', 'agent', agents],
    ['skills', 'skill', skills]
  ] as const) {
    if (rows.length)
      sections.push({
        key,
        label: copy(kind === 'agent' ? '智能体' : '技能'),
        children: <PluginMemberList pkg={pkg} kind={kind} members={rows} />
      });
  }
  for (const [key, label, Icon, rows] of [
    ['mcp', 'MCP 服务', Cable, listedServers],
    ['workflows', '工作流', Workflow, workflows]
  ] as const) {
    if (rows.length)
      sections.push({
        key,
        label: copy(label),
        children: (
          <ul className="plugin-features plugin-resource-list">
            {rows.map((item) => (
              <li key={item.key}>
                <Icon size={16} aria-hidden />
                <div>
                  <strong>{localText(item.name, language)}</strong>
                  {localText(item.summary, language) && <p>{localText(item.summary, language)}</p>}
                </div>
              </li>
            ))}
          </ul>
        )
      });
  }
  if (user?.kind === 'local-owner' && pkg.sharesMcpTools && active) {
    sections.push({
      key: 'shared-mcp',
      children: (
        <PluginMcpSharing
          installationId={active.installation.id}
          packageKey={pkg.packageKey}
          readOnly
        />
      )
    });
  }
  const featureRows = features.filter(
    (f) => localText(f.name, language) !== name || localText(f.summary, language) !== summary
  );
  const packageDocs = pkg.documentationFiles?.filter(
    (file) => !/^(?:en\/)?skills\/[^/]+\//.test(file.path)
  );
  if (packageDocs?.length) {
    sections.push({
      key: 'features',
      label: copy('提供的功能'),
      children: (
        <PluginDocumentation
          presentation="reading"
          files={pkg.documentationFiles!}
          documentTitle={name}
        />
      )
    });
  } else if (
    !pkg.contents?.tools.length &&
    (featureRows.length || (!features.length && components.length))
  ) {
    sections.push({
      key: 'features',
      label: copy('提供的功能'),
      children: (
        <ul className="plugin-features">
          {features.length
            ? featureRows.map((f) => (
                <li key={f.key}>
                  <strong>{localText(f.name, language)}</strong>
                  <p>{localText(f.summary, language)}</p>
                </li>
              ))
            : components.map((c) => (
                <li key={c.id}>
                  <strong>{pkg.command ?? c.name}</strong>
                  <span>{copy(componentLabels[c.kind] ?? '插件组件')}</span>
                </li>
              ))}
        </ul>
      )
    });
  }
  if (pkg.contents) {
    const { templateLibrary, tools } = pkg.contents;
    if (templateLibrary)
      sections.push({
        key: 'templates',
        label: copy('模板库'),
        children: active ? (
          <>
            <PluginSurface slot="plugin.detail" id="office-template-preview" />
            <Link
              to={templateLibrary}
              state={{ officePluginReturn: location.pathname + location.search }}
            >
              {copy('打开模板库')}
            </Link>
          </>
        ) : (
          <p>{copy('启用 KeeCo-Office 后可打开模板库。')}</p>
        )
      });
    if (tools.length)
      sections.push({
        key: 'tools',
        label: copy('工具'),
        children: (
          <Disclosure>
            <Disclosure.Summary>
              {copy('内置 MCP 工具（{{count}}）', { count: tools.length })}
            </Disclosure.Summary>
            <ul className="plugin-tool-list">
              {tools.map((op) => (
                <li key={op}>
                  {officeActions[op] ? copy(officeActions[op]!) : op} <code>office.{op}</code>
                </li>
              ))}
            </ul>
          </Disclosure>
        )
      });
  }
  if (
    user?.kind === 'local-owner' &&
    pkg.packageId &&
    pkg.components.some((c) => c.kind === 'agent-skill')
  ) {
    sections.push({
      key: 'frameworks',
      label: memoryWorkspace ? undefined : copy('外部框架'),
      children: memoryWorkspace ? (
        <Disclosure>
          <Disclosure.Summary>{copy('外部框架')}</Disclosure.Summary>
          <FrameworkSkills owner={`local-owner:${user.ownerId}`} detail={pkg} />
        </Disclosure>
      ) : (
        <FrameworkSkills owner={`local-owner:${user.ownerId}`} detail={pkg} />
      )
    });
  }
  if (examples.length)
    sections.push({
      key: 'examples',
      label: copy('使用示例'),
      children: <PluginScenarioShowcase examples={examples} {...(active ? { onTry: draft } : {})} />
    });
  if (!management)
    return (
      <div className="plugin-record">
        <PluginDetailLayout
          name={name}
          titleTags={
            <>
              <ProductTags tags={packageProductTags(pkg, category)} />
              {status}
            </>
          }
          icon={mark}
          publisher={pkg.publisher ?? ''}
          onBack={onBack}
          backLabel={copy(labels.back)}
          backInlineLabel={copy(labels.name)}
          description={
            coreMemory
              ? copy(
                  'KeeCo 的内置记忆引擎，为会话保存和召回记忆，也可通过 MCP 为已授权的客户端提供服务。'
                )
              : summary !== name
                ? summary
                : undefined
          }
          facts={facts}
          factsHeading={copy('关于')}
          actions={
            installations.length ? (
              <>
                <Button variant="outlined" icon={<Settings2 size={16} />} onClick={onManage}>
                  {copy('管理')}
                </Button>
                {active && examples[0] && (
                  <Button
                    type="primary"
                    icon={<MessageCircle size={16} />}
                    onClick={() => draft(examples[0]!)}
                  >
                    {copy('立即试用')}
                  </Button>
                )}
              </>
            ) : memoryWorkspace ? null : (
              install
            )
          }
          sections={sections}
        />
      </div>
    );
  return (
    <div
      ref={root}
      className="plugin-settings-record"
      data-account-settings={accountSettings || undefined}
    >
      <nav className="plugin-crumb" aria-label={copy('详情导航')}>
        <Button type="text" icon={<ChevronLeft size={15} />} onClick={onBack}>
          {copy(labels.settings)}
        </Button>
        <ChevronRight size={13} aria-hidden />
        <span>{name}</span>
      </nav>
      <header className="plugin-detail-header">
        <div className="plugin-detail-icon" aria-hidden>
          {mark}
        </div>
        <div className="plugin-detail-identity">
          <div className="plugin-detail-title">
            <h1 tabIndex={-1}>{name}</h1>
            {status}
          </div>
          <span>{repositoryProvider ? copy('浏览已连接账号的仓库和分支。') : summary}</span>
        </div>
        <div className="plugin-detail-actions">
          <Button variant="outlined" onClick={onDetail}>
            {copy('查看详情')}
          </Button>
          {!coreMemory && !coreAppweave && !installations.length && install}
        </div>
      </header>
      {coreServer}
      {appweavePanel}
      {community}
      {subscriptionPlans}
      {accountSettings && enabled && connection(true)}
      {!coreMemory && installations.length > 0 && (
        <StandardPluginManagement
          packageKey={pkg.packageKey}
          packageId={pkg.packageId}
          uninstallSlot={uninstallSlot}
        />
      )}
      {installations.length > 0 &&
        (provider || nativeLink) &&
        !(accountSettings && enabled) &&
        connection(true)}
      {user?.kind === 'local-owner' &&
        pkg.sharesMcpTools &&
        installations.map((row) => (
          <PluginMcpSharing
            key={row.installation.id}
            installationId={row.installation.id}
            packageKey={pkg.packageKey}
          />
        ))}
      {installations.length === 1 && (
        <div className="plugin-uninstall-action" ref={setUninstallSlot} />
      )}
    </div>
  );
}

function PluginConnection({
  pkg,
  enabled,
  provider,
  management
}: {
  pkg: PluginPackage;
  enabled: Install | undefined;
  provider: ReturnType<typeof bundledAccountProvider>;
  management: boolean;
}) {
  if (!provider) return null;
  const accountsHeading =
    enabled && (provider === 'github' || provider === 'gitee' || provider === 'tencent-meeting');
  return (
    <section className="plugin-setting-section">
      {!accountsHeading && (provider !== 'feishu' || !enabled) && <h2>{copy('连接')}</h2>}
      {provider === 'feishu' ? (
        enabled ? (
          <>
            <FeishuPluginPermissions
              key={enabled.installation.id}
              management={management}
              installationId={enabled.installation.id}
            />
            {management && pkg.calendarSource && (
              <FeishuCalendarSources
                key={enabled.installation.id}
                pluginInstallationId={enabled.installation.id}
                itemId={pkg.calendarSource}
              />
            )}
            {management && pkg.enterpriseId && (
              <PluginOnlineConfiguration tenantId={pkg.enterpriseId} configurationKey="feishu" />
            )}
          </>
        ) : (
          <p>{copy('启用飞书插件后可查看权限')}</p>
        )
      ) : !enabled ? (
        <p>{copy('启用插件后可连接账号。')}</p>
      ) : (
        <PluginAccountSlot>
          <PluginServiceAccounts provider={provider} embedded={!accountsHeading} />
        </PluginAccountSlot>
      )}
    </section>
  );
}
const componentLabels: Record<string, string> = {
  'bundle-host': '宿主扩展',
  'session-command': '会话指令',
  'mcp-server': 'MCP 服务',
  'agent-skill': '技能',
  skill: '技能',
  agent: '智能体'
};
