import { catalogCopy, type CatalogCategory } from '../workspace/capabilitySections';
import { PluginCatalogStatus, catalogStatus } from './PluginCatalogStatus';
import { FrameworkSkills } from './FrameworkSkills';
import { PluginMcpAccessSummary } from './PluginMcpAccessSummary';
import { PluginMcpSharing } from './PluginMcpSharing';
import { useAuth } from '@keeco/shared/auth';
import { useLayoutEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  Bot,
  BookOpen,
  Cable,
  Workflow,
  ChevronLeft,
  ChevronRight,
  MessageCircle,
  Settings2
} from 'lucide-react';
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
import {
  groups,
  localText,
  packageProductTags,
  packageKeywords,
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
  onInstall: () => void;
  busy: boolean;
}) {
  const labels = catalogCopy[category];
  const language = useInterfaceLanguage();
  const { user } = useAuth();
  const go = useNavigate();
  const location = useLocation();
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
  const keywords = packageKeywords(pkg);
  const facts = [
    { label: copy('类别'), value: copy(groups[pluginGroup(pkg)]) },
    ...(keywords.length ? [{ label: copy('标签'), value: keywords.join(' · ') }] : []),
    ...(pkg.publisher ? [{ label: copy('发布者'), value: pkg.publisher }] : []),
    { label: copy('版本'), value: pkg.originalVersion ?? copy('未声明版本') }
  ];
  const mark = <PluginMark pkg={pkg} />;
  const install = (
    <Button type="primary" disabled={busy} onClick={onInstall}>
      {copy('安装插件')}
    </Button>
  );
  const status = <PluginCatalogStatus state={catalogStatus(installations, pkg.digest)} />;
  const provider = bundledAccountProvider(pkg.hostKey ?? pkg.builtin ?? '');
  const link = pkg.hostKey ?? pkg.builtin;
  const nativeLink = link === 'enterprise-link' || link === 'device-link';
  const connection = (readOnly: boolean) =>
    nativeLink ? (
      !enabled ? (
        <p>{copy('启用插件后可管理连接。')}</p>
      ) : link === 'enterprise-link' || user?.kind !== 'local-owner' ? (
        <ProfileUnifiedConnection />
      ) : (
        <LocalPeerConnections />
      )
    ) : (
      <PluginConnection pkg={pkg} provider={provider} enabled={enabled} readOnly={readOnly} />
    );
  const agentComponents = pkg.components.filter((component) =>
    ['agent', 'agent-adapter'].includes(component.kind)
  );
  const byKind = (kinds: string[]) =>
    pkg.components
      .filter((c) => kinds.includes(c.kind))
      .map((c) => ({ key: c.id, name: c.name, summary: '' }));
  const skills = pkg.contents?.skills.length
    ? pkg.contents.skills
    : byKind(['agent-skill', 'skill']);
  const servers = byKind(['mcp-server']);
  const workflows = byKind(['workflow']);
  const components = pkg.components.filter(
    (c) =>
      !['agent', 'agent-adapter', 'agent-skill', 'skill', 'mcp-server', 'workflow'].includes(c.kind)
  );
  const agents = pkg.contents?.agents?.length
    ? pkg.contents.agents
    : agentComponents.map((component) => ({
        key: component.id,
        name: component.name,
        summary: ''
      }));
  const sections: PluginDetailSection[] = [];
  if (provider || nativeLink) {
    sections.push({ key: 'connection', children: connection(true) });
  }
  if (servers.length)
    sections.push({
      key: 'mcp-access',
      children: (
        <PluginMcpAccessSummary
          servers={servers}
          installationIds={matching.map((row) => row.installation.id)}
          digest={pkg.digest}
        />
      )
    });
  for (const [key, label, Icon, rows] of [
    ['agents', '智能体', Bot, agents],
    ['skills', '技能', BookOpen, skills],
    ['mcp', 'MCP 服务', Cable, servers],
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
  if (pkg.documentationFiles?.length) {
    sections.push({
      key: 'features',
      label: copy('提供的功能'),
      children: (
        <PluginDocumentation
          presentation="reading"
          files={pkg.documentationFiles}
          documentTitle={name}
        />
      )
    });
  } else if (!pkg.contents?.tools.length && (features.length || components.length)) {
    sections.push({
      key: 'features',
      label: copy('提供的功能'),
      children: (
        <ul className="plugin-features">
          {features.length
            ? features.map((f) => (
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
      label: copy('外部框架'),
      children: <FrameworkSkills owner={`local-owner:${user.ownerId}`} detail={pkg} />
    });
  }
  if (examples.length)
    sections.push({
      key: 'examples',
      label: copy('使用示例'),
      children: (
        <PluginScenarioShowcase
          identity={{ name, icon: mark }}
          examples={examples}
          {...(active ? { onTry: draft } : {})}
        />
      )
    });
  if (!management)
    return (
      <div className="plugin-record">
        <PluginDetailLayout
          name={name}
          titleTags={
            <>
              <ProductTags tags={packageProductTags(pkg)} />
              {status}
            </>
          }
          icon={mark}
          publisher={pkg.publisher || copy(groups[pluginGroup(pkg)])}
          onBack={onBack}
          backLabel={copy(labels.back)}
          backInlineLabel={copy(labels.name)}
          description={summary}
          facts={facts}
          factsHeading={copy('关于')}
          actions={
            installations.length ? (
              <>
                <Button icon={<Settings2 size={16} />} onClick={onManage}>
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
            ) : (
              install
            )
          }
          sections={sections}
        />
      </div>
    );
  return (
    <div ref={root} className="plugin-settings-record">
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
          <span>{summary}</span>
        </div>
        <div className="plugin-detail-actions">
          <Button type="text" onClick={onDetail}>
            {copy('查看详情')}
          </Button>
          {!installations.length && install}
        </div>
      </header>
      {installations.length > 0 && (
        <StandardPluginManagement
          packageKey={pkg.packageKey}
          packageId={pkg.packageId}
          uninstallSlot={uninstallSlot}
        />
      )}
      {installations.length > 0 && (provider || nativeLink) && connection(false)}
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
  readOnly
}: {
  pkg: PluginPackage;
  enabled: Install | undefined;
  provider: ReturnType<typeof bundledAccountProvider>;
  readOnly: boolean;
}) {
  if (!provider) return null;
  return (
    <section className="plugin-setting-section">
      {(provider !== 'feishu' || !enabled) && <h2>{copy('连接')}</h2>}
      {provider === 'feishu' ? (
        enabled ? (
          <>
            <FeishuPluginPermissions
              key={enabled.installation.id}
              management={!readOnly}
              installationId={enabled.installation.id}
            />
            {!readOnly && pkg.calendarSource && (
              <FeishuCalendarSources
                key={enabled.installation.id}
                pluginInstallationId={enabled.installation.id}
                itemId={pkg.calendarSource}
              />
            )}
            {!readOnly && pkg.enterpriseId && (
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
          <PluginServiceAccounts provider={provider} embedded readOnly={readOnly} />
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
