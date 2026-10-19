import { useState, type ReactNode } from 'react';
import { Button, Dropdown, Popover } from '@keeco/components/basic';
import {
  Check,
  ChevronDown,
  ChevronRight,
  ChevronsDown,
  PanelTop,
  PanelsTopLeft,
  PanelTopClose,
  Menu,
  Plus,
  Printer,
  MoreHorizontal,
  PaintRoller,
  Eraser,
  Columns2,
  WandSparkles,
  ArrowRightLeft
} from 'lucide-react';
import { OfficePendingCommand } from './OfficeToolbarChrome';
import { OfficeToolbarPopover } from './OfficeToolbarPopover';
import { OfficeShapeGallery } from './OfficeShapeGallery';
import { OfficePptFontTools } from './OfficePptFontTools';
import { OfficePptCompactParagraphTools } from './OfficePptCompactParagraphTools';
import { useOfficePptToolbarWidth } from './OfficePptToolbarLayout';
import { OfficePptDrawingTools, OfficePptPageSettings } from './OfficePptStartMenus';

export type OfficePptToolbarMode = 'compact' | 'professional';

export function OfficePptToolbarModeMenu({
  mode,
  onChange,
  onHide
}: {
  mode: OfficePptToolbarMode;
  onChange: (mode: OfficePptToolbarMode) => void;
  onHide: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Dropdown
      trigger={['click']}
      open={open}
      onOpenChange={setOpen}
      menu={{
        selectedKeys: [mode],
        items: [
          {
            key: 'compact',
            icon: <PanelTop size={15} />,
            label: (
              <span className="office-ppt-mode-label">
                简约工具栏{mode === 'compact' ? <Check size={14} /> : null}
              </span>
            )
          },
          {
            key: 'professional',
            icon: <PanelsTopLeft size={15} />,
            label: (
              <span className="office-ppt-mode-label">
                专业工具栏{mode === 'professional' ? <Check size={14} /> : null}
              </span>
            )
          },
          { type: 'divider' },
          { key: 'hidden', icon: <PanelTopClose size={15} />, label: '隐藏工具栏' }
        ],
        onClick: ({ key }) => {
          setOpen(false);
          if (key === 'hidden') onHide();
          else onChange(key as OfficePptToolbarMode);
        }
      }}
    >
      <Button
        type="text"
        size="small"
        aria-label="工具栏切换"
        aria-expanded={open}
        title="工具栏切换"
        onMouseDown={(e) => e.preventDefault()}
      >
        <ChevronDown size={14} />
      </Button>
    </Dropdown>
  );
}

export function OfficePptToolbarRestore({ onRestore }: { onRestore: () => void }) {
  return (
    <div className="office-ppt-toolbar-restore">
      <Button
        type="text"
        size="small"
        aria-label="展开幻灯片工具栏"
        title="展开工具栏"
        onClick={onRestore}
      >
        <ChevronsDown size={15} />
      </Button>
    </div>
  );
}

/** Single-row mode reuses the same document-bound actions as the professional toolbar. */
export function OfficePptCompactTools({
  leadingActions,
  insertContent,
  fontTools,
  alignmentActions,
  fillAction,
  presentDisabled,
  onPresent
}: {
  leadingActions?: ReactNode;
  insertContent: ReactNode;
  fontTools?: ReactNode;
  alignmentActions?: ReactNode;
  fillAction?: ReactNode;
  presentDisabled: boolean;
  onPresent?: (fromStart: boolean) => void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const showParagraphs = useOfficePptToolbarWidth() >= 1100;
  return (
    <div className="office-ppt-compact-toolbar" role="toolbar" aria-label="PPT 简约工具栏">
      <Popover
        trigger="click"
        destroyOnHidden
        placement="bottomLeft"
        open={menuOpen}
        onOpenChange={setMenuOpen}
        content={
          <div className="office-ppt-compact-menu">
            <Popover trigger="click" destroyOnHidden placement="rightTop" content={insertContent}>
              <Button type="text">
                插入
                <ChevronRight size={12} />
              </Button>
            </Popover>
            <OfficePendingCommand label="动画" icon={WandSparkles} />
            <Dropdown
              trigger={['click']}
              menu={{
                items: [
                  { key: 'start', label: '从头演示', disabled: presentDisabled },
                  { key: 'current', label: '从当前页演示', disabled: presentDisabled }
                ],
                onClick: ({ key }) => {
                  setMenuOpen(false);
                  onPresent?.(key === 'start');
                }
              }}
            >
              <Button type="text">
                放映
                <ChevronRight size={12} />
              </Button>
            </Dropdown>
          </div>
        }
      >
        <Button type="text" aria-label="幻灯片菜单" aria-expanded={menuOpen}>
          <Menu size={14} />
          <span>菜单</span>
          <ChevronDown size={10} />
        </Button>
      </Popover>
      <div className="office-ppt-compact-history">
        {leadingActions}
        <OfficePendingCommand label="格式刷" icon={PaintRoller} compact />
        <OfficePendingCommand label="清除格式" icon={Eraser} compact />
      </div>
      <Popover trigger="click" destroyOnHidden placement="bottomLeft" content={insertContent}>
        <Button type="text" aria-label="幻灯片插入">
          <Plus size={15} />
          <span>插入</span>
          <ChevronDown size={10} />
        </Button>
      </Popover>
      <span className="office-ppt-compact-shape">
        <OfficeShapeGallery />
      </span>
      {fontTools ?? <OfficePptFontTools />}
      {showParagraphs ? (
        <OfficePptCompactParagraphTools alignmentActions={alignmentActions} />
      ) : null}
      <OfficeToolbarPopover
        trigger={(open) => (
          <Button type="text" aria-label="更多幻灯片工具" aria-expanded={open} title="更多">
            <MoreHorizontal size={15} />
          </Button>
        )}
      >
        {' '}
        <div className="office-ppt-compact-more" role="group" aria-label="更多幻灯片工具">
          {!showParagraphs ? (
            <OfficePptCompactParagraphTools alignmentActions={alignmentActions} />
          ) : null}
          <OfficePendingCommand label="分栏" icon={Columns2} compact dropdown />
          <OfficePptDrawingTools fillAction={fillAction} inline />
          <OfficePendingCommand label="切换" icon={ArrowRightLeft} />
          <OfficePendingCommand label="动画" icon={WandSparkles} />
          <OfficePptPageSettings />
        </div>
      </OfficeToolbarPopover>
      <span className="office-ppt-compact-print">
        <OfficePendingCommand label="打印" icon={Printer} compact />
      </span>
    </div>
  );
}
