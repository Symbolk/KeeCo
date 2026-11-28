import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { ContentState } from '@keeco/components/basic/ContentState';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { lazy, Suspense, type ComponentType } from 'react';
import { TerminalSquare } from 'lucide-react';
import type { TerminalTarget } from '@keeco/contracts';
import type { WorkspaceResourceTab } from './workspaceResourceRegistry';
import { TerminalLauncher } from './terminal/TerminalLauncher';
// Trusted built-in contribution; lazy renderer keeps terminal code out of initial UI loading.
const TerminalPanel = lazy(() => import('./terminal/TerminalPanel'));
const contributions: {
  id: string;
  Icon: typeof TerminalSquare;
  Launcher?: typeof TerminalLauncher;
  View: ComponentType<{
    id: string;
    onTitle: (title: string) => void;
    onAsk?: (text: string) => void;
  }>;
}[] = [{ id: 'terminal', Icon: TerminalSquare, Launcher: TerminalLauncher, View: TerminalPanel }];
export function workspaceResourceContribution(id: string) {
  return contributions.find((item) => item.id === id);
}
export function WorkspaceResourceLaunchers(props: {
  target: TerminalTarget;
  onOpen: (tab: WorkspaceResourceTab) => boolean;
}) {
  useInterfaceLanguage();
  return (
    <>
      {contributions.map((item) =>
        item.Launcher ? <item.Launcher key={item.id} {...props} /> : null
      )}
    </>
  );
}
export function WorkspaceResourceView({
  tab,
  onTitle,
  onAsk
}: {
  tab: WorkspaceResourceTab;
  onTitle: (title: string) => void;
  onAsk?: (text: string) => void;
}) {
  useInterfaceLanguage();
  const provider = workspaceResourceContribution(tab.provider);
  return provider ? (
    <Suspense fallback={<ContentState layout="fill" busy title={interfaceCopy('正在加载…')} />}>
      <provider.View id={tab.resourceId} onTitle={onTitle} {...(onAsk ? { onAsk } : {})} />
    </Suspense>
  ) : (
    <StatusNotice as="p" tone="warning">
      {interfaceCopy('此资源的插件当前不可用。')}
    </StatusNotice>
  );
}
