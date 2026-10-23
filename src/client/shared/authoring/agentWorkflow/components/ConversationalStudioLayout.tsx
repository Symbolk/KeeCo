import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import type { ReactNode } from 'react';
import { Drawer, Grid } from '@keeco/components/basic';

export interface ConversationalStudioLayoutProps {
  toolbar?: ReactNode;
  config: ReactNode;
  preview: ReactNode;
  previewDrawerOpen?: boolean;
  onPreviewDrawerClose?: () => void;
  conflict?: ReactNode;
}

/**
 * Conversational authoring chrome: one framed workbench with config | debug preview.
 * Mounts one preview: inline on wide screens, in a persistent drawer on narrow screens.
 */
export function ConversationalStudioLayout({
  toolbar,
  config,
  preview,
  previewDrawerOpen = false,
  onPreviewDrawerClose,
  conflict
}: ConversationalStudioLayoutProps) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const screens = Grid.useBreakpoint();

  return (
    <div className="agent-studio">
      {toolbar ? <div className="agent-studio-toolbar">{toolbar}</div> : null}
      {conflict}
      <div className="agent-studio-workspace agent-studio-workspace-split">
        <div className="agent-studio-pane agent-studio-pane-config">{config}</div>
        {screens.xl ? (
          <div className="agent-studio-pane agent-studio-pane-preview">{preview}</div>
        ) : null}
      </div>
      {!screens.xl ? (
        <Drawer
          open={previewDrawerOpen}
          placement="right"
          overlaySize="standard"
          title={interfaceCopy('调试')}
          headerHidden
          bodyLayout="canvas"
          onClose={onPreviewDrawerClose}
          className="agent-workbench-responsive-drawer"
          forceRender
        >
          {preview}
        </Drawer>
      ) : null}
    </div>
  );
}
