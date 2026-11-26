import { useLayoutEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  ChevronDown,
  Download,
  FolderInput,
  Globe,
  Network,
  Pencil,
  ScanSearch,
  Sparkles,
  Store,
  Terminal,
  type LucideIcon
} from 'lucide-react';
import { Button, Dropdown, type MenuProps } from '@keeco/components/basic';
import { useAuth } from '@keeco/shared/auth';
import { hasPermission } from '@keeco/shared/auth/rbac';
import { authSubjectId } from '@keeco/shared/auth/subject';
import { interfaceCopy as copy } from '@keeco/shared/interfaceCopy';
import { marketAgentEditorHref } from '@keeco/shared/menu/marketRoutes';
import { marketDetailOrigin } from '@keeco/components/advanced/market/MarketDetailBack';
import type { CatalogCategory } from '../../workspace/capabilitySections';
import { SessionSkillInstall } from '@keeco/plugins/skills/client/SessionSkillInstall';
import type { useProtocolAgents } from '@keeco/shared/api/protocolAgents';
import { AgentProtocolDialog } from './ProtocolAgents';

type AgentProtocol = 'A2A' | 'ACP';
type Directory = ReturnType<typeof useProtocolAgents>;
function menuItem(key: string, label: string, Icon: LucideIcon, onClick?: () => void) {
  return { key, label: copy(label), icon: <Icon size={16} />, onClick, disabled: !onClick };
}

export function CapabilityAddMenu({
  category,
  busy,
  canImport,
  directory,
  onAgentAdded,
  onImport,
  onMarket,
  onMcpConnect,
  externalDialogOpen,
  onDiscover,
  onDiscoverSkills,
  communityAction
}: {
  category: CatalogCategory;
  busy: boolean;
  canImport: boolean;
  directory: Directory;
  externalDialogOpen: boolean;
  onAgentAdded(): void;
  onImport(): void;
  onMarket(): void;
  onMcpConnect(transport: 'streamable-http' | 'stdio'): void;
  onDiscover?: () => void;
  onDiscoverSkills?: () => void;
  communityAction?: { label: string; run: () => void };
}) {
  const { user } = useAuth();
  const navigate = useNavigate();
  // The editor's back arrow returns to the page whose add menu opened it.
  const origin = marketDetailOrigin(useLocation());
  const [dialog, setDialog] = useState<AgentProtocol | 'skill-import' | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const returnToMenu = useRef(false);
  const isOpen = !!dialog || externalDialogOpen;
  useLayoutEffect(() => {
    if (isOpen || !returnToMenu.current) return;
    returnToMenu.current = false;
    const frame = window.requestAnimationFrame(() =>
      trigger.current?.focus({ preventScroll: true })
    );
    return () => window.cancelAnimationFrame(frame);
  }, [isOpen]);
  function launch(open: () => void) {
    trigger.current?.focus({ preventScroll: true });
    returnToMenu.current = true;
    open();
  }
  const create = (launchPrompt: string) =>
    menuItem('create', '使用 KeeCo 创建', Sparkles, () =>
      navigate('/session', { state: { launchPrompt } })
    );
  const localImport = canImport
    ? menuItem('import', '本地导入', FolderInput, () => launch(onImport))
    : null;
  const canAuthor = !!user && !user.unavailableFeatures?.includes('sessionAuthoring');
  const community = communityAction
    ? menuItem('community', communityAction.label, Globe, communityAction.run)
    : null;
  let items: NonNullable<MenuProps['items']>;
  switch (category) {
    case 'agents': {
      const canEdit =
        hasPermission(user?.roles ?? [], 'agent.manage') &&
        !user?.unavailableFeatures?.includes('agentCatalog');
      items = [
        canEdit
          ? menuItem('manual', '手工创建', Pencil, () =>
              navigate(marketAgentEditorHref(), { state: origin })
            )
          : null,
        canAuthor ? create('/agent-creator ') : null,
        menuItem(
          'a2a',
          'A2A 接入',
          Network,
          directory.supported ? () => launch(() => setDialog('A2A')) : undefined
        ),
        menuItem(
          'acp',
          'ACP 接入',
          Terminal,
          directory.supported ? () => launch(() => setDialog('ACP')) : undefined
        ),
        community
      ];
      break;
    }
    case 'skills':
      items = [
        localImport,
        menuItem('external', '外部导入', Download, () => launch(() => setDialog('skill-import'))),
        onDiscoverSkills
          ? menuItem('discover-skills', '发现技能', ScanSearch, onDiscoverSkills)
          : null,
        community,
        canAuthor ? create('/skill-creator ') : null
      ];
      break;
    case 'plugins':
      items = [
        localImport,
        canImport ? menuItem('market', 'DSH 插件市场', Store, onMarket) : null,
        community,
        create(copy('我想创建一个可导入 KeeCo 的插件，用来'))
      ];
      break;
    case 'mcp':
      items = [
        canImport
          ? menuItem('http', '连接服务地址', Globe, () =>
              launch(() => onMcpConnect('streamable-http'))
            )
          : null,
        canImport
          ? menuItem('stdio', '连接本机程序', Terminal, () => launch(() => onMcpConnect('stdio')))
          : null,
        onDiscover ? menuItem('discover', '从本机客户端发现', ScanSearch, onDiscover) : null
      ];
      break;
  }
  if (!items.some(Boolean)) return null;
  const labels = { agents: '添加智能体', plugins: '添加插件', skills: '添加技能', mcp: '添加 MCP' };
  return (
    <>
      <Dropdown trigger={['click']} placement="bottomRight" menu={{ items }}>
        <Button ref={trigger} type="primary" disabled={busy} aria-haspopup="menu">
          {copy(labels[category])} <ChevronDown size={14} />
        </Button>
      </Dropdown>
      {dialog === 'skill-import' && (
        <SessionSkillInstall
          start="search"
          additionalSource={
            onDiscover && (
              <Button
                type="link"
                onClick={() => {
                  setDialog(null);
                  onDiscover();
                }}
              >
                {copy('从外部智能体发现')}
              </Button>
            )
          }
          scope={JSON.stringify([authSubjectId(user), user?.tenantId])}
          onClose={() => setDialog(null)}
        />
      )}
      {(dialog === 'ACP' || dialog === 'A2A') && (
        <AgentProtocolDialog
          protocol={dialog}
          directory={directory}
          onAdded={() => {
            setDialog(null);
            onAgentAdded();
          }}
          onClose={() => setDialog(null)}
        />
      )}
    </>
  );
}
