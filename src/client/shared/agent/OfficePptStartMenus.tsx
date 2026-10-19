import { useState, type ReactNode } from 'react';
import { Button, Popover } from '@keeco/components/basic';
import {
  AlignLeft,
  AlignCenter,
  AlignRight,
  AlignJustify,
  AlignVerticalJustifyCenter,
  ArrowDownToLine,
  ArrowUpToLine,
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  Columns2,
  Group,
  IndentDecrease,
  IndentIncrease,
  Layers,
  LayoutTemplate,
  List,
  ListOrdered,
  ListStart,
  PaintBucket,
  PenTool,
  RectangleHorizontal,
  Scaling,
  Square,
  WandSparkles,
  WrapText,
  type LucideIcon
} from 'lucide-react';
import { useOfficePptToolbarWidth } from './OfficePptToolbarLayout';
import { OfficePendingCommand } from './OfficeToolbarChrome';

function Flyout({
  label,
  icon: Icon,
  children,
  nested = false
}: {
  label: string;
  icon: LucideIcon;
  children: ReactNode;
  nested?: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover
      trigger="click"
      placement={nested ? 'rightTop' : 'bottomLeft'}
      open={open}
      onOpenChange={setOpen}
      content={children}
    >
      <Button
        type="text"
        className={nested ? 'office-ppt-submenu-trigger' : 'office-ppt-command'}
        aria-label={label}
        aria-expanded={open}
        onMouseDown={(event) => event.preventDefault()}
      >
        <Icon size={nested ? 15 : 18} aria-hidden />
        <span>{label}</span>
        {nested ? (
          <ChevronRight size={12} aria-hidden />
        ) : (
          <ChevronDown className="office-ppt-command-arrow" size={10} aria-hidden />
        )}
      </Button>
    </Popover>
  );
}

export function OfficePptParagraphTools({
  alignmentActions,
  inline = false
}: {
  alignmentActions?: ReactNode;
  inline?: boolean;
}) {
  const width = useOfficePptToolbarWidth();
  const content = (
    <div className="office-ppt-paragraph-menu" role="group" aria-label="幻灯片段落工具">
      <div>
        <OfficePendingCommand label="项目符号" icon={List} compact />
        <OfficePendingCommand label="数字编号" icon={ListOrdered} compact />
        <OfficePendingCommand label="减少缩进" icon={IndentDecrease} compact />
        <OfficePendingCommand label="增加缩进" icon={IndentIncrease} compact />
        <OfficePendingCommand label="行间距" icon={WrapText} compact />
        <OfficePendingCommand label="分栏" icon={Columns2} compact />
      </div>
      <div>
        {alignmentActions ?? (
          <>
            <OfficePendingCommand
              label="左对齐"
              icon={AlignLeft}
              compact
              reason="请先选中可编辑文字对象"
            />
            <OfficePendingCommand
              label="居中对齐"
              icon={AlignCenter}
              compact
              reason="请先选中可编辑文字对象"
            />
            <OfficePendingCommand
              label="右对齐"
              icon={AlignRight}
              compact
              reason="请先选中可编辑文字对象"
            />
          </>
        )}
        <OfficePendingCommand label="两端对齐" icon={AlignJustify} compact />
        <OfficePendingCommand label="分散对齐" icon={ListStart} compact />
        <OfficePendingCommand label="垂直对齐" icon={AlignVerticalJustifyCenter} compact />
      </div>
    </div>
  );
  if (inline) return content;
  if (width >= 1180) return <div className="office-ppt-expanded-group">{content}</div>;
  return (
    <Flyout label="段落" icon={AlignLeft}>
      {content}
    </Flyout>
  );
}

export function OfficePptDrawingTools({
  fillAction,
  inline = false
}: {
  fillAction?: ReactNode;
  inline?: boolean;
}) {
  const content = (
    <div className="office-ppt-drawing-menu" role="group" aria-label="幻灯片绘图工具">
      <Flyout label="排列" icon={Layers}>
        <div className="office-ppt-settings-menu" role="group" aria-label="排列工具">
          <OfficePendingCommand label="上移一层" icon={ArrowUp} />
          <OfficePendingCommand label="置顶" icon={ArrowUpToLine} />
          <OfficePendingCommand label="下移一层" icon={ArrowDown} />
          <OfficePendingCommand label="置底" icon={ArrowDownToLine} />
          <OfficePendingCommand label="全部图层" icon={Layers} />
          <OfficePendingCommand label="对齐" icon={AlignLeft} />
        </div>
      </Flyout>
      <div className="office-ppt-drawing-grid">
        {inline ? <OfficePendingCommand label="组合" icon={Group} /> : null}
        <OfficePendingCommand label="效果" icon={WandSparkles} />
        {fillAction ?? (
          <OfficePendingCommand label="填充颜色" icon={PaintBucket} reason="请先选中可编辑形状" />
        )}
        {!inline ? <OfficePendingCommand label="组合" icon={Group} /> : null}
        <OfficePendingCommand label="边框设置" icon={Square} />
      </div>
    </div>
  );
  return inline ? (
    content
  ) : (
    <Flyout label="绘图" icon={PenTool}>
      {content}
    </Flyout>
  );
}

export function OfficePptPageSettings() {
  return (
    <Flyout label="页面设置" icon={LayoutTemplate}>
      <div className="office-ppt-settings-menu" role="group" aria-label="幻灯片页面设置">
        <OfficePendingCommand label="设置背景" icon={PaintBucket} />
        <Flyout label="幻灯片比例" icon={Scaling} nested>
          <div className="office-ppt-settings-menu" role="group" aria-label="幻灯片比例选项">
            <OfficePendingCommand label="标准（4：3）" icon={Square} />
            <OfficePendingCommand label="宽屏（16：9）" icon={RectangleHorizontal} />
            <OfficePendingCommand label="自定义比例" icon={Scaling} />
          </div>
        </Flyout>
        <OfficePendingCommand label="母版编辑" icon={LayoutTemplate} />
      </div>
    </Flyout>
  );
}
